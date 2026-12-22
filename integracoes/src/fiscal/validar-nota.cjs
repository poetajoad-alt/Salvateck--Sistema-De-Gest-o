"use strict";

class ErroValidacaoFiscal extends Error {
  constructor(statusCode, status) {
    super(status);
    this.statusCode = statusCode;
    this.status = status;
  }
}

function criarValidacaoFiscal(pool, contexto) {
  if (!pool || typeof pool.connect !== "function" ||
      !contexto || !["sandbox", "producao"].includes(contexto.ambiente) ||
      !/^\d{14}$/.test(contexto.prestadorDocumento || "")) {
    throw new TypeError("Configuração de validação fiscal inválida");
  }

  async function validar(id, dados, uid) {
    if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n ||
        !dados || typeof dados !== "object" || Array.isArray(dados) ||
        Object.keys(dados).some(key => key !== "motivo") ||
        typeof dados.motivo !== "string" || dados.motivo.trim().length < 8 ||
        dados.motivo.trim().length > 500 ||
        typeof uid !== "string" || !uid.trim() || uid.length > 128) {
      throw new ErroValidacaoFiscal(400, "invalid_request");
    }

    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const { rows: [nota] } = await c.query(
        "SELECT n.id, n.status, n.prestador_documento, n.tomador_documento, n.tomador_nome, n.descricao_servico, n.valor_bruto_centavos, n.valor_liquido_centavos, n.chave_acesso, EXISTS (SELECT 1 FROM fiscal.conflitos_importacao x WHERE x.nota_fiscal_id=n.id) AS conflito, EXISTS (SELECT 1 FROM fiscal.documentos_fiscais d WHERE d.nota_fiscal_id=n.id AND d.formato='xml') AS possui_xml FROM fiscal.notas_fiscais n WHERE n.id=$1 AND n.ambiente=$2 AND n.prestador_documento=$3 FOR UPDATE OF n",
        [id, contexto.ambiente, contexto.prestadorDocumento],
      );
      if (!nota) throw new ErroValidacaoFiscal(404, "not_found");
      if (nota.status !== "pendente_validacao" || nota.conflito ||
          nota.possui_xml !== true ||
          !/^(?:\d{11}|\d{14})$/.test(String(nota.tomador_documento || "")) ||
          !String(nota.tomador_nome || "").trim() ||
          !String(nota.descricao_servico || "").trim() ||
          !/^\d{50}$/.test(String(nota.chave_acesso || "")) ||
          BigInt(nota.valor_bruto_centavos) <= 0n ||
          nota.valor_liquido_centavos === null ||
          BigInt(nota.valor_liquido_centavos) < 0n) {
        throw new ErroValidacaoFiscal(409, "nota_inelegivel_para_validacao");
      }
      const { rows: [atualizada] } = await c.query(
        "UPDATE fiscal.notas_fiscais SET status='valida', validada_por_uid=$2, validada_em=now(), motivo_validacao=$3, atualizada_em=now() WHERE id=$1 AND ambiente=$4 AND status='pendente_validacao' RETURNING id::text AS id, status, validada_em",
        [id, uid, dados.motivo.trim(), contexto.ambiente],
      );
      if (!atualizada) throw new ErroValidacaoFiscal(409, "nota_inelegivel_para_validacao");
      await c.query("COMMIT");
      return atualizada;
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
  }

  return { validar };
}

module.exports = { criarValidacaoFiscal, ErroValidacaoFiscal };
