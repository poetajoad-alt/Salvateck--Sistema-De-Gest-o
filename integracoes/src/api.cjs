"use strict";
const http = require("node:http");
const { ErroCobranca } = require("./cobrancas/rascunhos.cjs");
const { ErroLaudo } = require("./laudos/persistencia.cjs");
async function lerJson(req) {
  if (!/^application\\/json(?:\\s*;.*)?$/i.test(req.headers["content-type"] || "")) throw new ErroCobranca(415,"invalid_content_type");
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>16384) throw new ErroCobranca(413,"payload_too_large"); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new ErroCobranca(400,"invalid_request"); }
}
async function lerAnexo(req) {
  const mimeType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  const limites = {
    "image/jpeg": 10 * 1024 * 1024, "image/png": 10 * 1024 * 1024, "image/webp": 10 * 1024 * 1024,
    "audio/webm": 25 * 1024 * 1024, "audio/mp4": 25 * 1024 * 1024,
    "audio/mpeg": 25 * 1024 * 1024, "audio/ogg": 25 * 1024 * 1024, "audio/wav": 25 * 1024 * 1024,
  };
  const limite = limites[mimeType];
  if (!limite) throw new ErroLaudo(415, "anexo_invalido");
  const declarado = req.headers["content-length"];
  if (declarado !== undefined && (!/^\d+$/.test(declarado) || Number(declarado) > limite))
    throw new ErroLaudo(413, "payload_too_large");
  const chunks = [];
  let tamanho = 0;
  for await (const chunk of req) {
    tamanho += chunk.length;
    if (tamanho > limite) throw new ErroLaudo(413, "payload_too_large");
    chunks.push(chunk);
  }
  if (!tamanho) throw new ErroLaudo(400, "anexo_invalido");
  let nomeOriginal;
  try { nomeOriginal = decodeURIComponent(String(req.headers["x-file-name"] || "")); }
  catch { throw new ErroLaudo(400, "anexo_invalido"); }
  nomeOriginal = nomeOriginal.split(/[\\/]/).pop().trim();
  if (!nomeOriginal || nomeOriginal.length > 255 || /[\u0000-\u001f\u007f]/.test(nomeOriginal))
    throw new ErroLaudo(400, "anexo_invalido");
  return { bytes: Buffer.concat(chunks, tamanho), mimeType, nomeOriginal };
}
const { ErroConsulta } = require("./fiscal/consultas.cjs");
const { ErroValidacaoFiscal } = require("./fiscal/validar-nota.cjs");
const { ErroSincronizacaoOs } = require("./fiscal/sincronizar-os.cjs");
const { ErroConciliacao } = require("./fiscal/conciliacao.cjs");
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

