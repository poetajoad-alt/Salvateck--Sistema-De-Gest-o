// Contrato puro do ciclo operacional. Não ativa o corte nem grava no Firebase.
export const VERSAO_FLUXO_ATUAL = 2;

export function classificarFluxo(registro) {
  if (!registro || typeof registro !== "object" || Array.isArray(registro)) return "invalido";
  if (!Object.prototype.hasOwnProperty.call(registro, "versaoFluxo") || registro.versaoFluxo === 1) return "historico";
  if (registro.versaoFluxo === VERSAO_FLUXO_ATUAL) return "atual";
  return "invalido";
}

export function pertenceAoNovoCiclo(registro) {
  return classificarFluxo(registro) === "atual";
}

export function pertenceAoHistorico(registro) {
  return classificarFluxo(registro) === "historico";
}

export function exigirNovoCiclo(registro) {
  if (!pertenceAoNovoCiclo(registro)) throw new Error("FLUXO_OPERACIONAL_NAO_PERMITIDO");
}

export function identificarNovoRegistro(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) throw new TypeError("REGISTRO_INVALIDO");
  if (Object.prototype.hasOwnProperty.call(dados, "versaoFluxo")) throw new Error("VERSAO_JA_DEFINIDA");
  return { ...dados, versaoFluxo: VERSAO_FLUXO_ATUAL };
}
