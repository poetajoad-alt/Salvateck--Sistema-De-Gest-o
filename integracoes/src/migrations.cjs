"use strict";
const { readdir, readFile } = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const pasta = path.join(__dirname, "..", "migrations");
const LOCK_ID = 51202601;
async function arquivosMigracao() {
  const nomes = (await readdir(pasta)).filter(nome => /^\d{3}_[a-z0-9_]+\.sql$/.test(nome)).sort();
  if (!nomes.length) throw new Error("Nenhuma migration encontrada");
  return Promise.all(nomes.map(async nome => {
    const sql = await readFile(path.join(pasta, nome), "utf8");
    return { nome, sql, checksum: createHash("sha256").update(sql).digest("hex") };
  }));
}
async function migrar(pool) {
  const arquivos = await arquivosMigracao();
  const client = await pool.connect();
  let iniciado = false;
  try {
    await client.query("BEGIN");
    iniciado = true;
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_ID]);
    await client.query("CREATE SCHEMA IF NOT EXISTS integracao");
    await client.query(`CREATE TABLE IF NOT EXISTS integracao.migrations (
      nome text PRIMARY KEY, checksum text NOT NULL, aplicado_em timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query("SELECT nome, checksum FROM integracao.migrations");
    const existentes = new Map(rows.map(r => [r.nome, r.checksum]));
    for (const [nome, checksum] of existentes) {
      if (!arquivos.some(a => a.nome === nome && a.checksum === checksum)) {
        throw new Error("Histórico de migrations incompatível");
      }
    }
    let aplicadas = 0;
    for (const arquivo of arquivos) {
      if (existentes.has(arquivo.nome)) continue;
      await client.query(arquivo.sql);
      await client.query("INSERT INTO integracao.migrations (nome, checksum) VALUES ($1, $2)", [arquivo.nome, arquivo.checksum]);
      aplicadas++;
    }
    await client.query("COMMIT");
    iniciado = false;
    return aplicadas;
  } catch (error) {
    if (iniciado) {
      try { await client.query("ROLLBACK"); } catch { /* conexão será descartada */ }
    }
    throw error;
  } finally {
    client.release();
  }
}
async function verificarMigracoes(pool) {
  const arquivos = await arquivosMigracao();
  const { rows } = await pool.query("SELECT nome, checksum FROM integracao.migrations");
  if (rows.length !== arquivos.length) return false;
  return arquivos.every(a => rows.some(r => r.nome === a.nome && r.checksum === a.checksum));
}
module.exports = { migrar, verificarMigracoes };
