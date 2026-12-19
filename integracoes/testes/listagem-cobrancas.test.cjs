"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {criarRascunhos}=require("../src/cobrancas/rascunhos.cjs");
test("Listagem de cobranças: valida filtros, escopo e paginação",async()=>{
 const calls=[];const svc=criarRascunhos({query:async(sql,args)=>{calls.push({sql,args});return {rows:Array.from({length:26},(_,i)=>({id:String(i+1)}))};}},{ambiente:"sandbox",prestadorDocumento:"12345678000199"});
 for(const q of ["status=erro","pagina=0","pagina=1&pagina=2","de=2026-02-30","de=2026-12-20&ate=2026-12-19","metodo=erro","outro=1"]) await assert.rejects(svc.listar(q),e=>e.statusCode===400);
 assert.equal(calls.length,0);
 const r=await svc.listar("busca=Teste&status=rascunho&metodo=pix&de=2026-12-01&ate=2026-12-31&pagina=2");
 assert.deepEqual(calls[0].args,["sandbox","12345678000199","Teste","rascunho","pix","2026-12-01","2026-12-31",25]);
 assert.match(calls[0].sql,/n\.prestador_documento=\$2/);
 assert.equal(r.itens.length,25);assert.equal(r.temMais,true);assert.equal(r.indicadoresFinanceirosDisponiveis,false);
});
