"use strict";
const { configurarFirebase } = require("../auth/firebase.cjs");
const { criarPool } = require("../database.cjs");
const { configurarStoragePrivado, MAX } = require("./storage-privado.cjs");
const { arquivarDocumentos } = require("./arquivar-documentos.cjs");

function decodificar(valor, limite) {
  if (typeof valor !== "string" || valor.length > Math.ceil(limite / 3) * 4)
    throw new Error("Arquivo inválido");
  const bytes = Buffer.from(valor, "base64");
  if (!bytes.length || bytes.length > limite || bytes.toString("base64") !== valor)
    throw new Error("Base64 inválido");
  return bytes;
}
async function lerEntrada() {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > 17 * 1024 * 1024) throw new Error("Entrada excede limite");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function main() {
  if (process.env.PGDATABASE !== "salvateck_integracoes" || process.env.PGHOST !== "db")
    throw new Error("Comando reservado ao Docker local");
  if (process.argv[2] !== "--check" && process.argv[2] !== "--arquivar")
    throw new Error("Informe --check ou --arquivar");
  configurarFirebase();
  const storage = await configurarStoragePrivado();
  if (process.argv[2] === "--check") {
    console.log("Bucket fiscal: projeto e proteções conferidos (sem upload)");
    return;
  }
  const contexto = {
    ambiente: process.env.FISCAL_AMBIENTE,
    prestadorDocumento: process.env.FISCAL_PRESTADOR_DOCUMENTO,
  };
  const payload = await lerEntrada();
  const pool = criarPool();
  try {
    const result = await arquivarDocumentos(pool, storage, {
      notaId: payload.notaId,
      xml: decodificar(payload.xml, MAX.xml),
      pdf: payload.pdf === undefined ? undefined : decodificar(payload.pdf, MAX.pdf),
      pdfConferido: payload.pdfConferido,
    }, contexto);
    console.log(JSON.stringify(result, null, 2));
  } finally { await pool.end(); }
}
main().catch(error => {
  // Não imprimir respostas do provedor, dados fiscais ou credenciais.
  console.error("Operação fiscal não concluída. Código:", /^[0-9]{3}$/.test(String(error?.code)) ? error.code : "verifique_configuracao_integridade");
  process.exitCode = 1;
});
