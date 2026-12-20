"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { criarSincronizadorOs, mapearOrdem, valorEmCentavos } = require("../src/fiscal/sincronizar-os.cjs");

const contexto = { ambiente: "producao", prestadorDocumento: "55837619000147" };
const ordem = {
  versaoFluxo: 2,
  status: "concluida",
  codigo: "OS-492",
  valorSalvateck: 370,
  condominio: { cnpj: "08.316.161/0001-09" },
};

test("snapshot fiscal aceita somente OS concluída do novo ciclo com valor e tomador válidos", () => {
  const mapeada = mapearOrdem("ordem-492", ordem, contexto);
  assert.equal(mapeada.elegivel, true);
  assert.equal(mapeada.valorCentavos, "37000");
  assert.equal(mapeada.tomadorDocumento, "08316161000109");
  assert.match(mapeada.revisaoOrigem, /^[0-9a-f]{64}$/);
  assert.equal(mapearOrdem("legada", { ...ordem, versaoFluxo: 1 }, contexto).elegivel, false);
  assert.equal(mapearOrdem("aberta", { ...ordem, status: "agendada" }, contexto).elegivel, false);
  assert.equal(mapearOrdem("sem-cnpj", { ...ordem, condominio: {} }, contexto).motivo, "dados_fiscais_incompletos");
  assert.equal(valorEmCentavos(370), "37000");
  assert.equal(valorEmCentavos(1.005), null);
  assert.equal(valorEmCentavos(-1), null);
});

test("sincronizador relê o Firestore, grava snapshots e desativa fonte inelegível", async () => {
  const chamadas = [];
  const dados = { "ordem-492": ordem, "ordem-antiga": { ...ordem, versaoFluxo: 1 } };
  const pool = {
    async query(sql, params) {
      chamadas.push({ sql, params });
      return sql.startsWith("INSERT") ? { rows: [{ os_firebase_id: params[1] }] } : { rows: [], rowCount: 1 };
    },
  };
  const service = criarSincronizadorOs({
    pool,
    contexto,
    carregarOrdem: async id => dados[id] || null,
  });
  const result = await service.sincronizar(["ordem-492", "ordem-antiga"]);
  assert.equal(result.sincronizadas, 1);
  assert.equal(result.ignoradas, 1);
  assert.equal(chamadas.filter(item => item.sql.startsWith("INSERT")).length, 1);
  assert.equal(chamadas.filter(item => item.sql.startsWith("UPDATE")).length, 1);
  assert.match(await service.revisaoAtual("ordem-492"), /^[0-9a-f]{64}$/);
  assert.equal(await service.revisaoAtual("ordem-antiga"), null);
});

test("sincronizador rejeita IDs repetidos, inválidos ou em lotes acima do limite", async () => {
  const service = criarSincronizadorOs({
    pool: { query: async () => ({ rows: [] }) },
    contexto,
    carregarOrdem: async () => ordem,
  });
  await assert.rejects(service.sincronizar([]), { statusCode: 400 });
  await assert.rejects(service.sincronizar(["x", "x"]), { statusCode: 400 });
  await assert.rejects(service.sincronizar(["a/b"]), { statusCode: 400 });
  await assert.rejects(service.sincronizar(Array(101).fill("x")), { statusCode: 400 });
});
