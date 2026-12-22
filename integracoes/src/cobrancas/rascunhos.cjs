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
  async function listar(query="") {
    if(typeof query!=="string" || query.length>2000) throw new ErroCobranca(400,"invalid_request");
    const params=new URLSearchParams(query);
    const allowed=["busca","status","metodo","de","ate","pagina"];
    if([...params.keys()].some(k=>!allowed.includes(k)||params.getAll(k).length!==1)) throw new ErroCobranca(400,"invalid_request");
    const busca=(params.get("busca")||"").trim(), status=params.get("status")||"", metodo=params.get("metodo")||"", de=params.get("de")||"", ate=params.get("ate")||"", pagina=params.get("pagina")||"1";
    const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&s.slice(0,4)>="2000"&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
    if(busca.length>120 || (status&&!["rascunho","aprovada","cancelada"].includes(status)) || (metodo&&!["pix","boleto_avista","boleto_parcelado"].includes(metodo)) || (de&&!validDate(de)) || (ate&&!validDate(ate)) || (de&&ate&&de>ate) || !/^[1-9]\d{0,3}$/.test(pagina)) throw new ErroCobranca(400,"invalid_request");
    const {rows}=await pool.query(`SELECT c.id::text AS id,n.id::text AS "notaId",n.numero AS "numeroNota",n.status AS "statusFiscal",
      c.pagador_nome AS "pagadorNome",c.pagador_documento AS "pagadorDocumento",c.status,c.metodo_pagamento AS metodo,c.versao,
      c.valor_total_centavos::text AS "totalCentavos",c.atualizada_em AS "atualizadaEm",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('numero',p.numero,'valorCentavos',p.valor_centavos::text,'vencimento',to_char(p.vencimento,'YYYY-MM-DD'),'status',p.status) ORDER BY p.numero) FROM cobrancas.parcelas p WHERE p.cobranca_id=c.id AND p.ambiente=c.ambiente),'[]'::jsonb) AS parcelas
      FROM cobrancas.cobrancas c JOIN fiscal.notas_fiscais n ON n.id=c.nota_fiscal_id AND n.ambiente=c.ambiente
      WHERE c.ambiente=$1 AND n.prestador_documento=$2
      AND ($3='' OR strpos(lower(c.pagador_nome),lower($3))>0 OR strpos(c.pagador_documento,$3)>0 OR strpos(n.numero::text,$3)>0)
      AND ($4='' OR c.status=$4) AND ($5='' OR c.metodo_pagamento=$5)
      AND (($6='' AND $7='') OR EXISTS(SELECT 1 FROM cobrancas.parcelas p WHERE p.cobranca_id=c.id AND p.ambiente=c.ambiente AND (NULLIF($6,'')::date IS NULL OR p.vencimento>=NULLIF($6,'')::date) AND (NULLIF($7,'')::date IS NULL OR p.vencimento<=NULLIF($7,'')::date)))
      ORDER BY c.id DESC LIMIT 26 OFFSET $8`,[contexto.ambiente,contexto.prestadorDocumento,busca,status,metodo,de,ate,(Number(pagina)-1)*25]);
    return {itens:rows.slice(0,25),pagina:Number(pagina),temMais:rows.length>25,indicadoresFinanceirosDisponiveis:false};
  }
  async function alterar(id,dados,uid,acao) {
    if(typeof id!=="string" || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id)>9223372036854775807n ||
       !dados || typeof dados!=="object" || Array.isArray(dados) ||
       !Number.isInteger(dados.versao) || dados.versao<1 || dados.versao>=2147483647 ||
       typeof uid!=="string" || !uid.trim() || uid.length>128 ||
       !["edicao","cancelamento"].includes(acao)) throw new ErroCobranca(400,"invalid_request");
    const permitidos=acao==="edicao"?["versao","metodo","totalCentavos","parcelas"]:["versao","motivo"];
    if(Object.keys(dados).some(k=>!permitidos.includes(k))) throw new ErroCobranca(400,"invalid_request");
    if(acao==="cancelamento" && (typeof dados.motivo!=="string" || !dados.motivo.trim() || dados.motivo.trim().length>500))
      throw new ErroCobranca(400,"invalid_request");
    const c=await pool.connect();
    try {
      await c.query("BEGIN");
      const {rows:[n]}=await c.query(`SELECT n.* FROM fiscal.notas_fiscais n JOIN cobrancas.cobrancas b
        ON b.nota_fiscal_id=n.id AND b.ambiente=n.ambiente
        WHERE b.id=$1 AND n.ambiente=$2 AND n.prestador_documento=$3 FOR UPDATE OF n`,[id,contexto.ambiente,contexto.prestadorDocumento]);
      if(!n) throw new ErroCobranca(404,"not_found");
      const {rows:[b]}=await c.query("SELECT * FROM cobrancas.cobrancas WHERE id=$1 FOR UPDATE",[id]);
      if(b.status!=="rascunho") throw new ErroCobranca(409,"cobranca_nao_editavel");
      if(b.versao!==dados.versao) throw new ErroCobranca(409,"versao_divergente");
      const {rows:ps}=await c.query(`SELECT p.id,p.numero,p.valor_centavos::text AS "valorCentavos",to_char(p.vencimento,'YYYY-MM-DD') AS vencimento,p.status,p.financeiro_firebase_id
        FROM cobrancas.parcelas p WHERE p.cobranca_id=$1 ORDER BY p.numero FOR UPDATE OF p`,[id]);
      const {rows:[v]}=await c.query(`SELECT EXISTS(SELECT 1 FROM cobrancas.parcelas p WHERE p.cobranca_id=$1 AND
        (EXISTS(SELECT 1 FROM cobrancas.boletos x WHERE x.parcela_id=p.id) OR
         EXISTS(SELECT 1 FROM cobrancas.pix x WHERE x.parcela_id=p.id) OR
         EXISTS(SELECT 1 FROM cobrancas.pagamentos x WHERE x.parcela_id=p.id))) AS vinculo`,[id]);
      if(v.vinculo || ps.some(p=>p.status!=="planejada" || p.financeiro_firebase_id!==null))
        throw new ErroCobranca(409,"cobranca_com_vinculos");
      const anterior={status:b.status,metodo:b.metodo_pagamento,totalCentavos:b.valor_total_centavos,
        parcelas:ps.map(({numero,valorCentavos,vencimento,status})=>({numero,valorCentavos,vencimento,status}))};
      let posterior;
      if(acao==="edicao") {
        const d=validarRascunho({notaId:String(n.id),metodo:dados.metodo,totalCentavos:dados.totalCentavos,parcelas:dados.parcelas});
        const {rows:[f]}=await c.query("SELECT EXISTS(SELECT 1 FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=$1) AS conflito",[n.id]);
        if(!["pendente_validacao","valida"].includes(n.status) || f.conflito) throw new ErroCobranca(409,"nota_inelegivel");
        if(n.valor_liquido_centavos===null || BigInt(n.valor_liquido_centavos)!==BigInt(d.totalCentavos))
          throw new ErroCobranca(409,"valor_divergente");
        await c.query("DELETE FROM cobrancas.parcelas WHERE cobranca_id=$1",[id]);
        for(const p of d.parcelas) await c.query("INSERT INTO cobrancas.parcelas(cobranca_id,ambiente,numero,valor_centavos,vencimento) VALUES($1,$2,$3,$4,$5)",[id,b.ambiente,p.numero,p.valorCentavos,p.vencimento]);
        await c.query("UPDATE cobrancas.cobrancas SET metodo_pagamento=$2,valor_total_centavos=$3,quantidade_parcelas=$4,versao=versao+1,atualizada_em=now() WHERE id=$1",[id,d.metodo,d.totalCentavos,d.parcelas.length]);
        posterior={status:"rascunho",metodo:d.metodo,totalCentavos:String(d.totalCentavos),parcelas:d.parcelas.map(p=>({...p,valorCentavos:String(p.valorCentavos),status:"planejada"}))};
      } else {
        await c.query("UPDATE cobrancas.parcelas SET status='cancelada',atualizada_em=now() WHERE cobranca_id=$1",[id]);
        await c.query("UPDATE cobrancas.cobrancas SET status='cancelada',versao=versao+1,atualizada_em=now() WHERE id=$1",[id]);
        posterior={...anterior,status:"cancelada",parcelas:anterior.parcelas.map(p=>({...p,status:"cancelada"}))};
      }
      await c.query(`INSERT INTO cobrancas.historico(cobranca_id,ambiente,versao_anterior,versao_nova,acao,responsavel_uid,motivo,anterior,posterior)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,b.ambiente,b.versao,b.versao+1,acao,uid,acao==="cancelamento"?dados.motivo.trim():null,JSON.stringify(anterior),JSON.stringify(posterior)]);
      await c.query("COMMIT");
      return {id,versao:b.versao+1,...posterior,aprovacaoDisponivel:false};
    } catch(e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  }
  return {criar,consultar,listar,editar:(id,d,uid)=>alterar(id,d,uid,"edicao"),cancelar:(id,d,uid)=>alterar(id,d,uid,"cancelamento")};
}
module.exports={criarRascunhos,validarRascunho,ErroCobranca};
