"use strict";
const { validarParcelamento } = require("../../dominio/cobrancas.cjs");
class ErroCobranca extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
function validarRascunho(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      Object.keys(dados).some(k => !["notaId","metodo","parcelas","totalCentavos"].includes(k)) ||
      typeof dados.notaId !== "string" || !/^[1-9]\d{0,18}$/.test(dados.notaId) ||
      BigInt(dados.notaId)>9223372036854775807n ||
      !["pix","boleto_avista","boleto_parcelado"].includes(dados.metodo))
    throw new ErroCobranca(400,"invalid_request");
  let parcelas;
  try { parcelas=validarParcelamento(dados.totalCentavos,dados.parcelas); }
  catch { throw new ErroCobranca(400,"invalid_installments"); }
  if ((dados.metodo==="boleto_parcelado") !== (parcelas.length>1))
    throw new ErroCobranca(400,"invalid_method");
  return {notaId:dados.notaId,metodo:dados.metodo,totalCentavos:dados.totalCentavos,parcelas};
}
function criarRascunhos(pool, contexto) {
  if (!["sandbox","producao"].includes(contexto?.ambiente) ||
      !/^(?:\d{11}|\d{14})$/.test(contexto?.prestadorDocumento || "")) throw new TypeError("Contexto inválido");
  async function criar(dados, uid) {
    const d=validarRascunho(dados);
    if (typeof uid!=="string" || !uid.trim()) throw new ErroCobranca(403,"forbidden");
    const c=await pool.connect();
    try {
      await c.query("BEGIN");
      const {rows:[n]}=await c.query(`SELECT n.*, EXISTS (SELECT 1 FROM fiscal.conflitos_importacao x WHERE x.nota_fiscal_id=n.id) AS conflito
        FROM fiscal.notas_fiscais n WHERE n.id=$1 AND n.ambiente=$2 AND n.prestador_documento=$3 FOR UPDATE OF n`,
        [d.notaId,contexto.ambiente,contexto.prestadorDocumento]);
      if (!n) throw new ErroCobranca(404,"not_found");
      if (!["pendente_validacao","valida"].includes(n.status) || n.conflito ||
          !n.tomador_documento?.trim() || !n.tomador_nome?.trim() || !n.descricao_servico?.trim())
        throw new ErroCobranca(409,"nota_inelegivel");
      // Valor líquido é apenas a referência provisória do rascunho.
      // Aprovação futura exige conferência fiscal do valor efetivamente devido.
      if (n.valor_liquido_centavos===null || BigInt(n.valor_liquido_centavos)!==BigInt(d.totalCentavos))
        throw new ErroCobranca(409,"valor_divergente");
      const {rows:[r]}=await c.query(`INSERT INTO cobrancas.cobrancas
        (ambiente,nota_fiscal_id,cliente_firebase_id,condominio_firebase_id,pagador_documento,pagador_nome,descricao,
        valor_total_centavos,quantidade_parcelas,metodo_pagamento,criado_por_uid)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id::text AS id,status,versao`,
        [contexto.ambiente,d.notaId,n.cliente_firebase_id,n.condominio_firebase_id,n.tomador_documento,n.tomador_nome,n.descricao_servico,d.totalCentavos,d.parcelas.length,d.metodo,uid]);
      for (const p of d.parcelas) await c.query(`INSERT INTO cobrancas.parcelas
        (cobranca_id,ambiente,numero,valor_centavos,vencimento) VALUES ($1,$2,$3,$4,$5)`,
        [r.id,contexto.ambiente,p.numero,p.valorCentavos,p.vencimento]);
      await c.query("COMMIT");
      return {...r,...d,aprovacaoDisponivel:false};
    } catch(e) {
      await c.query("ROLLBACK");
      if(e.code==="23505" && e.constraint==="cobranca_ativa_por_nota_idx") throw new ErroCobranca(409,"cobranca_existente");
      throw e;
    } finally { c.release(); }
  }
  async function consultar(notaId) {
    if(typeof notaId!=="string" || !/^[1-9]\d{0,18}$/.test(notaId) || BigInt(notaId)>9223372036854775807n)
      throw new ErroCobranca(400,"invalid_request");
    const {rows}=await pool.query(`SELECT c.id::text AS id,c.status,c.versao,c.metodo_pagamento AS metodo,
      c.valor_total_centavos::text AS "totalCentavos",c.quantidade_parcelas AS "quantidadeParcelas",
      n.id::text AS "notaId",n.status AS "statusFiscal",c.atualizada_em AS "atualizadaEm",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('numero',p.numero,'valorCentavos',p.valor_centavos::text,
        'vencimento',to_char(p.vencimento,'YYYY-MM-DD'),'status',p.status) ORDER BY p.numero)
        FROM cobrancas.parcelas p WHERE p.cobranca_id=c.id),'[]'::jsonb) AS parcelas
      FROM cobrancas.cobrancas c JOIN fiscal.notas_fiscais n ON n.id=c.nota_fiscal_id AND n.ambiente=c.ambiente
      WHERE n.id=$1 AND n.ambiente=$2 AND n.prestador_documento=$3
      ORDER BY c.id DESC LIMIT 100`,[notaId,contexto.ambiente,contexto.prestadorDocumento]);
    return {itens:rows.map(r=>({...r,aprovacaoDisponivel:false}))};
  }
  return {criar,consultar};
}
module.exports={criarRascunhos,validarRascunho,ErroCobranca};
