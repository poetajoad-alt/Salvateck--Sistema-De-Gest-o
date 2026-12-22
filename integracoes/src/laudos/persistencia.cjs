"use strict";

const { validarArquivo } = require("./storage-privado.cjs");

class ErroLaudo extends Error {
  constructor(statusCode, status) {
    super(status);
    this.statusCode = statusCode;
    this.status = status;
  }
}

const falha = (codigo, http = 400) => new ErroLaudo(http, codigo);
const idValido = value => typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
const uidValido = value => typeof value === "string" && value.length >= 1 && value.length <= 128 && value.trim() === value && !/[\/\u0000-\u001f\u007f]/.test(value);
const statusPermitidos = new Set(["rascunho", "em_processamento", "aguardando_revisao", "aprovado", "emitido", "falha", "cancelado"]);
const anexoPublico = a => ({
  id: a.id, tipo: a.tipo, nomeOriginal: a.nomeOriginal, mimeType: a.mimeType,
  tamanhoBytes: Number(a.tamanhoBytes), criadoEm: a.criadoEm, ...(a.duplicado ? { duplicado: true } : {}),
});

function validarEntrada(dados, permitirVersao = false) {
  const permitidos = new Set(["origem", "osReferencia", "osFirebaseId", "sistemaAvaliado", "relato", ...(permitirVersao ? ["versao", "anexosPendentes"] : ["anexosPendentes"])]);
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      Object.keys(dados).some(chave => !permitidos.has(chave))) throw falha("invalid_request");
  if (!["os", "avulso"].includes(dados.origem) ||
      (dados.anexosPendentes !== undefined && typeof dados.anexosPendentes !== "boolean") ||
      (dados.sistemaAvaliado !== undefined && (typeof dados.sistemaAvaliado !== "string" || dados.sistemaAvaliado.length > 160)) ||
      (dados.relato !== undefined && (typeof dados.relato !== "string" || dados.relato.length > 12000))) throw falha("invalid_request");
  const sistemaAvaliado = String(dados.sistemaAvaliado || "").trim();
  const relato = String(dados.relato || "").trim();
  if (dados.origem === "os") {
    if (typeof dados.osReferencia !== "string" || dados.osReferencia !== dados.osReferencia.trim() ||
        !dados.osReferencia || dados.osReferencia.length > 128 || /[\u0000-\u001f\u007f]/.test(dados.osReferencia) ||
        typeof dados.osFirebaseId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(dados.osFirebaseId)) throw falha("invalid_request");
  } else if (Object.hasOwn(dados, "osReferencia") || Object.hasOwn(dados, "osFirebaseId")) {
    throw falha("invalid_request");
  }
  if (dados.origem === "avulso" && !sistemaAvaliado && !relato && dados.anexosPendentes !== true) throw falha("material_inicial_ausente");
  if (permitirVersao && (!Number.isSafeInteger(dados.versao) || dados.versao < 1)) throw falha("invalid_request");
  return {
    origem: dados.origem,
    osReferencia: dados.origem === "os" ? dados.osReferencia : null,
    osFirebaseId: dados.origem === "os" ? dados.osFirebaseId : null,
    sistemaAvaliado,
    relato,
    versao: dados.versao,
  };
}

function mapearOrdem(snapshot) {
  const data = snapshot.data() || {};
  const servicos = Array.isArray(data.servicos)
    ? data.servicos.map(item => typeof item === "string" ? item : item?.servico || item?.nome || "").filter(Boolean).map(String).slice(0, 30)
    : [data.servicoPrincipal].filter(Boolean).map(String);
  return {
    id: snapshot.id,
    codigo: String(data.codigo || data.numero || snapshot.id).trim().slice(0, 80),
    titulo: String(data.titulo || data.servicoPrincipal || "Ordem de serviço").trim().slice(0, 160),
    status: String(data.status || "").trim().slice(0, 60),
    tipoAtendimento: String(data.tipoAtendimento || "").trim().slice(0, 60),
    servicos,
    clienteNome: String(data.cliente?.nome || data.clienteNome || "").trim().slice(0, 160),
    condominioNome: String(data.condominio?.nome || data.condominioNome || "").trim().slice(0, 160),
  };
}

