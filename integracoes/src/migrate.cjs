"use strict";
const { criarPool } = require("./database.cjs");
const { migrar } = require("./migrations.cjs");
async function main() {
  const pool = criarPool();
  try {
    const total = await migrar(pool);
    console.log("Migrations aplicadas: " + total);
  } finally {
    await pool.end();
  }
}
main().catch(() => {
  console.error("Falha ao aplicar migrations. Confira a configuração e o histórico.");
  process.exitCode = 1;
});
