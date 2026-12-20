"use strict";
// Serviço interno; não expor via HTTP antes da verificação da revisão Firestore.
async function confirmarAlocacao(pool, contexto, dados) {
 const {ambiente,prestadorDocumento}=contexto;
 const {id,uid,motivo,revisaoOrigem}=dados;
 if(!["sandbox","producao"].includes(ambiente)||!/^\d{14}$/.test(prestadorDocumento)||typeof id!=="string"||!/^\d{1,18}$/.test(id)||typeof uid!=="string"||!uid.trim()||uid.length>128||typeof motivo!=="string"||!motivo.trim()||motivo.length>500||typeof revisaoOrigem!=="string"||!revisaoOrigem.trim())throw new Error("dados_invalidos");
 const c=await pool.connect();
 try {
  await c.query("BEGIN");
  const a=(await c.query("SELECT * FROM fiscal.nota_os_alocacoes WHERE id=$1 AND ambiente=$2",[id,ambiente])).rows[0];
  if(!a)throw new Error("alocacao_inexistente");
  const n=(await c.query("SELECT * FROM fiscal.notas_fiscais WHERE id=$1 AND ambiente=$2 FOR UPDATE",[a.nota_fiscal_id,ambiente])).rows[0];
  const o=(await c.query("SELECT * FROM fiscal.os_faturaveis WHERE ambiente=$1 AND os_firebase_id=$2 FOR UPDATE",[ambiente,a.os_firebase_id])).rows[0];
  const atual=(await c.query("SELECT * FROM fiscal.nota_os_alocacoes WHERE id=$1 AND ambiente=$2 FOR UPDATE",[id,ambiente])).rows[0];
  if(!atual||atual.status!=="sugerida"||atual.nota_fiscal_id!==a.nota_fiscal_id||atual.os_firebase_id!==a.os_firebase_id)throw new Error("alocacao_divergente");
  if(!n||!o||n.status!=="valida"||n.prestador_documento!==prestadorDocumento||o.prestador_documento!==prestadorDocumento||n.tomador_documento!==o.tomador_documento||o.revisao_origem!==revisaoOrigem)throw new Error("identidade_ou_revisao_divergente");
  const conflito=await c.query("SELECT 1 FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=$1 LIMIT 1",[n.id]);
  if(conflito.rowCount)throw new Error("conflito_importacao");
  const somas=(await c.query("SELECT COALESCE(sum(valor_centavos) FILTER (WHERE nota_fiscal_id=$2),0) AS nota, COALESCE(sum(valor_centavos) FILTER (WHERE os_firebase_id=$3),0) AS os FROM fiscal.nota_os_alocacoes WHERE ambiente=$1 AND status='confirmada' AND (nota_fiscal_id=$2 OR os_firebase_id=$3)",[ambiente,n.id,o.os_firebase_id])).rows[0];
  const v=BigInt(atual.valor_centavos);
  if(BigInt(somas.nota)+v>BigInt(n.valor_bruto_centavos)||BigInt(somas.os)+v>BigInt(o.valor_centavos))throw new Error("saldo_insuficiente");
  await c.query("UPDATE fiscal.nota_os_alocacoes SET status='confirmada',confirmado_por_uid=$2,confirmado_em=now(),motivo_confirmacao=$3 WHERE id=$1",[id,uid,motivo.trim()]);
  await c.query("COMMIT");
  return {id,status:"confirmada"};
 } catch(e){await c.query("ROLLBACK");throw e;} finally{c.release();}
}
module.exports={confirmarAlocacao};