function criarPersistenciaLaudos(pool, firestore = null, obterStorage = null) {
  if (typeof pool?.connect !== "function" || typeof pool?.query !== "function") throw new TypeError("Pool PostgreSQL obrigatório");

  async function buscarOrdem(referencia) {
    if (!firestore) throw falha("firestore_unavailable", 503);
    if (typeof referencia !== "string" || referencia !== referencia.trim() || !referencia || referencia.length > 128 || /[\u0000-\u001f\u007f]/.test(referencia)) throw falha("invalid_request");
    let snapshots;
    try {
      const ordens = firestore.collection("ordens");
      const consultas = [];
      if (/^[A-Za-z0-9_-]{1,128}$/.test(referencia)) consultas.push(ordens.doc(referencia).get());
      consultas.push(ordens.where("codigo", "==", referencia).limit(2).get());
      if (/^\d{1,15}$/.test(referencia)) {
        consultas.push(ordens.where("numero", "==", referencia).limit(2).get());
        consultas.push(ordens.where("numero", "==", Number(referencia)).limit(2).get());
      } else consultas.push(ordens.where("numero", "==", referencia).limit(2).get());
      const resultados = await Promise.all(consultas);
      const porId = new Map();
      for (const resultado of resultados) {
        if (resultado?.exists) porId.set(resultado.id, resultado);
        for (const item of resultado.docs || []) porId.set(item.id, item);
      }
      snapshots = [...porId.values()];
    } catch {
      throw falha("firestore_unavailable", 503);
    }
    if (!snapshots.length) throw falha("os_not_found", 404);
    if (snapshots.length > 1) throw falha("os_ambigua", 409);
    return mapearOrdem(snapshots[0]);
  }

  async function inserirEvento(client, id, acao, uid, detalhes = {}) {
    await client.query(
      "INSERT INTO laudos.eventos (laudo_id,acao,responsavel_uid,detalhes) VALUES ($1,$2,$3,$4::jsonb)",
      [id, acao, uid, JSON.stringify(detalhes)],
    );
  }

  async function criar(dados, uid) {
    if (!uidValido(uid)) throw falha("forbidden", 403);
    const entrada = validarEntrada(dados);
    let os = null;
    if (entrada.origem === "os") {
      os = await buscarOrdem(entrada.osReferencia);
      if (os.id !== entrada.osFirebaseId) throw falha("os_divergente", 409);
    }
    const client = await pool.connect();
    let transacao = false;
    try {
      await client.query("BEGIN");
      transacao = true;
      const { rows: [laudo] } = await client.query(
        `INSERT INTO laudos.documentos
          (origem,os_referencia,os_firebase_id,sistema_avaliado,relato_inicial,dados_os_snapshot,criado_por_uid)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)
         RETURNING id::text AS id,origem,os_referencia AS "osReferencia",os_firebase_id AS "osFirebaseId",
           status,sistema_avaliado AS "sistemaAvaliado",relato_inicial AS relato,versao,
           criado_em AS "criadoEm",atualizado_em AS "atualizadoEm",dados_os_snapshot AS os`,
        [entrada.origem, entrada.osReferencia, entrada.osFirebaseId, entrada.sistemaAvaliado,
          entrada.relato, JSON.stringify(os || {}), uid],
      );
      await client.query(
        "INSERT INTO laudos.versoes (laudo_id,numero,tipo,conteudo,responsavel_uid) VALUES ($1,1,'entrada',$2::jsonb,$3)",
        [laudo.id, JSON.stringify({ sistemaAvaliado: entrada.sistemaAvaliado, relato: entrada.relato, os: os || null }), uid],
      );
      await inserirEvento(client, laudo.id, "rascunho_criado", uid, { origem: entrada.origem });
      await client.query("COMMIT");
      transacao = false;
      return laudo;
    } catch (error) {
      if (transacao) try { await client.query("ROLLBACK"); } catch { /* conexão será descartada */ }
      throw error;
    } finally {
      client.release();
    }
  }

  async function adicionarAnexo(id, dados, uid) {
    if (!idValido(id) || !uidValido(uid) || !dados || typeof dados !== "object" ||
        !Buffer.isBuffer(dados.bytes) || typeof dados.mimeType !== "string" ||
        typeof dados.nomeOriginal !== "string") throw falha("invalid_request");
    if (typeof obterStorage !== "function") throw falha("storage_unavailable", 503);
    let arquivo;
    try { arquivo = validarArquivo(dados); }
    catch { throw falha("anexo_invalido", 415); }
    const nomeOriginal = dados.nomeOriginal.trim();
    if (!nomeOriginal || nomeOriginal.length > 255 || nomeOriginal.includes("/") || nomeOriginal.includes("\\") || /[\u0000-\u001f\u007f]/.test(nomeOriginal))
      throw falha("anexo_invalido", 400);

    let storage;
    try { storage = await obterStorage(); }
    catch { throw falha("storage_unavailable", 503); }
    if (!storage || typeof storage.guardar !== "function" || typeof storage.ler !== "function" ||
        typeof storage.remover !== "function" || typeof storage.bucket !== "string")
      throw falha("storage_unavailable", 503);

    const objeto = `laudos/v1/${id}/${arquivo.sha256}.${arquivo.extensao}`;
    const client = await pool.connect();
    let transacao = false, commitTentado = false, objetoCriado = null;
    try {
      await client.query("BEGIN");
      transacao = true;
      const { rows: [laudo] } = await client.query(
        "SELECT status FROM laudos.documentos WHERE id=$1 FOR UPDATE", [id],
      );
      if (!laudo) throw falha("not_found", 404);
      if (laudo.status !== "rascunho") throw falha("laudo_nao_editavel", 409);
      const { rows: [anterior] } = await client.query(
        `SELECT id::text AS id,tipo,nome_original AS "nomeOriginal",mime_type AS "mimeType",
          bucket,objeto_privado AS objeto,geracao,tamanho_bytes::text AS "tamanhoBytes",
          sha256,criado_em AS "criadoEm"
         FROM laudos.anexos WHERE laudo_id=$1 AND tipo=$2 AND sha256=$3 LIMIT 1`,
        [id, arquivo.tipo, arquivo.sha256],
      );
      if (anterior) {
        if (anterior.bucket !== storage.bucket) throw falha("storage_unavailable", 503);
        try {
          await storage.ler({ objeto: anterior.objeto, mimeType: anterior.mimeType, digest: anterior.sha256,
            geracao: anterior.geracao, tamanhoBytes: Number(anterior.tamanhoBytes) });
        } catch { throw falha("storage_unavailable", 503); }
        await client.query("COMMIT");
        transacao = false;
        return anexoPublico({ ...anterior, duplicado: true });
      }
      const { rows: [contagem] } = await client.query(
        `SELECT COUNT(*) FILTER (WHERE tipo='audio')::int AS audio,
          COUNT(*) FILTER (WHERE tipo='foto')::int AS fotos
         FROM laudos.anexos WHERE laudo_id=$1`, [id],
      );
      if ((arquivo.tipo === "audio" && Number(contagem.audio) >= 1) ||
          (arquivo.tipo === "foto" && Number(contagem.fotos) >= 5))
        throw falha("limite_anexos", 409);
      objetoCriado = await storage.guardar({
        objeto, bytes: dados.bytes, mimeType: dados.mimeType, digest: arquivo.sha256,
      });
      const { rows: [anexo] } = await client.query(
        `INSERT INTO laudos.anexos
          (laudo_id,tipo,nome_original,mime_type,bucket,objeto_privado,geracao,tamanho_bytes,sha256)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id::text AS id,tipo,nome_original AS "nomeOriginal",mime_type AS "mimeType",
           bucket,objeto_privado AS objeto,geracao,tamanho_bytes::text AS "tamanhoBytes",
           sha256,criado_em AS "criadoEm"`,
        [id, arquivo.tipo, nomeOriginal, dados.mimeType, storage.bucket, objeto,
          objetoCriado.geracao, dados.bytes.length, arquivo.sha256],
      );
      await client.query("UPDATE laudos.documentos SET atualizado_em=now() WHERE id=$1", [id]);
      commitTentado = true;
      await client.query("COMMIT");
      transacao = false;
      return anexoPublico(anexo);
    } catch (error) {
      if (transacao) try { await client.query("ROLLBACK"); } catch { /* conexão será descartada */ }
      if (objetoCriado?.criado && !commitTentado) {
        try { await storage.remover(objeto, objetoCriado.geracao); } catch { /* objeto órfão pode ser limpo depois */ }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  function filtros(query) {
    if (typeof query !== "string" || query.length > 2048) throw falha("invalid_request");
    const values = Object.create(null);
    for (const [key, value] of new URLSearchParams(query)) {
      if (!["status", "origem", "pagina", "limite"].includes(key) || Object.hasOwn(values, key) || !value) throw falha("invalid_request");
      values[key] = value;
    }
    if (values.status && !statusPermitidos.has(values.status)) throw falha("invalid_request");
    if (values.origem && !["os", "avulso"].includes(values.origem)) throw falha("invalid_request");
    const pagina = values.pagina || "1", limite = values.limite || "25";
    if (!/^[1-9][0-9]{0,2}$/.test(pagina) || Number(pagina) > 100 ||
        !/^[1-9][0-9]{0,2}$/.test(limite) || Number(limite) > 100) throw falha("invalid_request");
    return { status: values.status, origem: values.origem, pagina: Number(pagina), limite: Number(limite) };
  }

  async function listar(query = "") {
    const f = filtros(query);
    const params = [];
    const condicoes = [];
    if (f.status) { params.push(f.status); condicoes.push(`status=$${params.length}`); }
    if (f.origem) { params.push(f.origem); condicoes.push(`origem=$${params.length}`); }
    params.push(f.limite + 1, (f.pagina - 1) * f.limite);
    const { rows } = await pool.query(
      `SELECT id::text AS id,origem,os_referencia AS "osReferencia",os_firebase_id AS "osFirebaseId",
        status,sistema_avaliado AS "sistemaAvaliado",versao,criado_em AS "criadoEm",atualizado_em AS "atualizadoEm"
       FROM laudos.documentos ${condicoes.length ? "WHERE " + condicoes.join(" AND ") : ""}
       ORDER BY atualizado_em DESC,id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { itens: rows.slice(0, f.limite), pagina: f.pagina, limite: f.limite, temMais: rows.length > f.limite };
  }

  async function resumo() {
    const { rows: [totais] } = await pool.query(
      `SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE status='rascunho')::text AS rascunhos,
        COUNT(*) FILTER (WHERE status='aguardando_revisao')::text AS "emRevisao",
        COUNT(*) FILTER (WHERE status='emitido')::text AS emitidos,
        COUNT(*) FILTER (WHERE origem='os')::text AS "vinculadosOs",
        COUNT(*) FILTER (WHERE origem='avulso')::text AS avulsos
       FROM laudos.documentos`,
    );
    return totais || { total: "0", rascunhos: "0", emRevisao: "0", emitidos: "0", vinculadosOs: "0", avulsos: "0" };
  }

  async function consultar(id) {
    if (!idValido(id)) throw falha("invalid_request");
    const { rows: [laudo] } = await pool.query(
      `SELECT id::text AS id,origem,os_referencia AS "osReferencia",os_firebase_id AS "osFirebaseId",
        status,sistema_avaliado AS "sistemaAvaliado",relato_inicial AS relato,dados_os_snapshot AS os,
        sugestao_ia AS "sugestaoIa",conteudo_atual AS "conteudoAtual",informacoes_pendentes AS "informacoesPendentes",
        versao,criado_por_uid AS "criadoPorUid",revisado_por_uid AS "revisadoPorUid",
        aprovado_por_uid AS "aprovadoPorUid",criado_em AS "criadoEm",atualizado_em AS "atualizadoEm",
        revisado_em AS "revisadoEm",aprovado_em AS "aprovadoEm",emitido_em AS "emitidoEm"
       FROM laudos.documentos WHERE id=$1`, [id],
    );
    if (!laudo) return null;
    const { rows: anexos } = await pool.query(
      "SELECT id::text AS id,tipo,nome_original AS \"nomeOriginal\",mime_type AS \"mimeType\",tamanho_bytes AS \"tamanhoBytes\",criado_em AS \"criadoEm\" FROM laudos.anexos WHERE laudo_id=$1 ORDER BY id",
      [id],
    );
    return { ...laudo, anexos };
  }

  async function editar(id, dados, uid) {
    if (!idValido(id) || !uidValido(uid)) throw falha("invalid_request");
    const entrada = validarEntrada(dados, true);
    const client = await pool.connect();
    let transacao = false;
    try {
      await client.query("BEGIN");
      transacao = true;
      const { rows: [atual] } = await client.query(
        "SELECT origem,os_referencia,versao,status FROM laudos.documentos WHERE id=$1 FOR UPDATE", [id],
      );
      if (!atual) throw falha("not_found", 404);
      if (atual.status !== "rascunho") throw falha("laudo_nao_editavel", 409);
      if (Number(atual.versao) !== entrada.versao) throw falha("versao_divergente", 409);
      if (atual.origem !== entrada.origem || (atual.origem === "os" && atual.os_referencia !== entrada.osReferencia)) throw falha("origem_imutavel", 409);
      const novaVersao = Number(atual.versao) + 1;
      const { rows: [laudo] } = await client.query(
        `UPDATE laudos.documentos SET sistema_avaliado=$2,relato_inicial=$3,versao=$4,atualizado_em=now()
         WHERE id=$1 RETURNING id::text AS id,origem,os_referencia AS "osReferencia",os_firebase_id AS "osFirebaseId",
          status,sistema_avaliado AS "sistemaAvaliado",relato_inicial AS relato,versao,
          criado_em AS "criadoEm",atualizado_em AS "atualizadoEm"`,
        [id, entrada.sistemaAvaliado, entrada.relato, novaVersao],
      );
      await client.query(
        "INSERT INTO laudos.versoes (laudo_id,numero,tipo,conteudo,responsavel_uid) VALUES ($1,$2,'entrada',$3::jsonb,$4)",
        [id, novaVersao, JSON.stringify({ sistemaAvaliado: entrada.sistemaAvaliado, relato: entrada.relato }), uid],
      );
      await inserirEvento(client, id, "entrada_atualizada", uid, { versao: novaVersao });
      await client.query("COMMIT");
      transacao = false;
      return laudo;
    } catch (error) {
      if (transacao) try { await client.query("ROLLBACK"); } catch { /* conexão será descartada */ }
      throw error;
    } finally {
      client.release();
    }
  }

  return { buscarOrdem, criar, listar, resumo, consultar, editar, adicionarAnexo };
}

module.exports = { criarPersistenciaLaudos, ErroLaudo, validarEntrada, mapearOrdem };
