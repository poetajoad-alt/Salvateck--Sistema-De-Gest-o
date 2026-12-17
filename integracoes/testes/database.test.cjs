"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { criarPool } = require("../src/database.cjs");
const { migrar, verificarMigracoes } = require("../src/migrations.cjs");

test("PostgreSQL: migrations concorrentes e inbox sem eventos duplicados", async () => {
  // Proteção: este teste insere dados fictícios somente em banco descartável.
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const pool = criarPool();
  try {
    const resultados = await Promise.all([migrar(pool), migrar(pool)]);
    assert.ok(resultados.every(n => n >= 0));
    assert.equal(await migrar(pool), 0);
    assert.equal(await verificarMigracoes(pool), true);
    const schemas = await pool.query("SELECT nspname FROM pg_namespace WHERE nspname IN ('fiscal', 'cobrancas', 'integracao') ORDER BY nspname");
    assert.deepEqual(schemas.rows.map(r => r.nspname), ['cobrancas', 'fiscal', 'integracao']);
    const id = "teste-" + require("node:crypto").randomUUID();
    const sql = `INSERT INTO integracao.eventos (provedor, ambiente, evento_externo_id, tipo, payload)
      VALUES ('sicoob', 'sandbox', $1, 'EVENTO_FICTICIO', '{}'::jsonb)`;
    await pool.query(sql, [id]);
    try {
      await assert.rejects(pool.query(sql, [id]), { code: "23505" });
      await assert.rejects(pool.query(sql.replace("'sicoob'", "'asaas'"), [id]), { code: "23514" });
      await pool.query(sql.replace("'sicoob'", "'nfse'"), [id]);
    } finally {
      await pool.query("DELETE FROM integracao.eventos WHERE provedor IN ('sicoob', 'nfse') AND ambiente='sandbox' AND evento_externo_id=$1", [id]);
    }
  } finally { await pool.end(); }
});

test("PostgreSQL: integridade fiscal e bancária", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const pool = criarPool();
  let client;
  try {
    await migrar(pool);
    client = await pool.connect();
    await client.query("BEGIN");
    const uuid = require("node:crypto").randomUUID;
    const chave = "teste-" + uuid();
    async function rejeitar(sql, params, code) {
      await client.query("SAVEPOINT tentativa");
      try { await assert.rejects(client.query(sql, params), { code }); }
      finally { await client.query("ROLLBACK TO SAVEPOINT tentativa"); await client.query("RELEASE SAVEPOINT tentativa"); }
    }
    const notaSql = `INSERT INTO fiscal.notas_fiscais
      (ambiente,chave_acesso,numero,prestador_documento,emitida_em,valor_bruto_centavos,origem)
      VALUES ($1,$2,'TESTE','FICTICIO',now(),60000,'xml') RETURNING id`;
    const nota = (await client.query(notaSql, ["sandbox", chave])).rows[0].id;
    await rejeitar(notaSql, ["sandbox", chave], "23505");
    await client.query(notaSql, ["producao", chave]);
    const cobrancaSql = `INSERT INTO cobrancas.cobrancas
      (ambiente,nota_fiscal_id,pagador_documento,pagador_nome,descricao,valor_total_centavos,quantidade_parcelas,criado_por_uid)
      VALUES ($1,$2,'FICTICIO','Teste','Teste',60000,$3,'teste') RETURNING id`;
    await rejeitar(cobrancaSql, ["producao", nota, 2], "23503");
    await rejeitar(cobrancaSql, ["sandbox", nota, 7], "23514");
    const cobranca = (await client.query(cobrancaSql, ["sandbox", nota, 2])).rows[0].id;
    await rejeitar(cobrancaSql, ["sandbox", nota, 2], "23505");
    const parcelaSql = `INSERT INTO cobrancas.parcelas
      (cobranca_id,ambiente,numero,valor_centavos,vencimento)
      VALUES ($1,'sandbox',$2,$3,$4) RETURNING id`;
    const parcela = (await client.query(parcelaSql, [cobranca, 1, 30000, "2027-01-10"])).rows[0].id;
    const outra = (await client.query(parcelaSql, [cobranca, 2, 30000, "2027-02-10"])).rows[0].id;
    await rejeitar(parcelaSql, [cobranca, 1, 30000, "2027-03-10"], "23505");
    await rejeitar(parcelaSql, [cobranca, 3, -1, "2027-03-10"], "23514");
    const boletoSql = `INSERT INTO cobrancas.boletos
      (parcela_id,ambiente,conta_ref,referencia_interna)
      VALUES ($1,'sandbox','conta-teste',$2) RETURNING id`;
    const boleto = (await client.query(boletoSql, [parcela, uuid()])).rows[0].id;
    await rejeitar(boletoSql, [parcela, uuid()], "23505");
    const pagamentoSql = `INSERT INTO cobrancas.pagamentos
      (parcela_id,boleto_id,ambiente,origem,conta_ref,referencia_externa,natureza,valor_bruto_centavos,ocorrido_em)
      VALUES ($1,$2,'sandbox','sicoob','conta-teste',$3,'recebimento',30000,now())`;
    const referencia = uuid();
    await rejeitar(pagamentoSql, [outra, boleto, referencia], "23503");
    await client.query(pagamentoSql, [parcela, boleto, referencia]);
    await rejeitar(pagamentoSql, [parcela, boleto, referencia], "23505");
  } finally {
    try { if (client) await client.query("ROLLBACK"); }
    finally { if (client) client.release(); await pool.end(); }
  }
});

