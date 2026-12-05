/* eslint-disable max-len */

"use strict";

const crypto = require("node:crypto");
const METODOS = Object.freeze({
  dinheiro: "Dinheiro", pix: "PIX", transferencia: "Transferência",
  cartao: "Cartão", boleto: "Boleto", outro: "Outro",
});
const STATUS_PERMITIDOS = new Set(["agendada", "agendado", "concluida", "concluido", "finalizada", "finalizado"]);
const normalizar = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const podeEmitir = (status) => STATUS_PERMITIDOS.has(normalizar(status));
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");

function texto(valor, max, campo) {
  const s = typeof valor === "string" ? valor.trim().normalize("NFC").replace(/\s+/g, " ") : "";
  if (!s || s.length > max || !/^[\x20-\x7e\xa0-\xff]+$/.test(s)) {
    throw new Error(campo + " inválido ou muito longo. Utilize caracteres latinos.");
  }
  return s;
}
function id(valor, campo, opcional = false) {
  if (opcional && !valor) return "";
  if (typeof valor !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(valor)) {
    throw new Error(campo + " inválido.");
  }
  return valor;
}
function hoje() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return p.year + "-" + p.month + "-" + p.day;
}
function dataValida(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T12:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s <= hoje();
}
// A data efetiva é informada e confirmada na emissão; não altera o Financeiro.
function pagamentoVinculadoValido(p, d) {
  return !!p && p.tipo === "income" && p.status === "paid" &&
    String(p.ordemId || p.ordem?.id || "") === d.ordemId &&
    Math.round(Number(p.valor) * 100) === d.valorCentavos &&
    (!p.formaPagamento || p.formaPagamento === d.formaPagamento);
}
function documentoValido(valor) {
  const d = String(valor || "").toUpperCase().replace(/[.\-/\s]/g, "");
  if (/^(\d)\1+$/.test(d)) return "";
  if (/^\d{11}$/.test(d)) {
    for (let n = 9; n <= 10; n++) {
      let soma = 0;
      for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
      const dv = (soma * 10) % 11;
      if (Number(d[n]) !== (dv === 10 ? 0 : dv)) return "";
    }
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (/^[A-Z0-9]{12}\d{2}$/.test(d)) {
    for (let n = 12; n <= 13; n++) {
      let soma = 0; let peso = 2;
      for (let i = n - 1; i >= 0; i--) {
        soma += (d.charCodeAt(i) - 48) * peso;
        peso = peso === 9 ? 2 : peso + 1;
      }
      const resto = soma % 11;
      if (Number(d[n]) !== (resto < 2 ? 0 : 11 - resto)) return "";
    }
    return d.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/, "$1.$2.$3/$4-$5");
  }
  return "";
}
const UNIDADES = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"];
const DEZ = ["dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
function grupo(n) {
  if (n === 100) return "cem";
  const c = Math.floor(n / 100); const r = n % 100;
  const p = r < 10 ? UNIDADES[r] : r < 20 ? DEZ[r - 10] :
    [DEZENAS[Math.floor(r / 10)], UNIDADES[r % 10]].filter(Boolean).join(" e ");
  return [CENTENAS[c], p].filter(Boolean).join(" e ");
}
function inteiro(n) {
  if (!n) return "zero";
  if (n < 1000) return grupo(n);
  const m = Math.floor(n / 1000000); const k = Math.floor(n / 1000) % 1000; const r = n % 1000;
  const partes = [];
  if (m) partes.push(m === 1 ? "um milhão" : grupo(m) + " milhões");
  if (k) partes.push(k === 1 ? "mil" : grupo(k) + " mil");
  if (r) partes.push(grupo(r));
  if (partes.length === 1) return partes[0];
  const ultimo = r || k * 1000;
  return partes.slice(0, -1).join(", ") +
    ((r && (r < 100 || r % 100 === 0)) || (!r && ultimo < 100000) ? " e " : " ") +
    partes[partes.length - 1];
}
function porExtenso(centavos) {
  if (!Number.isSafeInteger(centavos) || centavos < 1 || centavos > 99999999999) throw new Error("Valor inválido.");
  const reais = Math.floor(centavos / 100); const c = centavos % 100;
  const partes = [];
  if (reais) partes.push(inteiro(reais) + (reais === 1 ? " real" : reais % 1000000 === 0 ? " de reais" : " reais"));
  if (c) partes.push(inteiro(c) + (c === 1 ? " centavo" : " centavos"));
  const s = partes.join(" e ");
  return s[0].toUpperCase() + s.slice(1) + ".";
}
function validarEntrada(data) {
  if (data.avulso !== undefined && typeof data.avulso !== "boolean") throw new Error("Origem do recibo inválida.");
  const avulso = data.avulso === true;
  const ordemId = id(data.ordemId, "Ordem", avulso);
  const financeiroId = id(data.financeiroId, "Pagamento", true);
  if (avulso && (ordemId || financeiroId)) throw new Error("Recibo avulso não pode possuir vínculo com OS ou Financeiro.");
  const chave = id(data.chave, "Chave");
  if (!/^[a-f0-9-]{36}$/i.test(chave)) throw new Error("Chave de emissão inválida.");
  const tipo = data.pagador?.tipo;
  if (!["cliente", "condominio", "outro"].includes(tipo)) throw new Error("Pagador inválido.");
  const documento = documentoValido(data.pagador?.documento);
  if (!documento) throw new Error("CPF/CNPJ inválido.");
  const nome = texto(data.pagador?.nome, 100, "Nome do pagador");
  const valorCentavos = data.valorCentavos;
  const valorPorExtenso = porExtenso(valorCentavos);
  const referenteA = texto(data.referenteA, 180, "Referência");
  const formaPagamento = data.formaPagamento;
  if (!Object.hasOwn(METODOS, formaPagamento)) throw new Error("Forma de pagamento inválida.");
  const detalhePagamento = formaPagamento === "outro" ? texto(data.detalhePagamento, 50, "Forma de pagamento") : "";
  if (!dataValida(data.dataPagamento)) throw new Error("Data de pagamento inválida ou futura.");
  if (data.confirmado !== true) throw new Error("Confirme o recebimento antes de emitir.");
  // Manter a estrutura original para preservar o fingerprint das tentativas vinculadas.
  return {ordemId, financeiroId, chave, ...(avulso ? {avulso: true} : {}), pagador: {tipo, nome, documento},
    valorCentavos, valorPorExtenso, referenteA, formaPagamento, detalhePagamento,
    dataPagamento: data.dataPagamento};
}
module.exports = {METODOS, podeEmitir, hash, texto, id, hoje, dataValida, documentoValido, porExtenso, validarEntrada, pagamentoVinculadoValido};
