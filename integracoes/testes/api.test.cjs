"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { criarApi } = require("../src/api.cjs");

async function comApi(verificarBanco, executar) {
  const server = criarApi({ verificarBanco });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await executar("http://127.0.0.1:" + server.address().port); }
  finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

test("health funciona mesmo sem o banco; ready retorna 503 sem vazar erro", async () => {
  await comApi(async () => { throw new Error("segredo fictício"); }, async base => {
    assert.equal((await fetch(base + "/health")).status, 200);
    const ready = await fetch(base + "/ready");
    assert.equal(ready.status, 503);
    assert.deepEqual(await ready.json(), { status: "unavailable" });
  });
});
test("ready exige confirmação explícita e rotas de negócio não estão expostas", async () => {
  await comApi(async () => true, async base => {
    const ready = await fetch(base + "/ready");
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: "ready" });
    assert.equal((await fetch(base + "/cobrancas", { method: "POST" })).status, 404);
    assert.equal((await fetch(base + "/health", { method: "POST" })).status, 404);
  });
  await comApi(async () => false, async base => {
    assert.equal((await fetch(base + "/ready")).status, 503);
  });
});

test("rascunhos: validação de método e soma",()=>{
  const {validarRascunho}=require("../src/cobrancas/rascunhos.cjs");
  const d={notaId:"1",metodo:"pix",totalCentavos:100,parcelas:[{valorCentavos:100,vencimento:"2027-01-10"}]};
  assert.equal(validarRascunho(d).parcelas[0].numero,1);
  assert.throws(()=>validarRascunho({...d,totalCentavos:99}),{statusCode:400});
  assert.throws(()=>validarRascunho({...d,metodo:"boleto_parcelado"}),{statusCode:400});
  assert.throws(()=>validarRascunho({...d,status:"aprovada"}),{statusCode:400});
});
test("rota de rascunhos exige admin e não permite aprovação",async()=>{
  let chamadas=0;
  const server=criarApi({verificarBanco:async()=>true,
    autorizarAdministrador:async token=>{
      if(!token) throw Object.assign(new Error(),{statusCode:401});
      return {uid:"teste",role:token==="Bearer admin"?"admin":"cliente"};
    },
    rascunhos:{criar:async(d,uid)=>{chamadas++;assert.equal(uid,"teste");return {status:"rascunho"};}}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const base="http://127.0.0.1:"+server.address().port;
    const post=(token,body="{}",tipo="application/json")=>fetch(base+"/cobrancas/rascunhos",{method:"POST",headers:{"Content-Type":tipo,...(token?{Authorization:token}:{})},body});
    assert.equal((await post(null)).status,401);
    assert.equal((await post("Bearer cliente")).status,403);
    assert.equal((await post("Bearer admin","{")).status,400);
    assert.equal((await post("Bearer admin","{}","text/plain")).status,415);
    assert.equal((await post("Bearer admin")).status,201);
    assert.equal(chamadas,1);
    assert.equal((await fetch(base+"/cobrancas/1/aprovar",{method:"POST"})).status,404);
  } finally {await new Promise(resolve=>server.close(resolve));}
});

test("consulta de cobranças por nota exige administrador",async()=>{
  const server=criarApi({verificarBanco:async()=>true,
    autorizarAdministrador:async token=>{
      if(!token) throw Object.assign(new Error(),{statusCode:401});
      return {uid:"teste",role:token==="Bearer admin"?"admin":"cliente"};
    },
    rascunhos:{consultar:async id=>{assert.equal(id,"1");return {itens:[]};}}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const url="http://127.0.0.1:"+server.address().port+"/cobrancas/notas/1";
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers:{Authorization:"Bearer cliente"}})).status,403);
    const r=await fetch(url,{headers:{Authorization:"Bearer admin"}});
    assert.equal(r.status,200);assert.deepEqual(await r.json(),{itens:[]});
  } finally {await new Promise(resolve=>server.close(resolve));}
});

