"use strict";
const { criarPool } = require("./database.cjs");
const { verificarMigracoes } = require("./migrations.cjs");
const { criarRascunhos } = require("./cobrancas/rascunhos.cjs");
const { criarApi } = require("./api.cjs");
const { configurarFirebaseServicos } = require("./auth/firebase.cjs");
const { configurarConsultasFiscais } = require("./fiscal/consultas.cjs");
const { criarValidacaoFiscal } = require("./fiscal/validar-nota.cjs");
const { criarSincronizadorOs } = require("./fiscal/sincronizar-os.cjs");
const { criarConciliacaoFiscal } = require("./fiscal/conciliacao.cjs");
const { criarPersistenciaLaudos } = require("./laudos/persistencia.cjs");
const { configurarStorageLaudos } = require("./laudos/storage-privado.cjs");

const port = Number(process.env.PORT || 3015);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT inválida");
const firebase = configurarFirebaseServicos(process.env);
const autorizarAdministrador = firebase?.autorizarAdministrador ?? null;
const pool = criarPool();
pool.on("error", () => console.error("Conexão ociosa do banco interrompida"));
const consultasFiscais = autorizarAdministrador ? configurarConsultasFiscais(pool) : null;
const laudos = autorizarAdministrador
  ? criarPersistenciaLaudos(pool, firebase?.firestore ?? null, () => configurarStorageLaudos(process.env))
  : null;
const rascunhos = consultasFiscais ? criarRascunhos(pool,{ambiente:process.env.FISCAL_AMBIENTE,prestadorDocumento:process.env.FISCAL_PRESTADOR_DOCUMENTO}) : null;
const contextoFiscal = {ambiente:process.env.FISCAL_AMBIENTE,prestadorDocumento:process.env.FISCAL_PRESTADOR_DOCUMENTO};
const sincronizadorOs = consultasFiscais && firebase?.firestore
  ? criarSincronizadorOs({pool,firestore:firebase.firestore,contexto:contextoFiscal})
  : null;
const validacaoFiscal = consultasFiscais ? criarValidacaoFiscal(pool,contextoFiscal) : null;
const conciliacaoFiscal = consultasFiscais && sincronizadorOs
  ? criarConciliacaoFiscal(pool,contextoFiscal,sincronizadorOs.revisaoAtual)
  : null;
const origensPermitidas = String(process.env.FISCAL_WEB_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
const server = criarApi({ verificarBanco: () => verificarMigracoes(pool), autorizarAdministrador, consultasFiscais, rascunhos, laudos, sincronizadorOs, validacaoFiscal, conciliacaoFiscal, origensPermitidas });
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
