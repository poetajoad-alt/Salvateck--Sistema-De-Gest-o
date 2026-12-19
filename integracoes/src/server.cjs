"use strict";
const { criarPool } = require("./database.cjs");
const { verificarMigracoes } = require("./migrations.cjs");
const { criarApi } = require("./api.cjs");
const { configurarFirebase } = require("./auth/firebase.cjs");
const { configurarConsultasFiscais } = require("./fiscal/consultas.cjs");

const port = Number(process.env.PORT || 3015);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT inválida");
const autorizarAdministrador = configurarFirebase(process.env);
const pool = criarPool();
pool.on("error", () => console.error("Conexão ociosa do banco interrompida"));
const consultasFiscais = autorizarAdministrador ? configurarConsultasFiscais(pool) : null;
const server = criarApi({ verificarBanco: () => verificarMigracoes(pool), autorizarAdministrador, consultasFiscais });
server.listen(port, process.env.HOST || "127.0.0.1", () => console.log("API de integrações ativa"));
server.on("error", () => {
  console.error("Falha ao iniciar API");
  process.exitCode = 1;
  pool.end().catch(() => {});
});
let encerrando = false;
function encerrar() {
  if (encerrando) return;
  encerrando = true;
  const limite = setTimeout(() => process.exit(1), 15000);
  limite.unref();
  server.close(() => {
    pool.end().then(() => clearTimeout(limite)).catch(() => { process.exitCode = 1; });
  });
}
process.on("SIGTERM", encerrar);
process.on("SIGINT", encerrar);
