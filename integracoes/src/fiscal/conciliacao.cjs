"use strict";

class ErroConciliacao extends Error {
  constructor(statusCode, status) {
    super(status);
    this.statusCode = statusCode;
    this.status = status;
  }
}

async function confirmarAlocacao(pool, contexto, dados) {
  const { ambiente, prestadorDocumento } = contexto;
  const { id, uid, motivo, revisaoOrigem } = dados;
  if (!["sandbox", "producao"].includes(ambiente) ||
      !/^\d{14}$/.test(prestadorDocumento) ||
      typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) ||
      BigInt(id) > 9223372036854775807n ||
      typeof uid !== "string" || !uid.trim() || uid.length > 128 ||
      typeof motivo !== "string" || motivo.trim().length < 8 || motivo.trim().length > 500 ||
      typeof revisaoOrigem !== "string" || !/^[0-9a-f]{64}$/.test(revisaoOrigem)) {
    throw new ErroConciliacao(400, "invalid_request");
  }
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [a] } = await c.query(
      "SELECT x.* FROM fiscal.nota_os_alocacoes x JOIN fiscal.notas_fiscais n ON n.id=x.nota_fiscal_id AND n.ambiente=x.ambiente WHERE x.id=$1 AND x.ambiente=$2 AND n.prestador_documento=$3",
      [id, ambiente, prestadorDocumento],
    );
    if (!a) throw new ErroConciliacao(404, "alocacao_inexistente");
    const { rows: [n] } = await c.query(
      "SELECT * FROM fiscal.notas_fiscais WHERE id=$1 AND ambiente=$2 AND prestador_documento=$3 FOR UPDATE",
      [a.nota_fiscal_id, ambiente, prestadorDocumento],
    );
    const { rows: [o] } = await c.query(
      "SELECT * FROM fiscal.os_faturaveis WHERE ambiente=$1 AND os_firebase_id=$2 FOR UPDATE",
      [ambiente, a.os_firebase_id],
    );
    const { rows: [atual] } = await c.query(
      "SELECT * FROM fiscal.nota_os_alocacoes WHERE id=$1 AND ambiente=$2 FOR UPDATE",
      [id, ambiente],
    );
    if (!atual || atual.status !== "sugerida" ||
        String(atual.nota_fiscal_id) !== String(a.nota_fiscal_id) ||
        atual.os_firebase_id !== a.os_firebase_id) {
      throw new ErroConciliacao(409, "alocacao_divergente");
    }
    if (!n || !o || n.status !== "valida" || n.prestador_documento !== prestadorDocumento ||
        o.prestador_documento !== prestadorDocumento || n.tomador_documento !== o.tomador_documento ||
        o.elegivel !== true || o.revisao_origem !== revisaoOrigem) {
      throw new ErroConciliacao(409, "identidade_ou_revisao_divergente");
    }
    const conflito = await c.query(
      "SELECT 1 FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=$1 LIMIT 1",
      [n.id],
    );
    if (conflito.rowCount) throw new ErroConciliacao(409, "conflito_importacao");
    const { rows: [somas] } = await c.query(
      "SELECT COALESCE(sum(valor_centavos) FILTER (WHERE nota_fiscal_id=$2),0) AS nota, COALESCE(sum(valor_centavos) FILTER (WHERE os_firebase_id=$3),0) AS os FROM fiscal.nota_os_alocacoes WHERE ambiente=$1 AND status='confirmada' AND (nota_fiscal_id=$2 OR os_firebase_id=$3)",
      [ambiente, n.id, o.os_firebase_id],
    );
    const valor = BigInt(atual.valor_centavos);
    if (BigInt(somas.nota) + valor > BigInt(n.valor_bruto_centavos) ||
        BigInt(somas.os) + valor > BigInt(o.valor_centavos)) {
      throw new ErroConciliacao(409, "saldo_insuficiente");
    }
    const { rows: [confirmada] } = await c.query(
      "UPDATE fiscal.nota_os_alocacoes SET status='confirmada', confirmado_por_uid=$2, confirmado_em=now(), motivo_confirmacao=$3 WHERE id=$1 AND status='sugerida' RETURNING id::text AS id, status, valor_centavos::text AS valor_centavos",
      [id, uid, motivo.trim()],
    );
    if (!confirmada) throw new ErroConciliacao(409, "alocacao_divergente");
    await c.query("COMMIT");
    return confirmada;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}

