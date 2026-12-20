import test from "node:test";
import assert from "node:assert/strict";
import { classificarParaFaturamento as c } from "../js/os-a-faturar.mjs";
test("triagem conservadora de OSs",()=>{const o={versaoFluxo:2,status:"concluida",valorSalvateck:100};assert.equal(c(o),"candidata");assert.equal(c({...o,versaoFluxo:1}),"inelegivel");assert.equal(c({...o,status:"agendada"}),"inelegivel");assert.equal(c({...o,valorSalvateck:0}),"sem_valor");assert.equal(c(o,[{status:"paid"}]),"revisao");assert.equal(c({...o,faturamentoStatus:"faturada"}),"revisao");});
