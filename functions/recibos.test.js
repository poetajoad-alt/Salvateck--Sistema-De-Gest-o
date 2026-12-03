/* eslint-disable max-len */

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {podeEmitir, porExtenso, documentoValido, validarEntrada, hoje, pagamentoVinculadoValido} = require("./recibos-dados");
const {criarPdf} = require("./recibos-pdf");
test("status permitido e bloqueado", () => {
  for (const s of ["agendada", "concluída", "finalizada"]) assert.equal(podeEmitir(s), true);
  for (const s of ["cancelada", "recusada", "em-analise", "aguardando-validacao", "nova-solicitacao"]) assert.equal(podeEmitir(s), false);
});
test("valor por extenso", () => {
  assert.equal(porExtenso(360000), "Três mil e seiscentos reais.");
  assert.equal(porExtenso(101), "Um real e um centavo.");
  assert.equal(porExtenso(1), "Um centavo.");
  assert.equal(porExtenso(100000000), "Um milhão de reais.");
  assert.throws(()=>porExtenso(0)); assert.throws(()=>porExtenso(1.2));
});
test("documentos", () => {
  assert.equal(documentoValido("52998224725"), "529.982.247-25");
  assert.equal(documentoValido("11222333000181"), "11.222.333/0001-81");
  assert.equal(documentoValido("00000000000"), "");
});
const exemplo={ordemId: "os1", financeiroId: "", chave: "12345678-1234-4123-8123-123456789abc",
  pagador: {tipo: "cliente", nome: "Cliente de Teste", documento: "52998224725"}, valorCentavos: 360000,
  referenteA: "Orçamento de teste", formaPagamento: "pix", dataPagamento: hoje(), confirmado: true};
test("validação da entrada", ()=>{
  assert.equal(validarEntrada(exemplo).valorPorExtenso, "Três mil e seiscentos reais.");
  assert.throws(()=>validarEntrada({...exemplo, confirmado: false}));
  assert.throws(()=>validarEntrada({...exemplo, dataPagamento: "2099-01-01"}));
});
test("PDF A4 uma página, xref válido e logotipo", ()=>{
  const b=criarPdf({...validarEntrada(exemplo), numero: 58, dataEmissao: hoje()});
  assert.ok(b.subarray(0, 8).toString().startsWith("%PDF-1.4"));
  const s=b.toString("latin1");
  assert.ok(s.includes("/Count 1")); assert.ok(s.includes("/Subtype /Image"));
  const pos=Number(s.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(s.slice(pos, pos+4), "xref");
  assert.ok(s.includes(Buffer.from("R$ 3.600,00", "latin1").toString("hex")));
  const max=criarPdf({...validarEntrada({...exemplo, pagador: {...exemplo.pagador, nome: "W".repeat(100)}, referenteA: "W".repeat(180), valorCentavos: 99999999999, formaPagamento: "outro", detalhePagamento: "W".repeat(50)}), numero: 999999999, dataEmissao: hoje()});
  assert.ok(max.length>10000);
});

test("data livre no recibo vinculado, preservando valor, OS e forma", () => {
  const d = validarEntrada({...exemplo, financeiroId: "fin1", dataPagamento: "2025-01-02", referenteA: "OS-0026 - Manutenção"});
  const p = {tipo: "income", status: "paid", ordemId: "os1", valor: 3600, formaPagamento: "pix"};
  for (const pagamentoEm of ["", "2025-01-01", "Não informada", {seconds: 1735776000}]) {
    assert.equal(pagamentoVinculadoValido({...p, pagamentoEm}, d), true);
  }
  assert.equal(pagamentoVinculadoValido({...p, valor: 150}, d), false);
  assert.equal(pagamentoVinculadoValido({...p, ordemId: "outra"}, d), false);
  assert.equal(pagamentoVinculadoValido({...p, status: "pending"}, d), false);
  assert.equal(pagamentoVinculadoValido({...p, formaPagamento: "dinheiro"}, d), false);
  assert.throws(() => validarEntrada({...d, confirmado: true, dataPagamento: "2025-02-30"}));
  assert.throws(() => validarEntrada({...d, confirmado: true, dataPagamento: ""}));
});
