"use strict";
const http = require("node:http");

function responder(res, status, corpo) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(corpo));
}

function criarApi({ verificarBanco, autorizarAdministrador = null }) {
  if (typeof verificarBanco !== "function") throw new TypeError("verificarBanco obrigatório");
  return http.createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (req, res) => {
    if (req.method !== "GET" || !["/health", "/ready", "/auth/me"].includes(req.url)) {
      return responder(res, 404, { status: "not_found" });
    }
    if (req.url === "/health") return responder(res, 200, { status: "ok" });
    if (req.url === "/auth/me") {
      if (typeof autorizarAdministrador !== "function") return responder(res, 503, { status: "auth_unavailable" });
      try {
        const sessao = await autorizarAdministrador(req.headers.authorization);
        if (!sessao || sessao.role !== "admin" || typeof sessao.uid !== "string" || !sessao.uid)
          return responder(res, 403, { status: "forbidden" });
        return responder(res, 200, { status: "ok", uid: sessao.uid, role: "admin" });
      } catch (error) {
        if (error?.statusCode === 401) return responder(res, 401, { status: "unauthenticated" });
        if (error?.statusCode === 403) return responder(res, 403, { status: "forbidden" });
        return responder(res, 503, { status: "auth_unavailable" });
      }
    }
    try {
      if (await verificarBanco() === true) return responder(res, 200, { status: "ready" });
    } catch { /* não expor erros internos ou credenciais */ }
    return responder(res, 503, { status: "unavailable" });
  });
}
module.exports = { criarApi };