test("edição e cancelamento exigem admin e encaminham versão e responsável",async()=>{
  const server=criarApi({verificarBanco:async()=>true,
    autorizarAdministrador:async token=>{
      if(!token) throw Object.assign(new Error(),{statusCode:401});
      return {uid:"editor",role:token==="Bearer admin"?"admin":"cliente"};
    },
    rascunhos:{
      editar:async(id,d,uid)=>{assert.equal(id,"1");assert.equal(d.versao,1);assert.equal(uid,"editor");return {versao:2};},
      cancelar:async(id,d,uid)=>{assert.equal(id,"1");assert.equal(d.versao,2);assert.equal(uid,"editor");return {versao:3};}
    }});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const url="http://127.0.0.1:"+server.address().port+"/cobrancas/rascunhos/1";
    for(const [path,method,versao] of [[url,"PATCH",1],[url+"/cancelar","POST",2]]){
      const req=token=>fetch(path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify({versao})});
      assert.equal((await req()).status,401);
      assert.equal((await req("cliente")).status,403);
      const r=await req("admin");assert.equal(r.status,200);assert.deepEqual(await r.json(),{versao:versao+1});
    }
  } finally {await new Promise(resolve=>server.close(resolve));}
});

test("validação e conciliação fiscal exigem admin e usam UID autenticado",async()=>{
  const chamadas=[];
  const server=criarApi({verificarBanco:async()=>true,
    autorizarAdministrador:async token=>{
      if(!token) throw Object.assign(new Error(),{statusCode:401});
      return {uid:"admin-validado",role:token==="Bearer admin"?"admin":"cliente"};
    },
    consultasFiscais:{conciliacao:async()=>({})},
    validacaoFiscal:{validar:async(id,d,uid)=>{chamadas.push(["validar",id,d,uid]);return {id,status:"valida"};}},
    sincronizadorOs:{sincronizar:async ids=>{chamadas.push(["sincronizar",ids]);return {sincronizadas:ids.length};}},
    conciliacaoFiscal:{
      sugerir:async(id,d,uid)=>{chamadas.push(["sugerir",id,d,uid]);return {id:"9",status:"sugerida"};},
      confirmar:async(id,d,uid)=>{chamadas.push(["confirmar",id,d,uid]);return {id,status:"confirmada"};},
      rejeitar:async(id,d,uid)=>{chamadas.push(["rejeitar",id,d,uid]);return {id,status:"rejeitada"};}
    }});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const base="http://127.0.0.1:"+server.address().port;
    const post=(path,token,body)=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:token}:{})},body:JSON.stringify(body)});
    assert.equal((await post("/fiscal/notas/1/validar",null,{motivo:"Conferido manualmente."})).status,401);
    assert.equal((await post("/fiscal/notas/1/validar","Bearer cliente",{motivo:"Conferido manualmente."})).status,403);
    const validacao=await post("/fiscal/notas/1/validar","Bearer admin",{motivo:"Conferido manualmente."});
    assert.equal(validacao.status,200);
    assert.deepEqual(await validacao.json(),{id:"1",status:"valida"});
    const sync=await post("/fiscal/ordens/sincronizar","Bearer admin",{ids:["os-1","os-2"]});
    assert.equal(sync.status,200);
    const sugestao=await post("/fiscal/notas/1/conciliacao/alocacoes","Bearer admin",{osId:"os-1",valorCentavos:"37000"});
    assert.equal(sugestao.status,201);
    assert.equal((await post("/fiscal/alocacoes/9/confirmar","Bearer admin",{motivo:"Dados da OS e nota conferidos."})).status,200);
    assert.equal((await post("/fiscal/alocacoes/9/rejeitar","Bearer admin",{motivo:"Vínculo incompatível após revisão."})).status,200);
    assert.equal(chamadas[0][3],"admin-validado");
    assert.deepEqual(chamadas[1],["sincronizar",["os-1","os-2"]]);
    assert.equal(chamadas[2][3],"admin-validado");
    assert.equal(chamadas[3][3],"admin-validado");
    assert.equal(chamadas[4][3],"admin-validado");
  } finally {await new Promise(resolve=>server.close(resolve));}
});
