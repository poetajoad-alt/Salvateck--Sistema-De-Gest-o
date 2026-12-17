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
