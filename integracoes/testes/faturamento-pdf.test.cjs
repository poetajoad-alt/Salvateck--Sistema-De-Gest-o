"use strict";
const test=require("node:test");const assert=require("node:assert/strict");const {gerarDemonstrativoTeste}=require("../src/fiscal/faturamento-pdf.cjs");
const d={numero:"1",emissao:"2026-12-19",competencia:"12/2026",prestador:"Exemplo",tomador:"Exemplo",descricao:"Serviço",brutoCentavos:100,totalCentavos:100,metodo:"pix",parcelas:[{valorCentavos:100,vencimento:"2027-01-10"}]};
test("gera PDF de teste",async()=>{const b=await gerarDemonstrativoTeste(d);assert.equal(b.subarray(0,5).toString(),"%PDF-");});
test("rejeita divergência de valores",async()=>{await assert.rejects(gerarDemonstrativoTeste({...d,totalCentavos:99}));});
test("rejeita PIX parcelado",async()=>{await assert.rejects(gerarDemonstrativoTeste({...d,parcelas:[{valorCentavos:50,vencimento:"2027-01-10"},{valorCentavos:50,vencimento:"2027-02-10"}]}));});


test("rodapé não cria página extra nos quatro modelos",async()=>{
  for(const [metodo,n] of [["pix",1],["boleto",1],["boleto",3],["boleto",6]]){
    const parcelas=Array.from({length:n},(_,i)=>({valorCentavos:100,vencimento:"2027-0"+(i+1)+"-10"}));
    const b=await gerarDemonstrativoTeste({...d,metodo,parcelas,totalCentavos:n*100,brutoCentavos:n*100});
    assert.equal((b.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length,1,metodo+"-"+n);
  }
});
