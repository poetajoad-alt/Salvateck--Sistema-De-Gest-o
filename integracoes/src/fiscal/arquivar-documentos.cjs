"use strict";
const { lerNfseXml } = require("./nfse-xml.cjs");
const { sha256, MAX } = require("./storage-privado.cjs");

// Operação interna, recebe contexto confiável. PDF é opcional e sua
// correspondência precisa ser conferida pelo operador; não é validação fiscal.
async function arquivarDocumentos(pool, storage, { notaId, xml, pdf, pdfConferido }, contexto) {
  if (typeof notaId !== "string" || !/^[1-9][0-9]{0,18}$/.test(notaId) ||
      !Buffer.isBuffer(xml)) throw new Error("Nota ou XML inválido");
  const nota = lerNfseXml(xml, contexto);
  if (pdf !== undefined && (pdfConferido !== true || !Buffer.isBuffer(pdf) ||
      pdf.length < 8 || pdf.length > MAX.pdf ||
      pdf.subarray(0, 5).toString("ascii") !== "%PDF-"))
    throw new Error("PDF inválido ou não conferido");
  const base = "fiscal/v1/" + nota.ambiente + "/" + sha256(nota.chave_acesso);
  const docs = [{ formato: "xml", bytes: xml }];
  if (pdf !== undefined) docs.push({ formato: "pdf", bytes: pdf });
  for (const d of docs) {
    d.sha256 = sha256(d.bytes);
    d.objeto = base + "/" + d.formato + "-" + d.sha256 + "." + d.formato;
  }
  const client = await pool.connect();
  let transacao = false, descartar = false;
  try {
    await client.query("BEGIN");
    transacao = true;
    const { rows } = await client.query(
      `SELECT ambiente, chave_acesso, prestador_documento, xml_sha256, status
       FROM fiscal.notas_fiscais WHERE id=$1 FOR UPDATE`, [notaId]);
    const registro = rows[0];
    if (!registro || registro.ambiente !== nota.ambiente ||
        registro.chave_acesso !== nota.chave_acesso ||
        registro.prestador_documento !== nota.prestador_documento ||
        registro.xml_sha256 !== nota.sha256)
      throw new Error("XML não corresponde à nota importada");
    const existentes = (await client.query(
      "SELECT formato, bucket, objeto_privado, sha256, tamanho_bytes, geracao FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1",
      [notaId])).rows;
    // Conferir todos os conflitos antes de qualquer gravação remota.
    for (const d of docs) {
      const atual = existentes.find(r => r.formato === d.formato);
      if (atual && (atual.sha256 !== d.sha256 || atual.objeto_privado !== d.objeto ||
          atual.bucket !== storage.bucket || String(atual.tamanho_bytes) !== String(d.bytes.length)))
        throw new Error("Documento já arquivado com conteúdo ou referência diferente");
      d.atual = atual;
    }
    const resultados = [];
    for (const d of docs) {
      const geracao = await storage.guardar(d, d.atual?.geracao ?? null);
      if (!d.atual) {
        await client.query(
          `INSERT INTO fiscal.documentos_fiscais
           (nota_fiscal_id, formato, bucket, objeto_privado, sha256, tamanho_bytes, geracao)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [notaId, d.formato, storage.bucket, d.objeto, d.sha256, d.bytes.length, geracao]);
      }
      resultados.push({ formato: d.formato, resultado: d.atual ? "ja_arquivado" : "arquivado", tamanhoBytes: d.bytes.length });
    }
    await client.query("COMMIT");
    transacao = false;
    return { notaId, status: registro.status, documentos: resultados };
  } catch (error) {
    if (transacao) {
      try { await client.query("ROLLBACK"); } catch { descartar = true; }
    }
    // Sem exclusão automática: objetos confirmados podem ser recuperados
    // na repetição com os mesmos bytes, usando nomes determinísticos.
    throw error;
  } finally { client.release(descartar); }
}
module.exports = { arquivarDocumentos };
