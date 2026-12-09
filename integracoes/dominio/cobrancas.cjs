"use strict";

// Regras puras: valores em centavos, datas civis ISO, sem chamadas bancárias.
const MAX_PARCELAS = 6;

function validarCentavos(valor, campo = "valor") {
  if (!Number.isSafeInteger(valor) || valor <= 0) {
    throw new RangeError(campo + " deve ser um inteiro positivo em centavos");
  }
}

function validarData(data) {
  if (typeof data !== "string" || !/^[2-9]\d{3}-\d{2}-\d{2}$/.test(data)) {
    throw new TypeError("Vencimento deve usar AAAA-MM-DD");
  }
  const timestamp = Date.parse(data + "T00:00:00Z");
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== data) {
    throw new RangeError("Vencimento inválido");
  }
  return data;
}

function dividirCentavos(totalCentavos, quantidade) {
  validarCentavos(totalCentavos, "Total");
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS) {
    throw new RangeError("Quantidade deve estar entre 1 e 6");
  }
  if (totalCentavos < quantidade) {
    throw new RangeError("Cada parcela deve ter pelo menos um centavo");
  }
  const base = Math.floor(totalCentavos / quantidade);
  const resto = totalCentavos % quantidade;
  return Array.from({ length: quantidade }, (_, i) => base + (i < resto ? 1 : 0));
}

function vencimentoMensal(primeiro, deslocamento) {
  validarData(primeiro);
  const [ano, mes, dia] = primeiro.split("-").map(Number);
  const inicioMes = new Date(Date.UTC(ano, mes - 1 + deslocamento, 1));
  const ultimoDia = new Date(Date.UTC(inicioMes.getUTCFullYear(), inicioMes.getUTCMonth() + 1, 0)).getUTCDate();
  inicioMes.setUTCDate(Math.min(dia, ultimoDia));
  return validarData(inicioMes.toISOString().slice(0, 10));
}

function validarParcelamento(totalCentavos, parcelas) {
  validarCentavos(totalCentavos, "Total");
  if (!Array.isArray(parcelas) || parcelas.length < 1 || parcelas.length > MAX_PARCELAS) {
    throw new RangeError("Informe de 1 a 6 parcelas");
  }
  let restante = totalCentavos;
  let anterior = "";
  const normalizadas = parcelas.map((parcela, i) => {
    if (!parcela || typeof parcela !== "object") throw new TypeError("Parcela inválida");
    const { valorCentavos, vencimento } = parcela;
    validarCentavos(valorCentavos, "Parcela");
    validarData(vencimento);
    if (vencimento <= anterior) throw new RangeError("Vencimentos devem ser crescentes e distintos");
    if (valorCentavos > restante) throw new RangeError("Soma das parcelas excede o total");
    restante -= valorCentavos;
    anterior = vencimento;
    return { numero: i + 1, valorCentavos, vencimento };
  });
  if (restante !== 0) throw new RangeError("Soma das parcelas difere do total");
  return normalizadas;
}

function sugerirParcelamento(totalCentavos, quantidade, primeiroVencimento) {
  const valores = dividirCentavos(totalCentavos, quantidade);
  return validarParcelamento(totalCentavos, valores.map((valorCentavos, i) => ({
    valorCentavos,
    vencimento: vencimentoMensal(primeiroVencimento, i),
  })));
}

module.exports = { MAX_PARCELAS, dividirCentavos, validarParcelamento, sugerirParcelamento };
