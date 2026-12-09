"use strict";

// Contrato estrutural da sugestão editorial. Não valida fatos técnicos e
// não representa aprovação, diagnóstico ou autorização de emissão.
const CAMPOS_TEXTO = Object.freeze([
  "titulo", "sistemaAvaliado", "objetivo", "constatacoes",
  "diagnosticoInformado", "intervencoesRealizadas", "anomaliasAdicionais",
  "recomendacoes", "consideracoesFinais",
]);
const MAX_TEXTO = 12000;
const MAX_PENDENCIAS = 30;

function validarSugestaoLaudo(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
    throw new TypeError("A sugestão deve ser um objeto");
  }
  const esperados = [...CAMPOS_TEXTO, "informacoesPendentes"];
  const chaves = Object.keys(dados);
  if (chaves.length !== esperados.length ||
      !esperados.every((campo) => Object.hasOwn(dados, campo))) {
    throw new TypeError("Estrutura de sugestão inválida");
  }
  const secoes = {};
  for (const campo of CAMPOS_TEXTO) {
    const valor = dados[campo];
    if (typeof valor !== "string" || valor.length > MAX_TEXTO) {
      throw new TypeError("Texto inválido em " + campo);
    }
    secoes[campo] = valor.trim();
  }
  const pendencias = dados.informacoesPendentes;
  if (!Array.isArray(pendencias) || pendencias.length > MAX_PENDENCIAS ||
      !pendencias.every((item) => typeof item === "string" && item.trim() && item.length <= 500)) {
    throw new TypeError("Lista de pendências inválida");
  }
  return {
    ...secoes,
    informacoesPendentes: pendencias.map((item) => item.trim()),
    requerRevisaoHumana: true,
  };
}

module.exports = { CAMPOS_TEXTO, validarSugestaoLaudo };
