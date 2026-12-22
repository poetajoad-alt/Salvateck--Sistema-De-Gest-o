"use strict";
const { lerNfseXml } = require("./nfse-xml.cjs");

// Serviço interno. O contexto fiscal DEVE vir de configuração confiável
// do servidor, nunca de campos escolhidos pelo usuário. Não expor via HTTP
// sem autenticação, autorização e armazenamento privado dos documentos.
// Neste incremento persistimos somente os metadados, não o XML original.
async function importarXml(pool, entrada, contexto) {
  const nota = lerNfseXml(entrada, contexto);
  const client = await pool.connect();
  let transacao = false;
  let descartarConexao = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    transacao = true;
    const insercao = await client.query(
      `INSERT INTO fiscal.notas_fiscais
        (ambiente, chave_acesso, numero, prestador_documento, tomador_documento,
         tomador_nome, descricao_servico, emitida_em, valor_bruto_centavos,
         valor_liquido_centavos, retencoes_centavos, origem, status, xml_sha256, versao_xml)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'xml','pendente_validacao',$12,$13)
       ON CONFLICT (ambiente, chave_acesso) DO NOTHING
       RETURNING id, status`,
      [nota.ambiente, nota.chave_acesso, nota.numero, nota.prestador_documento,
        nota.tomador_documento, nota.tomador_nome, nota.descricao_servico,
        nota.emitida_em, nota.valor_bruto_centavos, nota.valor_liquido_centavos,
        nota.retencoes_centavos, nota.sha256, nota.versao_xml]
    );
    let resultado;
    if (insercao.rowCount === 1) {
      resultado = {
        resultado: "importada",
        notaId: insercao.rows[0].id,
        status: "pendente_validacao",
        pendencias: nota.pendencias,
      };
    } else {
      // O INSERT aguarda transações concorrentes no índice único; esta
      // consulta vê a linha já confirmada sob READ COMMITTED.
      const existente = await client.query(
        `SELECT id, status, xml_sha256, prestador_documento
           FROM fiscal.notas_fiscais
          WHERE ambiente = $1 AND chave_acesso = $2
          FOR UPDATE`,
        [nota.ambiente, nota.chave_acesso]
      );
      if (existente.rowCount !== 1) throw new Error("Importação concorrente: repetir operação");
      const atual = existente.rows[0];
      if (atual.prestador_documento !== nota.prestador_documento) {
        throw new Error("Identidade fiscal divergente no registro existente");
      }
      if (atual.xml_sha256 === nota.sha256) {
        resultado = { resultado: "ja_importada", notaId: atual.id, status: atual.status };
      } else {
        await client.query(
          `INSERT INTO fiscal.conflitos_importacao (nota_fiscal_id, sha256_recebido)
           VALUES ($1,$2) ON CONFLICT (nota_fiscal_id, sha256_recebido) DO NOTHING`,
          [atual.id, nota.sha256]
        );
        resultado = { resultado: "conflito", notaId: atual.id, status: atual.status, requerRevisao: true };
      }
    }
    await client.query("COMMIT");
    transacao = false;
    return resultado;
  } catch (error) {
    if (transacao) {
      try { await client.query("ROLLBACK"); }
      catch { descartarConexao = true; }
    }
    throw error;
  } finally {
    client.release(descartarConexao);
  }
}
module.exports = { importarXml };
