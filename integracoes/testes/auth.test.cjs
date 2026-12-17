"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { criarAutorizador, configurarFirebase } = require("../src/auth/firebase.cjs");
const { criarApi } = require("../src/api.cjs");
const header = "Bearer abc.def.ghi"; // Token fictício; verificador injetado.
const autorizar = (perfil, token = { uid: "teste" }) => criarAutorizador({
  verificarToken: async () => token,
  buscarPerfil: async () => perfil,
});
test("desativado por padrão e configuração inválida falha fechada", () => {
  assert.equal(configurarFirebase({}), null);
  assert.equal(configurarFirebase({ FIREBASE_AUTH_ENABLED: "false" }), null);
  assert.throws(() => configurarFirebase({ FIREBASE_AUTH_ENABLED: "yes" }));
  assert.throws(() => configurarFirebase({ FIREBASE_AUTH_ENABLED: "true", FIREBASE_PROJECT_ID: "outro" }));
  assert.throws(() => configurarFirebase({ FIREBASE_AUTH_ENABLED: "true", FIREBASE_PROJECT_ID: "salvateck-app", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099" }));
});
test("somente administrador ativo cadastrado no Firestore", async () => {
  assert.deepEqual(await autorizar({ role: "admin", ativo: true })(header), { uid: "teste", role: "admin" });
  for (const perfil of [null, { role: "cliente", ativo: true }, { role: "funcionario", ativo: true },
    { role: "admin", ativo: false }, { role: "admin" }, { role: "admin", ativo: "true" }]) {
    await assert.rejects(autorizar(perfil, { uid: "teste", role: "admin" })(header), { statusCode: 403 });
  }
});
test("rejeita tokens ausentes ou malformados e uid inválido", async () => {
  for (const valor of [undefined, "abc", "Bearer abc", "Basic abc.def.ghi", "Bearer abc.def.ghi extra"]) {
    await assert.rejects(autorizar({role:"admin",ativo:true})(valor), { statusCode: 401 });
  }
  for (const uid of ["", "a/b", "..", "a\u0000b"]) {
    await assert.rejects(autorizar({role:"admin",ativo:true}, {uid})(header), { statusCode: 401 });
  }
});
test("revogação/expiração e indisponibilidade são negadas", async () => {
  for (const code of ["auth/id-token-revoked","auth/id-token-expired","auth/user-disabled","auth/invalid-id-token","auth/internal-error"]) {
    const auth = criarAutorizador({
      verificarToken: async () => { throw Object.assign(new Error("segredo"), { code }); },
      buscarPerfil: async () => { throw new Error("não deve consultar perfil"); },
    });
    await assert.rejects(auth(header), { statusCode: code === "auth/internal-error" ? 503 : 401 });
  }
  const auth = criarAutorizador({
    verificarToken: async () => ({uid:"teste"}),
    buscarPerfil: async () => { throw new Error("segredo"); },
  });
  await assert.rejects(auth(header), { statusCode: 503 });
});
async function comApi(auth, fn) {
  const server = criarApi({ verificarBanco: async () => true, autorizarAdministrador: auth });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await fn("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
test("rota HTTP protegida sem expor dados internos", async () => {
  await comApi(null, async base => {
    assert.equal((await fetch(base + "/auth/me")).status, 503);
    assert.equal((await fetch(base + "/ready")).status, 200);
  });
  await comApi(autorizar({role:"admin",ativo:true}), async base => {
    assert.equal((await fetch(base + "/auth/me")).status, 401);
    const res = await fetch(base + "/auth/me", {headers:{Authorization:header}});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {status:"ok",uid:"teste",role:"admin"});
  });
  await comApi(autorizar({role:"cliente",ativo:true}), async base => {
    assert.equal((await fetch(base + "/auth/me",{headers:{Authorization:header}})).status,403);
  });
  await comApi(async () => { throw new Error("segredo interno"); }, async base => {
    const res = await fetch(base + "/auth/me",{headers:{Authorization:header}});
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(), {status:"auth_unavailable"});
  });
});
