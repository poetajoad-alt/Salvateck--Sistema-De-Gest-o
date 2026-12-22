"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { criarConciliacaoFiscal } = require("../src/fiscal/conciliacao.cjs");

const contexto = { ambiente: "producao", prestadorDocumento: "55837619000147" };
const revisao = "a".repeat(64);
const allocation = {
  id: "9",
  nota_fiscal_id: "1",
  os_firebase_id: "os-1",
  valor_centavos: "37000",
  status: "sugerida",
};
const note = {
  id: "1",
  status: "valida",
  prestador_documento: contexto.prestadorDocumento,
  tomador_documento: "08316161000109",
  valor_bruto_centavos: "37000",
};
const order = {
  os_firebase_id: "os-1",
  prestador_documento: contexto.prestadorDocumento,
  tomador_documento: note.tomador_documento,
  valor_centavos: "37000",
  revisao_origem: revisao,
  elegivel: true,
};

function poolStub() {
  const chamadas = [];
  const client = {
    async query(sql, params) {
      chamadas.push(sql);
      if (sql.startsWith("SELECT x.*")) return { rows: [allocation] };
      if (sql.startsWith("SELECT * FROM fiscal.notas_fiscais")) return { rows: [note] };
      if (sql.startsWith("SELECT * FROM fiscal.os_faturaveis")) return { rows: [order] };
      if (sql.startsWith("SELECT * FROM fiscal.nota_os_alocacoes")) return { rows: [allocation] };
      if (sql.startsWith("SELECT 1 FROM fiscal.conflitos_importacao")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("SELECT COALESCE")) return { rows: [{ nota: "0", os: "0" }] };
      if (sql.startsWith("UPDATE fiscal.nota_os_alocacoes")) return { rows: [{ id: "9", status: "confirmada", valor_centavos: "37000" }] };
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    chamadas,
    pool: {
      query: async sql => {
        chamadas.push(sql);
        return { rows: [{ os_id: "os-1" }] };
      },
      connect: async () => client,
    },
  };
}

test("confirma alocação sugerida após reler a revisão atual da OS", async () => {
  const { pool, chamadas } = poolStub();
  const service = criarConciliacaoFiscal(pool, contexto, async id => {
    assert.equal(id, "os-1");
    return revisao;
  });
  const result = await service.confirmar("9", { motivo: "Nota, tomador e valor conferidos." }, "admin-1");
  assert.deepEqual(result, { id: "9", status: "confirmada", valor_centavos: "37000" });
  assert.ok(chamadas.includes("COMMIT"));
  assert.ok(chamadas.some(sql => sql.includes("motivo_confirmacao=$3")));
});

test("não confirma quando a revisão atual da OS diverge do snapshot", async () => {
  const { pool, chamadas } = poolStub();
  const service = criarConciliacaoFiscal(pool, contexto, async () => "b".repeat(64));
  await assert.rejects(
    service.confirmar("9", { motivo: "Nota e tomador conferidos." }, "admin-1"),
    { statusCode: 409, status: "identidade_ou_revisao_divergente" },
  );
  assert.equal(chamadas.includes("BEGIN"), true);
  assert.equal(chamadas.includes("ROLLBACK"), true);
});

test("não confirma quando o Firestore não consegue fornecer a fonte atual", async () => {
  const { pool } = poolStub();
  const service = criarConciliacaoFiscal(pool, contexto, async () => { throw new Error("privado"); });
  await assert.rejects(
    service.confirmar("9", { motivo: "Nota e tomador conferidos." }, "admin-1"),
    { statusCode: 503, status: "origem_indisponivel" },
  );
});
