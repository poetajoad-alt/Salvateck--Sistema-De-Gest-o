import { pertenceAoNovoCiclo } from "./ciclo-operacional.mjs";
export function classificarParaFaturamento(ordem, lancamentos = []) {
  if (!pertenceAoNovoCiclo(ordem) || ordem.status !== "concluida") return "inelegivel";
  if (typeof ordem.valorSalvateck !== "number" || !Number.isFinite(ordem.valorSalvateck) || ordem.valorSalvateck <= 0) return "sem_valor";
  if (ordem.faturamentoStatus || lancamentos.length) return "revisao";
  return "candidata";
}
