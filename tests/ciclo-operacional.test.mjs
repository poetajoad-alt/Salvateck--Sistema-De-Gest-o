import test from "node:test";
import assert from "node:assert/strict";
import { classificarFluxo, pertenceAoNovoCiclo, pertenceAoHistorico, exigirNovoCiclo, identificarNovoRegistro } from "../js/ciclo-operacional.mjs";

test("documentos antigos sem versão ou com versão 1 são históricos", () => {
  for (const d of [{}, {versaoFluxo:1}, {status:"agendada"}]) {
    assert.equal(classificarFluxo(d), "historico");
    assert.equal(pertenceAoHistorico(d), true);
    assert.throws(() => exigirNovoCiclo(d), /FLUXO_OPERACIONAL_NAO_PERMITIDO/);
  }
});
test("somente versão numérica 2 é operacional", () => {
  assert.equal(pertenceAoNovoCiclo({versaoFluxo:2}), true);
  exigirNovoCiclo({versaoFluxo:2});
  for (const d of [null, [], "2", {versaoFluxo:"2"}, {versaoFluxo:null}, {versaoFluxo:3}, {versaoFluxo:undefined}]) {
    assert.equal(classificarFluxo(d), "invalido");
    assert.throws(() => exigirNovoCiclo(d));
  }
});
test("criação identifica novos registros sem alterar entrada ou reclassificar legado", () => {
  const d = Object.freeze({id:"nova"});
  assert.deepEqual(identificarNovoRegistro(d), {id:"nova",versaoFluxo:2});
  assert.deepEqual(d,{id:"nova"});
  for (const v of [1,2,3,null,undefined]) assert.throws(() => identificarNovoRegistro({versaoFluxo:v}));
  assert.throws(() => identificarNovoRegistro(null));
});