function criarApi({ verificarBanco, autorizarAdministrador = null, consultasFiscais = null, rascunhos = null, laudos = null, sincronizadorOs = null, validacaoFiscal = null, conciliacaoFiscal = null, origensPermitidas = [] }) {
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
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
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
    const validarNota = req.method === "POST" && /^\/fiscal\/notas\/([^/]+)\/validar$/.exec(caminho);
    const sincronizarOrdens = req.method === "POST" && req.url === "/fiscal/ordens/sincronizar";
    const sugerirAlocacao = req.method === "POST" && /^\/fiscal\/notas\/([^/]+)\/conciliacao\/alocacoes$/.exec(caminho);
    const confirmarAlocacao = req.method === "POST" && /^\/fiscal\/alocacoes\/([^/]+)\/confirmar$/.exec(caminho);
    const rejeitarAlocacao = req.method === "POST" && /^\/fiscal\/alocacoes\/([^/]+)\/rejeitar$/.exec(caminho);
    const rotaFiscalLeitura = req.method === "GET" && (fiscalLista || fiscalItem || fiscalConciliacao);
    const rotaFiscal = rotaFiscalLeitura || validarNota || sincronizarOrdens || sugerirAlocacao || confirmarAlocacao || rejeitarAlocacao;
    const authMe = req.url === "/auth/me";
    const consultaRascunho = req.method === "GET" && /^\/cobrancas\/notas\/([^/]+)$/.exec(req.url);
    const editarRascunho = req.method === "PATCH" && /^\/cobrancas\/rascunhos\/([^/]+)$/.exec(req.url);
    const cancelarRascunho = req.method === "POST" && /^\/cobrancas\/rascunhos\/([^/]+)\/cancelar$/.exec(req.url);
    const listaCobrancas = req.method === "GET" && caminho === "/cobrancas";
    const rotaRascunho = listaCobrancas || consultaRascunho || editarRascunho || cancelarRascunho || (req.method === "POST" && req.url === "/cobrancas/rascunhos");
    const listaLaudos = req.method === "GET" && caminho === "/laudos";
    const resumoLaudos = req.method === "GET" && caminho === "/laudos/resumo";
    const buscaOrdemLaudo = req.method === "GET" && caminho === "/laudos/ordens";
    const anexoLaudo = req.method === "POST" && /^\/laudos\/([1-9][0-9]{0,18})\/anexos$/.exec(caminho);
    const consultaLaudo = req.method === "GET" && /^\/laudos\/([1-9][0-9]{0,18})$/.exec(caminho);
    const editaLaudo = req.method === "PATCH" && /^\/laudos\/([1-9][0-9]{0,18})$/.exec(caminho);
    const criaLaudo = req.method === "POST" && req.url === "/laudos/rascunhos";
    const rotaLaudo = listaLaudos || resumoLaudos || buscaOrdemLaudo || consultaLaudo || editaLaudo || criaLaudo || anexoLaudo;
    if (!rotaRascunho && !rotaFiscal && !rotaLaudo && (req.method !== "GET" || !["/health", "/ready", "/auth/me"].includes(req.url)))
      return responder(res, 404, { status: "not_found" });
    if (req.url === "/health") return responder(res, 200, { status: "ok" });
    if (authMe || rotaFiscal || rotaRascunho || rotaLaudo) {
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
      if (rotaLaudo) {
        if (!laudos) return responder(res, 503, { status: "laudo_unavailable" });
        try {
          if (req.url.length > 2300) return responder(res, 400, { status: "invalid_request" });
          if (listaLaudos) return responder(res, 200, await laudos.listar(query));
          if (resumoLaudos) {
            if (query) return responder(res, 400, { status: "invalid_request" });
            return responder(res, 200, await laudos.resumo());
          }
          if (buscaOrdemLaudo) {
            const parametros = new URLSearchParams(query);
            if (parametros.size !== 1 || !parametros.has("referencia") || !parametros.get("referencia"))
              return responder(res, 400, { status: "invalid_request" });
            return responder(res, 200, { ordem: await laudos.buscarOrdem(parametros.get("referencia")) });
          }
          if (consultaLaudo) {
            if (query) return responder(res, 400, { status: "invalid_request" });
            const laudo = await laudos.consultar(consultaLaudo[1]);
            return laudo ? responder(res, 200, laudo) : responder(res, 404, { status: "not_found" });
          }
          if (editaLaudo) {
            if (query) return responder(res, 400, { status: "invalid_request" });
            return responder(res, 200, await laudos.editar(editaLaudo[1], await lerJson(req), sessao.uid));
          }
          if (criaLaudo) return responder(res, 201, await laudos.criar(await lerJson(req), sessao.uid));
          if (anexoLaudo) {
            if (query) return responder(res, 400, { status: "invalid_request" });
            return responder(res, 201, await laudos.adicionarAnexo(anexoLaudo[1], await lerAnexo(req), sessao.uid));
          }
        } catch (error) {
          if (error instanceof ErroCobranca) return responder(res, error.statusCode, { status: error.message });
          if (error instanceof ErroLaudo) return responder(res, error.statusCode, { status: error.status });
          return responder(res, 503, { status: "laudo_unavailable" });
        }
      }
      if (!consultasFiscais) return responder(res, 503, { status: "fiscal_unavailable" });
      try {
        if (req.url.length > 2300 || (fiscalItem && query !== ""))
          return responder(res, 400, { status: "invalid_request" });
        if (validarNota) {
          if (!validacaoFiscal || query) return responder(res, 503, { status: "fiscal_unavailable" });
          return responder(res, 200, await validacaoFiscal.validar(validarNota[1], await lerJson(req), sessao.uid));
        }
        if (sincronizarOrdens) {
          if (!sincronizadorOs) return responder(res, 503, { status: "fiscal_unavailable" });
          const corpo = await lerJson(req);
          if (!corpo || typeof corpo !== "object" || Array.isArray(corpo) ||
              Object.keys(corpo).some(key => key !== "ids"))
            return responder(res, 400, { status: "invalid_request" });
          return responder(res, 200, await sincronizadorOs.sincronizar(corpo.ids));
        }
        if (sugerirAlocacao) {
          if (!conciliacaoFiscal || query) return responder(res, 503, { status: "fiscal_unavailable" });
          return responder(res, 201, await conciliacaoFiscal.sugerir(sugerirAlocacao[1], await lerJson(req), sessao.uid));
        }
        if (confirmarAlocacao) {
          if (!conciliacaoFiscal || query) return responder(res, 503, { status: "fiscal_unavailable" });
          return responder(res, 200, await conciliacaoFiscal.confirmar(confirmarAlocacao[1], await lerJson(req), sessao.uid));
        }
        if (rejeitarAlocacao) {
          if (!conciliacaoFiscal || query) return responder(res, 503, { status: "fiscal_unavailable" });
          return responder(res, 200, await conciliacaoFiscal.rejeitar(rejeitarAlocacao[1], await lerJson(req), sessao.uid));
        }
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
        if (error instanceof ErroCobranca)
          return responder(res, error.statusCode, { status: error.message });
        if (error instanceof ErroConsulta || error instanceof ErroValidacaoFiscal ||
            error instanceof ErroSincronizacaoOs || error instanceof ErroConciliacao)
          return responder(res, error.statusCode, { status: error.status });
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
