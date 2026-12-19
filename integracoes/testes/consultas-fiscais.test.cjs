"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { criarApi } = require("../src/api.cjs");
const { criarAutorizador } = require("../src/auth/firebase.cjs");
const { criarConsultasFiscais, configurarConsultasFiscais } = require("../src/fiscal/consultas.cjs");
const { sha256 } = require("../src/fiscal/storage-privado.cjs");

const contexto = { ambiente:"sandbox", prestadorDocumento:"00000000000000" };
const cabecalho = { Authorization:"Bearer abc.def.ghi" };
const admin = criarAutorizador({
  verificarToken: async () => ({uid:"admin-teste"}),
  buscarPerfil: async () => ({role:"admin", ativo:true}),
});
const naoAdmin = criarAutorizador({
  verificarToken: async () => ({uid:"cliente-teste"}),
  buscarPerfil: async () => ({role:"cliente", ativo:true}),
});
async function comApi(consultas, auth, executar) {
  const server = criarApi({ verificarBanco: async () => true, autorizarAdministrador: auth, consultasFiscais: consultas });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await executar("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
test("HTTP: bloqueia todas as consultas e downloads antes do banco sem administrador ativo", async () => {
  let chamadas = 0;
  const consulta = () => { chamadas++; throw new Error("não chamar"); };
  const consultas = { listar: consulta, detalhar: consulta, baixar: consulta };
  const rotas = ["/fiscal/notas", "/fiscal/notas/1", "/fiscal/notas/1/documentos/xml", "/fiscal/notas/1/documentos/pdf"];
  for (const [auth, headers, codigo] of [
    [null, cabecalho, 503], [admin, {}, 401], [naoAdmin, cabecalho, 403],
    [async () => { throw new Error("segredo"); }, cabecalho, 503],
  ]) await comApi(consultas, auth, async base => {
    for (const rota of rotas) {
      const res = await fetch(base + rota, {headers});
      assert.equal(res.status, codigo);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal((await res.text()).includes("segredo"), false);
    }
  });
  assert.equal(chamadas, 0);
});
test("Filtros e IDs: validação estrita e consulta parametrizada no escopo fixo", async () => {
  let chamadas = [];
  const pool = { query: async (sql, p) => { chamadas.push([sql,p]); return {rows:[{id:"1"},{id:"2"}]}; }};
  const fiscal = criarConsultasFiscais({ pool, contexto, obterStorage: async () => { throw new Error("não chamar"); } });
  assert.equal(configurarConsultasFiscais(pool, {}), null);
  assert.equal(configurarConsultasFiscais(pool, {FIREBASE_AUTH_ENABLED:"true", FISCAL_AMBIENTE:"producao"}), null);
  for (const q of ["ambiente=producao","prestadorDocumento=11111111111111","status=errado","status=valida&status=cancelada",
    "de=2026-02-30","de=2026-12-02&ate=2026-12-01","limite=101","pagina=0","pagina=1001",
    "numero=1%27","tomadorDocumento=abc","clienteId=a%2Fb","condominioId="])
    await assert.rejects(fiscal.listar(q), {statusCode:400});
  for (const id of ["0","-1","001","9223372036854775808","1 OR 1=1"]) await assert.rejects(fiscal.detalhar(id), {statusCode:400});
  assert.equal(chamadas.length, 0);
  const resultado = await fiscal.listar("status=valida&clienteId=cliente_1&condominioId=condo-1&tomadorDocumento=11111111111111&numero=12&de=2026-12-01&ate=2026-12-31&limite=1&pagina=2");
  assert.deepEqual(resultado, {itens:[{id:"1"}],pagina:2,limite:1,temMais:true});
  const [sql, p] = chamadas[0];
  assert.match(sql, /n\.ambiente=\$1 AND n\.prestador_documento=\$2/);
  assert.match(sql, /America\/Sao_Paulo/);
  assert.match(sql, /ORDER BY n\.emitida_em DESC, n\.id DESC LIMIT \$10 OFFSET \$11/);
  assert.deepEqual(p, ["sandbox","00000000000000","valida","cliente_1","condo-1","11111111111111","12","2026-12-01","2026-12-31",2,1]);
});
test("HTTP: listagem, detalhe, download autenticado, sem caminhos expostos", async () => {
  const bytes = Buffer.from("documento ficticio");
  const consultas = {
    listar: async q => ({itens:[{id:"1",numero:"12"}],q}),
    detalhar: async id => id==="1" ? {id,numero:"12",documentos:[{formato:"xml",tamanhoBytes:bytes.length}]} : null,
    baixar: async (id, formato) => id==="1" && formato==="xml" ? bytes : null,
  };
  await comApi(consultas, admin, async base => {
    let res = await fetch(base + "/fiscal/notas?limite=1", {headers:cabecalho});
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(), {itens:[{id:"1",numero:"12"}],q:"limite=1"});
    res = await fetch(base + "/fiscal/notas/1", {headers:cabecalho});
    assert.deepEqual(await res.json(), {id:"1",numero:"12",documentos:[{formato:"xml",tamanhoBytes:bytes.length}]});
    res = await fetch(base + "/fiscal/notas/1/documentos/xml", {headers:cabecalho});
    assert.equal(res.status,200);
    assert.equal(res.headers.get("content-type"),"application/xml");
    assert.equal(res.headers.get("content-disposition"),'attachment; filename="nfse-1.xml"');
    assert.equal(res.headers.get("cache-control"),"private, no-store");
    assert.equal(res.headers.get("location"),null);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
    for (const rota of ["/fiscal/notas/2","/fiscal/notas/1/documentos/pdf"])
      assert.equal((await fetch(base+rota,{headers:cabecalho})).status,404);
    assert.equal((await fetch(base+"/fiscal/notas/1?bucket=outro",{headers:cabecalho})).status,400);
    assert.equal((await fetch(base+"/fiscal/notas",{method:"POST",headers:cabecalho})).status,404);
  });
  await comApi(null, admin, async base => {
    assert.equal((await fetch(base+"/fiscal/notas",{headers:cabecalho})).status,503);
  });
});
test("HTTP: falhas de integridade indisponibilizam o arquivo sem expor erro do provedor", async () => {
  const bytes = Buffer.from("ficticio");
  const hash = sha256(bytes), chave = "9".repeat(50);
  const objeto = "fiscal/v1/sandbox/" + sha256(chave) + "/xml-" + hash + ".xml";
  const registro = {chave_acesso:chave,xml_sha256:hash,bucket:"salvateck-fiscal-teste",objeto_privado:objeto,sha256:hash,geracao:"12345",tamanho_bytes:String(bytes.length)};
  let chamadasStorage = 0;
  const fiscal = criarConsultasFiscais({
    contexto,
    pool:{query:async (sql,p) => {
      assert.match(sql,/n\.ambiente=\$1 AND n\.prestador_documento=\$2 AND n\.id=\$3 AND d\.formato=\$4/);
      assert.deepEqual(p,["sandbox","00000000000000","1","xml"]);
      return {rows:[registro]};
    }},
    obterStorage:async () => ({ler:async () => { chamadasStorage++; throw new Error("segredo interno"); }}),
  });
  await comApi(fiscal, admin, async base => {
    const baixar = () => fetch(base+"/fiscal/notas/1/documentos/xml",{headers:cabecalho});
    let res = await baixar();
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(),{status:"fiscal_unavailable"});
    registro.objeto_privado = "outra/pasta";
    res = await baixar();
    assert.equal(res.status,503);
    assert.equal(chamadasStorage,1);
    for (const rota of ["/fiscal/notas?status=xxx","/fiscal/notas/9223372036854775808","/fiscal/notas/1/documentos/html"])
      assert.equal((await fetch(base+rota,{headers:cabecalho})).status,400);
  });
});
