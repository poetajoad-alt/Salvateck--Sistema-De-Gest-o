"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { criarValidacaoFiscal, ErroValidacaoFiscal } = require("../src/fiscal/validar-nota.cjs");

const contexto = { ambiente: "producao", prestadorDocumento: "55837619000147" };
const notaBoa = {
  id: "1",
  status: "pendente_validacao",
  prestador_documento: contexto.prestadorDocumento,
  tomador_documento: "08316161000109",
  tomador_nome: "Condomínio Exemplo",
  descricao_servico: "Manutenção elétrica",
  valor_bruto_centavos: "37000",
  valor_liquido_centavos: "37000",
  chave_acesso: "1".repeat(50),
  conflito: false,
  possui_xml: true,
};

function banco(nota) {
  const chamadas = [];
  const cliente = {
    async query(sql, parametros) {
      chamadas.push({ sql, parametros });
      if (sql.startsWith("SELECT n.id")) return { rows: nota ? [{ ...nota }] : [] };
      if (sql.startsWith("UPDATE fiscal.notas_fiscais")) return { rows: [{ id: "1", status: "valida" }] };
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return { chamadas, pool: { connect: async () => cliente } };
}

test("validação manual grava status, responsável e justificativa somente após conferência", async () => {
  const { pool, chamadas } = banco(notaBoa);
  const service = criarValidacaoFiscal(pool, contexto);
  const result = await service.validar("1", { motivo: "XML, tomador, ambiente e valores conferidos." }, "admin-1");
  assert.equal(result.status, "valida");
  assert.equal(chamadas[0].sql, "BEGIN");
  assert.match(chamadas[2].sql, /validada_por_uid=\$2/);
  assert.equal(chamadas[2].parametros[1], "admin-1");
  assert.equal(chamadas[2].parametros[2], "XML, tomador, ambiente e valores conferidos.");
  assert.equal(chamadas.at(-1).sql, "COMMIT");
});

test("nota com valor líquido zero ainda pode ser validada quando o bruto é positivo", async () => {
  const { pool } = banco({ ...notaBoa, valor_liquido_centavos: "0" });
  const service = criarValidacaoFiscal(pool, contexto);
  const result = await service.validar("1", { motivo: "Retenções conferidas no documento fiscal." }, "admin-1");
  assert.equal(result.status, "valida");
});

test("nota com conflito, XML ausente ou dados fiscais incompletos não é validada", async () => {
  for (const nota of [
    { ...notaBoa, conflito: true },
    { ...notaBoa, possui_xml: false },
    { ...notaBoa, tomador_documento: null },
    { ...notaBoa, status: "valida" },
  ]) {
    const { pool, chamadas } = banco(nota);
    const service = criarValidacaoFiscal(pool, contexto);
    await assert.rejects(
      service.validar("1", { motivo: "Revisão humana suficiente." }, "admin-1"),
      error => error instanceof ErroValidacaoFiscal && error.statusCode === 409,
    );
    assert.equal(chamadas.at(-1).sql, "ROLLBACK");
  }
});

test("validação exige identificador, justificativa e UID válidos", async () => {
  const { pool } = banco(notaBoa);
  const service = criarValidacaoFiscal(pool, contexto);
  await assert.rejects(service.validar("01", { motivo: "Conferido." }, "admin-1"), { statusCode: 400 });
  await assert.rejects(service.validar("1", { motivo: "curto" }, "admin-1"), { statusCode: 400 });
  await assert.rejects(service.validar("1", { motivo: "Conferido." }, ""), { statusCode: 400 });
});
