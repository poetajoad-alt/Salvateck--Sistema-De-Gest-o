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