test("PostgreSQL: importação XML concorrente, repetição e conflito sem sobrescrever nota", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const { importarXml } = require("../src/fiscal/importar-xml.cjs");
  const { randomInt } = require("node:crypto");
  const chave = Array.from({length: 50}, () => String(randomInt(10))).join("");
  const contexto = { ambiente: "sandbox", prestadorDocumento: "00000000000000" };
  const xml = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
    <infNFSe Id="NFS${chave}">
      <nNFSe>125</nNFSe><dhProc>2026-12-17T18:30:00-03:00</dhProc>
      <emit><CNPJ>00000000000000</CNPJ></emit>
      <valores><vLiq>900.00</vLiq></valores>
      <DPS><infDPS><tpAmb>2</tpAmb>
        <toma><CNPJ>11111111111111</CNPJ><xNome>Teste fictício</xNome></toma>
        <serv><cServ><xDescServ>Teste</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>1000.00</vServ></vServPrest></valores>
      </infDPS></DPS>
    </infNFSe></NFSe>`;
  const pool = criarPool();
  try {
    await migrar(pool);
    const resultados = await Promise.all([importarXml(pool, xml, contexto), importarXml(pool, xml, contexto)]);
    assert.deepEqual(resultados.map(r => r.resultado).sort(), ["importada", "ja_importada"]);
    const id = resultados[0].notaId;
    assert.equal(resultados[1].notaId, id);
    assert.equal(resultados[0].status, "pendente_validacao");
    // Simula decisão fiscal posterior: reimportação nunca reativa nota cancelada.
    await pool.query("UPDATE fiscal.notas_fiscais SET status='cancelada' WHERE id=$1", [id]);
    const repetida = await importarXml(pool, xml, contexto);
    assert.equal(repetida.status, "cancelada");
    const alterado = xml.replace("900.00", "800.00");
    for (let i = 0; i < 2; i++) {
      const conflito = await importarXml(pool, alterado, contexto);
      assert.equal(conflito.resultado, "conflito");
      assert.equal(conflito.requerRevisao, true);
      assert.equal(conflito.status, "cancelada");
    }
    const { rows } = await pool.query("SELECT valor_liquido_centavos, status FROM fiscal.notas_fiscais WHERE id=$1", [id]);
    assert.equal(rows[0].valor_liquido_centavos, "90000");
    assert.equal(rows[0].status, "cancelada");
    const divergencias = await pool.query("SELECT count(*) AS total FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=$1", [id]);
    assert.equal(divergencias.rows[0].total, "1");
    await assert.rejects(importarXml(pool, xml, {...contexto, ambiente:"producao"}));
    await assert.rejects(importarXml(pool, xml, {...contexto, prestadorDocumento:"22222222222222"}));
  } finally {
    try {
      await pool.query(`DELETE FROM fiscal.conflitos_importacao WHERE nota_fiscal_id IN
        (SELECT id FROM fiscal.notas_fiscais WHERE ambiente='sandbox' AND chave_acesso=$1)`, [chave]);
      await pool.query("DELETE FROM fiscal.notas_fiscais WHERE ambiente='sandbox' AND chave_acesso=$1", [chave]);
    } finally { await pool.end(); }
  }
});

test("PostgreSQL: arquivamento privado e retomada sem duplicar nem substituir", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const { importarXml } = require("../src/fiscal/importar-xml.cjs");
  const { arquivarDocumentos } = require("../src/fiscal/arquivar-documentos.cjs");
  const { randomInt } = require("node:crypto");
  const chave = Array.from({length: 50}, () => String(randomInt(10))).join("");
  const contexto = { ambiente: "sandbox", prestadorDocumento: "00000000000000" };
  const xml = Buffer.from(`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
    <infNFSe Id="NFS${chave}">
      <nNFSe>125</nNFSe><dhProc>2026-12-17T18:30:00-03:00</dhProc>
      <emit><CNPJ>00000000000000</CNPJ></emit>
      <valores><vLiq>100.00</vLiq></valores>
      <DPS><infDPS><tpAmb>2</tpAmb>
        <toma><CNPJ>11111111111111</CNPJ><xNome>Teste fictício</xNome></toma>
        <serv><cServ><xDescServ>Teste</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>100.00</vServ></vServPrest></valores>
      </infDPS></DPS>
    </infNFSe></NFSe>`);
  const pdf = Buffer.from("%PDF-1.4\nFICTICIO\n%%EOF");
  const objetos = new Map();
  let falharPdf = true, chamadas = 0;
  const storage = {
    bucket: "salvateck-fiscal-teste",
    async guardar(d, geracaoEsperada) {
      chamadas++;
      if (d.formato === "pdf" && falharPdf) throw new Error("falha de upload simulada");
      if (geracaoEsperada) assert.equal(objetos.get(d.objeto), geracaoEsperada);
      objetos.set(d.objeto, "12345678901234567");
      return objetos.get(d.objeto);
    },
  };
  const pool = criarPool();
  let id;
  try {
    await migrar(pool);
    id = (await importarXml(pool, xml, contexto)).notaId;
    const dados = { notaId: id, xml, pdf, pdfConferido: true };
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, pdfConferido: false}, contexto));
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, xml: Buffer.from(xml.toString().replace("100.00", "80.00"))}, contexto));
    assert.equal(chamadas, 0);
    await assert.rejects(arquivarDocumentos(pool, storage, dados, contexto), /falha de upload/);
    const total = async () => (await pool.query(
      "SELECT count(*) AS n FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1", [id])).rows[0].n;
    assert.equal(await total(), "0");
    assert.equal(objetos.size, 1);
    falharPdf = false;
    const [a, b] = await Promise.all([
      arquivarDocumentos(pool, storage, dados, contexto),
      arquivarDocumentos(pool, storage, dados, contexto),
    ]);
    assert.equal(a.status, "pendente_validacao");
    assert.equal(b.status, "pendente_validacao");
    assert.deepEqual([a.documentos[0].resultado, b.documentos[0].resultado].sort(), ["arquivado", "ja_arquivado"]);
    assert.equal(objetos.size, 2);
    assert.equal(await total(), "2");
    const antes = chamadas;
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, pdf: Buffer.from("%PDF-1.4\nOUTRO")}, contexto), /diferente/);
    assert.equal(chamadas, antes);
    const docs = (await pool.query(
      "SELECT formato, tamanho_bytes, geracao FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1 ORDER BY formato", [id])).rows;
    assert.deepEqual(docs.map(d => d.tamanho_bytes), [String(pdf.length), String(xml.length)]);
    assert.ok(docs.every(d => d.geracao === "12345678901234567"));
  } finally {
    try {
      if (id) {
        await pool.query("DELETE FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1", [id]);
        await pool.query("DELETE FROM fiscal.notas_fiscais WHERE id=$1", [id]);
      }
    } finally { await pool.end(); }
  }
});
