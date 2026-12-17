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

function criarApi({ verificarBanco }) {
  if (typeof verificarBanco !== "function") throw new TypeError("verificarBanco obrigatório");
  return http.createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (req, res) => {
    if (req.method !== "GET" || !["/health", "/ready"].includes(req.url)) {
      return responder(res, 404, { status: "not_found" });
    }
    if (req.url === "/health") return responder(res, 200, { status: "ok" });
    try {
      if (await verificarBanco() === true) return responder(res, 200, { status: "ready" });
    } catch { /* não expor erros internos ou credenciais */ }
    return responder(res, 503, { status: "unavailable" });
  });
}
module.exports = { criarApi };
