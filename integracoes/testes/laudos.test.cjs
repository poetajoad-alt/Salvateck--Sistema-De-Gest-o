"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CAMPOS_TEXTO, validarSugestaoLaudo } = require("../dominio/laudos.cjs");

function exemplo() {
  return {
    ...Object.fromEntries(CAMPOS_TEXTO.map(campo => [campo, ""])),
    titulo: " Vistoria técnica ",
    constatacoes: "Bomba não partiu após a seleção do modo automático.",
    informacoesPendentes: ["Diagnóstico não informado"],
  };
}

test("sugestão é editável e sempre exige revisão", () => {
  const resultado = validarSugestaoLaudo(exemplo());
  assert.equal(resultado.titulo, "Vistoria técnica");
  assert.equal(resultado.requerRevisaoHumana, true);
  assert.equal(resultado.diagnosticoInformado, "");
  assert.deepEqual(resultado.informacoesPendentes, ["Diagnóstico não informado"]);
});

test("não aceita campos de aprovação ou emissão enviados pela IA", () => {
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), aprovado: true }));
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), requerRevisaoHumana: false }));
});

test("rejeita campos ausentes, tipos incorretos e limites excedidos", () => {
  const dados = exemplo();
  delete dados.objetivo;
  assert.throws(() => validarSugestaoLaudo(dados));
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), objetivo: 123 }));
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), objetivo: "x".repeat(12001) }));
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), informacoesPendentes: [" "] }));
  assert.throws(() => validarSugestaoLaudo({ ...exemplo(), informacoesPendentes: Array(31).fill("pendente") }));
});