function criarConciliacaoFiscal(pool, contexto, obterRevisaoAtual) {
  if (!pool || typeof pool.connect !== "function" ||
      !contexto || !["sandbox", "producao"].includes(contexto.ambiente) ||
      !/^\d{14}$/.test(contexto.prestadorDocumento || "") ||
      typeof obterRevisaoAtual !== "function") {
    throw new TypeError("Configuração de conciliação inválida");
  }

  async function sugerir(notaId, dados, uid) {
    if (typeof notaId !== "string" || !/^[1-9]\d{0,18}$/.test(notaId) ||
        BigInt(notaId) > 9223372036854775807n ||
        !dados || typeof dados !== "object" || Array.isArray(dados) ||
        Object.keys(dados).some(key => !["osId", "valorCentavos"].includes(key)) ||
        typeof dados.osId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(dados.osId) ||
        typeof dados.valorCentavos !== "string" || !/^[1-9]\d{0,18}$/.test(dados.valorCentavos) ||
        BigInt(dados.valorCentavos) > 9223372036854775807n ||
        typeof uid !== "string" || !uid.trim() || uid.length > 128) {
      throw new ErroConciliacao(400, "invalid_request");
    }
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const { rows: [nota] } = await c.query(
        "SELECT n.*, EXISTS (SELECT 1 FROM fiscal.conflitos_importacao x WHERE x.nota_fiscal_id=n.id) AS conflito FROM fiscal.notas_fiscais n WHERE n.id=$1 AND n.ambiente=$2 AND n.prestador_documento=$3 FOR UPDATE OF n",
        [notaId, contexto.ambiente, contexto.prestadorDocumento],
      );
      if (!nota) throw new ErroConciliacao(404, "nota_inexistente");
      const { rows: [os] } = await c.query(
        "SELECT * FROM fiscal.os_faturaveis WHERE ambiente=$1 AND os_firebase_id=$2 FOR UPDATE",
        [contexto.ambiente, dados.osId],
      );
      if (nota.status !== "valida" || nota.conflito ||
          !os || os.elegivel !== true ||
          os.prestador_documento !== contexto.prestadorDocumento ||
          os.tomador_documento !== nota.tomador_documento) {
        throw new ErroConciliacao(409, "nota_ou_os_inelegivel");
      }
      const { rows: [somas] } = await c.query(
        "SELECT COALESCE(sum(valor_centavos) FILTER (WHERE nota_fiscal_id=$2),0) AS nota, COALESCE(sum(valor_centavos) FILTER (WHERE os_firebase_id=$3),0) AS os, COALESCE(bool_or(nota_fiscal_id=$2 AND os_firebase_id=$3 AND status IN ('sugerida','confirmada')),false) AS duplicada FROM fiscal.nota_os_alocacoes WHERE ambiente=$1 AND status IN ('sugerida','confirmada') AND (nota_fiscal_id=$2 OR os_firebase_id=$3)",
        [contexto.ambiente, nota.id, os.os_firebase_id],
      );
      const valor = BigInt(dados.valorCentavos);
      if (somas.duplicada ||
          BigInt(somas.nota) + valor > BigInt(nota.valor_bruto_centavos) ||
          BigInt(somas.os) + valor > BigInt(os.valor_centavos)) {
        throw new ErroConciliacao(409, somas.duplicada ? "alocacao_existente" : "saldo_insuficiente");
      }
      const { rows: [alocacao] } = await c.query(
        "INSERT INTO fiscal.nota_os_alocacoes (ambiente, nota_fiscal_id, os_firebase_id, valor_centavos, status, origem, evidencia, criado_por_uid) VALUES ($1,$2,$3,$4,'sugerida','manual',$5::jsonb,$6) RETURNING id::text AS id, status, valor_centavos::text AS valor_centavos",
        [contexto.ambiente, nota.id, os.os_firebase_id, dados.valorCentavos,
          JSON.stringify({ metodo: "revisao_administrativa" }), uid],
      );
      await c.query("COMMIT");
      return alocacao;
    } catch (error) {
      await c.query("ROLLBACK");
      if (error.code === "23505" && error.constraint === "nota_os_ativa_idx") {
        throw new ErroConciliacao(409, "alocacao_existente");
      }
      throw error;
    } finally {
      c.release();
    }
  }

  async function confirmar(id, dados, uid) {
    if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n ||
        !dados || typeof dados !== "object" || Array.isArray(dados) ||
        Object.keys(dados).some(key => key !== "motivo") ||
        typeof uid !== "string" || !uid.trim() || uid.length > 128 ||
        typeof dados.motivo !== "string" || dados.motivo.trim().length < 8 ||
        dados.motivo.trim().length > 500) {
      throw new ErroConciliacao(400, "invalid_request");
    }
    const { rows: [alocacao] } = await pool.query(
      "SELECT a.os_firebase_id AS os_id FROM fiscal.nota_os_alocacoes a JOIN fiscal.notas_fiscais n ON n.id=a.nota_fiscal_id AND n.ambiente=a.ambiente WHERE a.id=$1 AND a.ambiente=$2 AND n.prestador_documento=$3",
      [id, contexto.ambiente, contexto.prestadorDocumento],
    );
    if (!alocacao) throw new ErroConciliacao(404, "alocacao_inexistente");
    let revisaoOrigem;
    try { revisaoOrigem = await obterRevisaoAtual(alocacao.os_id); }
    catch { throw new ErroConciliacao(503, "origem_indisponivel"); }
    if (!revisaoOrigem) throw new ErroConciliacao(409, "identidade_ou_revisao_divergente");
    return confirmarAlocacao(pool, contexto, {
      id,
      uid,
      motivo: dados.motivo,
      revisaoOrigem,
    });
  }

  async function rejeitar(id, dados, uid) {
    if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n ||
        !dados || typeof dados !== "object" || Array.isArray(dados) ||
        Object.keys(dados).some(key => key !== "motivo") ||
        typeof uid !== "string" || !uid.trim() || uid.length > 128 ||
        typeof dados.motivo !== "string" || dados.motivo.trim().length < 8 ||
        dados.motivo.trim().length > 500) {
      throw new ErroConciliacao(400, "invalid_request");
    }
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const { rows: [referencia] } = await c.query(
        "SELECT a.nota_fiscal_id, a.os_firebase_id FROM fiscal.nota_os_alocacoes a JOIN fiscal.notas_fiscais n ON n.id=a.nota_fiscal_id AND n.ambiente=a.ambiente WHERE a.id=$1 AND a.ambiente=$2 AND n.prestador_documento=$3",
        [id, contexto.ambiente, contexto.prestadorDocumento],
      );
      if (!referencia) throw new ErroConciliacao(404, "alocacao_inexistente");
      const { rows: [nota] } = await c.query(
        "SELECT id FROM fiscal.notas_fiscais WHERE id=$1 AND ambiente=$2 AND prestador_documento=$3 FOR UPDATE",
        [referencia.nota_fiscal_id, contexto.ambiente, contexto.prestadorDocumento],
      );
      await c.query(
        "SELECT os_firebase_id FROM fiscal.os_faturaveis WHERE ambiente=$1 AND os_firebase_id=$2 FOR UPDATE",
        [contexto.ambiente, referencia.os_firebase_id],
      );
      const { rows: [alocacao] } = await c.query(
        "SELECT id, status FROM fiscal.nota_os_alocacoes WHERE id=$1 AND ambiente=$2 FOR UPDATE",
        [id, contexto.ambiente],
      );
      if (!nota || !alocacao || alocacao.status !== "sugerida") {
        throw new ErroConciliacao(409, "alocacao_divergente");
      }
      const { rows: [rejeitada] } = await c.query(
        "UPDATE fiscal.nota_os_alocacoes SET status='rejeitada', rejeitada_por_uid=$2, rejeitada_em=now(), motivo_rejeicao=$3 WHERE id=$1 AND status='sugerida' RETURNING id::text AS id, status",
        [id, uid, dados.motivo.trim()],
      );
      if (!rejeitada) throw new ErroConciliacao(409, "alocacao_divergente");
      await c.query("COMMIT");
      return rejeitada;
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
  }

  return { sugerir, confirmar, rejeitar };
}

module.exports = { criarConciliacaoFiscal, confirmarAlocacao, ErroConciliacao };
