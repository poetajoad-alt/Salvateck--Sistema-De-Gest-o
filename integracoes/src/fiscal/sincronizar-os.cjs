"use strict";

const { createHash } = require("node:crypto");

class ErroSincronizacaoOs extends Error {
  constructor(statusCode, status) {
    super(status);
    this.statusCode = statusCode;
    this.status = status;
  }
}
const invalido = () => new ErroSincronizacaoOs(400, "invalid_request");
const documento = value => String(value || "").replace(/\D/g, "");
const idValido = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);

function valorEmCentavos(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 ||
      value > 92233720368547758) return null;
  const convertido = Math.round(value * 100);
  if (!Number.isSafeInteger(convertido) || convertido <= 0 ||
      Math.abs(value * 100 - convertido) > 0.00001) return null;
  return String(convertido);
}

function mapearOrdem(osId, dados, contexto) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      dados.versaoFluxo !== 2 || dados.status !== "concluida") {
    return { elegivel: false, motivo: "fora_do_ciclo_faturavel" };
  }
  const valorCentavos = valorEmCentavos(dados.valorSalvateck);
  const tomadorDocumento = documento(
    dados.condominio?.cnpj || dados.condominioCnpj ||
    dados.cliente?.documento || dados.cliente?.cpfCnpj || "",
  );
  const codigo = String(dados.codigo || dados.numero || osId).trim();
  if (!valorCentavos || !/^(?:\d{11}|\d{14})$/.test(tomadorDocumento) ||
      !codigo || codigo.length > 80) {
    return { elegivel: false, motivo: "dados_fiscais_incompletos" };
  }
  const base = {
    osId,
    codigo,
    prestadorDocumento: contexto.prestadorDocumento,
    tomadorDocumento,
    valorCentavos,
    versaoFluxo: 2,
    status: "concluida",
  };
  const revisaoOrigem = createHash("sha256")
    .update(JSON.stringify(base), "utf8")
    .digest("hex");
  return { elegivel: true, ...base, revisaoOrigem };
}

function criarSincronizadorOs({ pool, firestore, contexto, carregarOrdem = null }) {
  if (!pool || typeof pool.query !== "function" ||
      (!firestore && typeof carregarOrdem !== "function") ||
      !contexto || !["sandbox", "producao"].includes(contexto.ambiente) ||
      !/^\d{14}$/.test(contexto.prestadorDocumento || "")) {
    throw new TypeError("Configuração de sincronização fiscal inválida");
  }

  const lerDocumento = carregarOrdem || (async osId => {
    const ref = firestore.collection("ordens").doc(osId);
    const snapshot = await ref.get();
    return snapshot.exists ? snapshot.data() : null;
  });

  async function lerSnapshot(osId) {
    if (!idValido(osId)) throw invalido();
    let origem;
    try { origem = await lerDocumento(osId); }
    catch { throw new ErroSincronizacaoOs(503, "firestore_unavailable"); }
    return mapearOrdem(osId, origem, contexto);
  }

  async function desativar(osId) {
    await pool.query(
      "UPDATE fiscal.os_faturaveis SET elegivel=false, sincronizado_em=now() WHERE ambiente=$1 AND os_firebase_id=$2",
      [contexto.ambiente, osId],
    );
  }

  async function sincronizar(ids) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
        ids.some(id => !idValido(id)) || new Set(ids).size !== ids.length) {
      throw invalido();
    }
    const resultados = [];
    for (const osId of ids) {
      const origem = await lerSnapshot(osId);
      if (!origem.elegivel) {
        await desativar(osId);
        resultados.push({ osId, resultado: "ignorada", motivo: origem.motivo });
        continue;
      }
      const { rows } = await pool.query(
        "INSERT INTO fiscal.os_faturaveis (ambiente, os_firebase_id, codigo_os, prestador_documento, tomador_documento, valor_centavos, versao_fluxo, revisao_origem, elegivel, sincronizado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,now()) ON CONFLICT (ambiente, os_firebase_id) DO UPDATE SET codigo_os=EXCLUDED.codigo_os, prestador_documento=EXCLUDED.prestador_documento, tomador_documento=EXCLUDED.tomador_documento, valor_centavos=EXCLUDED.valor_centavos, versao_fluxo=EXCLUDED.versao_fluxo, revisao_origem=EXCLUDED.revisao_origem, elegivel=true, sincronizado_em=now() WHERE fiscal.os_faturaveis.revisao_origem=EXCLUDED.revisao_origem OR NOT EXISTS (SELECT 1 FROM fiscal.nota_os_alocacoes a WHERE a.ambiente=EXCLUDED.ambiente AND a.os_firebase_id=EXCLUDED.os_firebase_id AND a.status='confirmada') RETURNING os_firebase_id",
        [contexto.ambiente, origem.osId, origem.codigo,
          origem.prestadorDocumento, origem.tomadorDocumento,
          origem.valorCentavos, origem.versaoFluxo, origem.revisaoOrigem],
      );
      if (!rows.length) {
        await desativar(osId);
        resultados.push({ osId, resultado: "revisao_divergente" });
        continue;
      }
      resultados.push({ osId, resultado: "sincronizada" });
    }
    return {
      sincronizadas: resultados.filter(item => item.resultado === "sincronizada").length,
      ignoradas: resultados.filter(item => item.resultado === "ignorada").length,
      divergentes: resultados.filter(item => item.resultado === "revisao_divergente").length,
      itens: resultados,
    };
  }

  async function revisaoAtual(osId) {
    const origem = await lerSnapshot(osId);
    return origem.elegivel ? origem.revisaoOrigem : null;
  }

  return { sincronizar, revisaoAtual };
}

module.exports = {
  criarSincronizadorOs,
  mapearOrdem,
  valorEmCentavos,
  ErroSincronizacaoOs,
};
