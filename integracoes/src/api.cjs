"use strict";
const http = require("node:http");
const { ErroCobranca } = require("./cobrancas/rascunhos.cjs");
async function lerJson(req) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers["content-type"] || "")) throw new ErroCobranca(415,"invalid_content_type");
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>16384) throw new ErroCobranca(413,"payload_too_large"); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new ErroCobranca(400,"invalid_request"); }
}
const { ErroConsulta } = require("./fiscal/consultas.cjs");
const { MAX } = require("./fiscal/storage-privado.cjs");

function responder(res, status, corpo) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...Object.fromEntries(["Access-Control-Allow-Origin", "Vary"].filter(name => res.getHeader(name)).map(name => [name, res.getHeader(name)])),
  });
  res.end(JSON.stringify(corpo));
}

function criarApi({ verificarBanco, autorizarAdministrador = null, consultasFiscais = null, rascunhos = null, origensPermitidas = [] }) {
  if (typeof verificarBanco !== "function") throw new TypeError("verificarBanco obrigatório");
  if (!Array.isArray(origensPermitidas) || origensPermitidas.some(origin => {
    try {
      const url = new URL(origin);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      return !["http:", "https:"].includes(url.protocol) || url.origin !== origin ||
        (url.protocol === "http:" && !local);
    }
    catch { return true; }
  })) throw new TypeError("Origens fiscais inválidas");
  const origens = new Set(origensPermitidas);
  return http.createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (req, res) => {
    const origin = req.headers.origin || "";
    const corsHeaders = origens.has(origin) ? {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
    } : {};
    if (req.method === "OPTIONS") {
      if (!origens.has(origin)) return responder(res, 403, { status: "forbidden" });
      res.writeHead(204, {
        ...corsHeaders,
        "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
        "Cache-Control": "no-store",
      });
      return res.end();
    }
    if (Object.keys(corsHeaders).length) {
      for (const [name, value] of Object.entries(corsHeaders)) res.setHeader(name, value);
    }
    const q = req.url.indexOf("?");
    const caminho = q < 0 ? req.url : req.url.slice(0, q);
    const query = q < 0 ? "" : req.url.slice(q + 1);
    const fiscalLista = caminho === "/fiscal/notas";
    const fiscalItem = /^\/fiscal\/notas\/([^/]+)(?:\/documentos\/([^/]+))?$/.exec(caminho);
    const fiscalConciliacao = /^\/fiscal\/notas\/([^/]+)\/conciliacao$/.exec(caminho);
    const rotaFiscal = fiscalLista || fiscalItem || fiscalConciliacao;
    const authMe = req.url === "/auth/me";
    const consultaRascunho = req.method === "GET" && /^\/cobrancas\/notas\/([^/]+)$/.exec(req.url);
    const editarRascunho = req.method === "PATCH" && /^\/cobrancas\/rascunhos\/([^/]+)$/.exec(req.url);
    const cancelarRascunho = req.method === "POST" && /^\/cobrancas\/rascunhos\/([^/]+)\/cancelar$/.exec(req.url);
    const listaCobrancas = req.method === "GET" && caminho === "/cobrancas";
    const rotaRascunho = listaCobrancas || consultaRascunho || editarRascunho || cancelarRascunho || (req.method === "POST" && req.url === "/cobrancas/rascunhos");
    if (!rotaRascunho && (req.method !== "GET" || (!rotaFiscal && !["/health", "/ready", "/auth/me"].includes(req.url))))
      return responder(res, 404, { status: "not_found" });
    if (req.url === "/health") return responder(res, 200, { status: "ok" });
    if (authMe || rotaFiscal || rotaRascunho) {
      if (typeof autorizarAdministrador !== "function") return responder(res, 503, { status: "auth_unavailable" });
      let sessao;
      try {
        sessao = await autorizarAdministrador(req.headers.authorization);
        if (!sessao || sessao.role !== "admin" || typeof sessao.uid !== "string" || !sessao.uid)
          return responder(res, 403, { status: "forbidden" });
      } catch (error) {
        if (error?.statusCode === 401) return responder(res, 401, { status: "unauthenticated" });
        if (error?.statusCode === 403) return responder(res, 403, { status: "forbidden" });
        return responder(res, 503, { status: "auth_unavailable" });
      }
      if (authMe) return responder(res, 200, { status: "ok", uid: sessao.uid, role: "admin" });
      if (rotaRascunho) {
        if (!rascunhos) return responder(res,503,{status:"billing_unavailable"});
        try {
          if (listaCobrancas) return responder(res,200,await rascunhos.listar(query));
          if (consultaRascunho) return responder(res,200,await rascunhos.consultar(consultaRascunho[1]));
          if (editarRascunho) return responder(res,200,await rascunhos.editar(editarRascunho[1],await lerJson(req),sessao.uid));
          if (cancelarRascunho) return responder(res,200,await rascunhos.cancelar(cancelarRascunho[1],await lerJson(req),sessao.uid));
          return responder(res,201,await rascunhos.criar(await lerJson(req),sessao.uid));
        }
        catch(e) { return e instanceof ErroCobranca ? responder(res,e.statusCode,{status:e.message}) : responder(res,503,{status:"billing_unavailable"}); }
      }
      if (!consultasFiscais) return responder(res, 503, { status: "fiscal_unavailable" });
      try {
        if (req.url.length > 2300 || (fiscalItem && query !== ""))
          return responder(res, 400, { status: "invalid_request" });
        if (fiscalLista) return responder(res, 200, await consultasFiscais.listar(query));
        if (fiscalConciliacao) {
          if (query || typeof consultasFiscais.conciliacao !== "function") return responder(res,400,{status:"invalid_request"});
          const dados = await consultasFiscais.conciliacao(fiscalConciliacao[1]);
          return dados ? responder(res,200,dados) : responder(res,404,{status:"not_found"});
        }
        const [, id, formato] = fiscalItem;
        if (!formato) {
          const nota = await consultasFiscais.detalhar(id);
          return nota ? responder(res, 200, nota) : responder(res, 404, { status: "not_found" });
        }
        const bytes = await consultasFiscais.baixar(id, formato);
        if (bytes === null) return responder(res, 404, { status: "not_found" });
        if (!["xml","pdf"].includes(formato) || !/^[1-9]\d{0,18}$/.test(id) ||
            !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX[formato])
          return responder(res, 503, { status: "fiscal_unavailable" });
        // Não redireciona nem usa URLs assinadas/tokens de download.
        res.writeHead(200, {
          "Content-Type": formato === "xml" ? "application/xml" : "application/pdf",
          "Content-Disposition": 'attachment; filename="nfse-' + id + "." + formato + '"',
          "Content-Length": bytes.length,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Referrer-Policy": "no-referrer",
          ...corsHeaders,
        });
        return res.end(bytes);
      } catch (error) {
        // Não expor erros de SQL, Storage, dados fiscais ou caminhos internos.
        if (error instanceof ErroConsulta && error.statusCode === 400)
          return responder(res, 400, { status: "invalid_request" });
        return responder(res, 503, { status: "fiscal_unavailable" });
      }
    }
    try {
      if (await verificarBanco() === true) return responder(res, 200, { status: "ready" });
    } catch { /* não expor erros internos ou credenciais */ }
    return responder(res, 503, { status: "unavailable" });
  });
}
module.exports = { criarApi };
