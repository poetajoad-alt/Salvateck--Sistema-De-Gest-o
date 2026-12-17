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
