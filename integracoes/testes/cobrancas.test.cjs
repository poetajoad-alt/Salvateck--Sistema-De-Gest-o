"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { dividirCentavos, validarParcelamento, sugerirParcelamento } = require("../dominio/cobrancas.cjs");

test("divide centavos sem perder saldo", () => {
  assert.deepEqual(dividirCentavos(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(dividirCentavos(100, 1), [100]);
});

test("preserva o total exato em seis parcelas", () => {
  const parcelas = sugerirParcelamento(600001, 6, "2027-01-10");
  assert.equal(parcelas.reduce((soma, p) => soma + p.valorCentavos, 0), 600001);
  assert.equal(parcelas[5].numero, 6);
  assert.equal(parcelas[5].vencimento, "2027-06-10");
});

test("mantém o dia original após fevereiro", () => {
  const parcelas = sugerirParcelamento(300, 3, "2027-01-31");
  assert.deepEqual(parcelas.map(p => p.vencimento), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.equal(sugerirParcelamento(200, 2, "2028-01-31")[1].vencimento, "2028-02-29");
});

test("aceita valores e vencimentos personalizados", () => {
  const parcelas = validarParcelamento(90000, [
    { valorCentavos: 40000, vencimento: "2027-01-11" },
    { valorCentavos: 50000, vencimento: "2027-03-23" },
  ]);
  assert.equal(parcelas[1].numero, 2);
});

test("rejeita valores monetários e quantidades inválidas", () => {
  for (const valor of [0, -1, 1.5, "100", NaN, Infinity]) {
    assert.throws(() => dividirCentavos(valor, 1));
  }
  for (const quantidade of [0, 7, 1.5, "3"]) {
    assert.throws(() => dividirCentavos(100, quantidade));
  }
  assert.throws(() => dividirCentavos(2, 3));
});

test("rejeita data inexistente e total divergente", () => {
  assert.throws(() => sugerirParcelamento(100, 1, "2027-02-29"));
  assert.throws(() => validarParcelamento(100, [{ valorCentavos: 99, vencimento: "2027-01-10" }]));
  assert.throws(() => validarParcelamento(100, [{ valorCentavos: 101, vencimento: "2027-01-10" }]));
});

test("rejeita datas repetidas e fora de ordem", () => {
  for (const data of ["2027-01-10", "2027-01-09"]) {
    assert.throws(() => validarParcelamento(200, [
      { valorCentavos: 100, vencimento: "2027-01-10" },
      { valorCentavos: 100, vencimento: data },
    ]));
  }
});
