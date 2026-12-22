"use strict";
const { sha256, configurarStoragePrivado } = require("./storage-privado.cjs");
const STATUS = new Set(["pendente_validacao", "valida", "cancelada", "substituida"]);

class ErroConsulta extends Error {
  constructor(statusCode, status) {
    super(status);
    this.statusCode = statusCode;
    this.status = status;
  }
}
const invalido = () => new ErroConsulta(400, "invalid_request");
const indisponivel = () => new ErroConsulta(503, "fiscal_unavailable");
const contextoValido = c => c && ["sandbox", "producao"].includes(c.ambiente) &&
  typeof c.prestadorDocumento === "string" && /^(?:\d{11}|\d{14})$/.test(c.prestadorDocumento);
function validarId(id) {
  if (typeof id !== "string" || !/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
    throw invalido();
}
function dataValida(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v < "1900-01-01" || v > "9998-12-31") return false;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
function filtros(query) {
  if (typeof query !== "string" || query.length > 2048) throw invalido();
  const f = Object.create(null);
  const permitidos = new Set(["status", "de", "ate", "clienteId", "condominioId", "tomadorDocumento", "numero", "pagina", "limite"]);
  for (const [chave, valor] of new URLSearchParams(query)) {
    if (!permitidos.has(chave) || Object.hasOwn(f, chave) || !valor) throw invalido();
    f[chave] = valor;
  }
  if (f.status && !STATUS.has(f.status)) throw invalido();
  for (const campo of ["de", "ate"]) if (f[campo] && !dataValida(f[campo])) throw invalido();
  if (f.de && f.ate && f.de > f.ate) throw invalido();
  for (const campo of ["clienteId", "condominioId"])
    if (f[campo] && !/^[A-Za-z0-9_-]{1,128}$/.test(f[campo])) throw invalido();
  if (f.tomadorDocumento && !/^(?:\d{11}|\d{14})$/.test(f.tomadorDocumento)) throw invalido();
  if (f.numero && !/^\d{1,13}$/.test(f.numero)) throw invalido();
  for (const [campo, max, padrao] of [["pagina", 1000, 1], ["limite", 100, 25]]) {
    const v = f[campo] ?? String(padrao);
    if (!/^[1-9]\d{0,3}$/.test(v) || Number(v) > max) throw invalido();
    f[campo] = Number(v);
  }
  return f;
}

// Valores em centavos são retornados como strings decimais exatas (bigint).
// Nenhum caminho de Storage, geração ou hash é retornado nas consultas.
const CAMPOS = `n.id::text AS id, n.ambiente, n.numero, n.status, n.emitida_em AS "emitidaEm",
  n.tomador_documento AS "tomadorDocumento", n.tomador_nome AS "tomadorNome",
  n.valor_bruto_centavos::text AS "valorBrutoCentavos",
  n.valor_liquido_centavos::text AS "valorLiquidoCentavos",
  n.retencoes_centavos::text AS "retencoesCentavos",
  n.validada_em AS "validadaEm", n.motivo_validacao AS "motivoValidacao",
  n.cliente_firebase_id AS "clienteId", n.condominio_firebase_id AS "condominioId",
  EXISTS (SELECT 1 FROM fiscal.conflitos_importacao c WHERE c.nota_fiscal_id=n.id) AS "possuiConflito",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('formato',d.formato,'tamanhoBytes',d.tamanho_bytes)
    ORDER BY d.formato) FROM fiscal.documentos_fiscais d WHERE d.nota_fiscal_id=n.id), '[]'::jsonb) AS documentos`;

function criarConsultasFiscais({ pool, contexto, obterStorage }) {
  if (!contextoValido(contexto) || typeof pool?.query !== "function" ||
      typeof obterStorage !== "function") throw new TypeError("Configuração fiscal inválida");
  const escopo = [contexto.ambiente, contexto.prestadorDocumento];
  const restricao = "n.ambiente=$1 AND n.prestador_documento=$2";

  async function listar(query = "") {
    const f = filtros(query);
    const p = [...escopo];
    const condicoes = [restricao];
    const adicionar = (sql, valor) => { p.push(valor); condicoes.push(sql.replace("?", "$" + p.length)); };
    for (const [campo, coluna] of [
      ["status","n.status"], ["clienteId","n.cliente_firebase_id"],
      ["condominioId","n.condominio_firebase_id"], ["tomadorDocumento","n.tomador_documento"], ["numero","n.numero"],
    ]) if (f[campo]) adicionar(coluna + "=?", f[campo]);
    if (f.de) adicionar("n.emitida_em >= (?::date::timestamp AT TIME ZONE 'America/Sao_Paulo')", f.de);
    if (f.ate) adicionar("n.emitida_em < ((?::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')", f.ate);
    p.push(f.limite + 1, (f.pagina - 1) * f.limite);
    // Ordenação determinística; uma linha extra informa se há próxima página.
    const { rows } = await pool.query(
      `SELECT ${CAMPOS} FROM fiscal.notas_fiscais n WHERE ${condicoes.join(" AND ")}
        ORDER BY n.emitida_em DESC, n.id DESC LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
    return { itens: rows.slice(0, f.limite), pagina: f.pagina, limite: f.limite, temMais: rows.length > f.limite };
  }

  async function detalhar(id) {
    validarId(id);
    const { rows } = await pool.query(
      `SELECT ${CAMPOS}, n.chave_acesso AS "chaveAcesso", n.prestador_documento AS "prestadorDocumento",
        n.descricao_servico AS "descricaoServico", n.origem, n.versao_xml AS "versaoXml"
        FROM fiscal.notas_fiscais n WHERE ${restricao} AND n.id=$3`, [...escopo, id]);
    return rows[0] ?? null;
  }
  let downloadsAtivos = 0;
  async function baixar(id, formato) {
    validarId(id);
    if (!["xml","pdf"].includes(formato)) throw invalido();
    if (downloadsAtivos >= 2) throw indisponivel();
    downloadsAtivos++;
    try {
      const { rows } = await pool.query(
        `SELECT n.chave_acesso, n.xml_sha256, d.bucket, d.objeto_privado, d.sha256, d.geracao, d.tamanho_bytes
          FROM fiscal.notas_fiscais n JOIN fiscal.documentos_fiscais d ON d.nota_fiscal_id=n.id
          WHERE ${restricao} AND n.id=$3 AND d.formato=$4`, [...escopo, id, formato]);
      if (!rows[0]) return null;
      const d = rows[0];
      const objeto = "fiscal/v1/" + escopo[0] + "/" + sha256(d.chave_acesso) + "/" + formato + "-" + d.sha256 + "." + formato;
      if (!/^\d{50}$/.test(d.chave_acesso) || !/^[0-9a-f]{64}$/.test(d.sha256) ||
          d.objeto_privado !== objeto || (formato === "xml" && d.xml_sha256 !== d.sha256))
        throw indisponivel();
      const storage = await obterStorage();
      return await storage.ler({
        bucket: d.bucket, formato, objeto, sha256: d.sha256,
        geracao: d.geracao, tamanhoBytes: Number(d.tamanho_bytes),
      });
    } finally { downloadsAtivos--; }
  }
  async function conciliacao(id) {
    validarId(id);
    const nota = await detalhar(id);
    if (!nota) return null;
    const { rows } = await pool.query(
      `SELECT o.os_firebase_id AS "osId", o.codigo_os AS "codigo", o.valor_centavos::text AS "valorCentavos",
        (o.valor_centavos - COALESCE((SELECT sum(a.valor_centavos) FROM fiscal.nota_os_alocacoes a
          WHERE a.ambiente=o.ambiente AND a.os_firebase_id=o.os_firebase_id AND a.status IN ('sugerida','confirmada')),0))::text AS "saldoCentavos"
        FROM fiscal.os_faturaveis o JOIN fiscal.notas_fiscais n ON n.ambiente=o.ambiente AND n.prestador_documento=o.prestador_documento AND n.tomador_documento=o.tomador_documento
        WHERE n.ambiente=$1 AND n.prestador_documento=$2 AND n.id=$3 AND n.status='valida'
        AND o.elegivel=true
        AND NOT EXISTS (SELECT 1 FROM fiscal.conflitos_importacao c WHERE c.nota_fiscal_id=n.id)
        AND NOT EXISTS (SELECT 1 FROM fiscal.nota_os_alocacoes a WHERE a.ambiente=o.ambiente
          AND a.nota_fiscal_id=n.id AND a.os_firebase_id=o.os_firebase_id
          AND a.status IN ('sugerida','confirmada'))
        ORDER BY o.codigo_os,o.os_firebase_id LIMIT 101`, [...escopo,id]);
    const vinculos = await pool.query(
      `SELECT a.id::text AS id, o.codigo_os AS codigo, a.valor_centavos::text AS "valorCentavos", a.status,
        a.criado_em AS "criadoEm", a.confirmado_em AS "confirmadoEm", a.motivo_confirmacao AS "motivoConfirmacao",
        a.rejeitada_em AS "rejeitadaEm", a.motivo_rejeicao AS "motivoRejeicao"
        FROM fiscal.nota_os_alocacoes a JOIN fiscal.notas_fiscais n ON n.id=a.nota_fiscal_id AND n.ambiente=a.ambiente
        JOIN fiscal.os_faturaveis o ON o.ambiente=a.ambiente AND o.os_firebase_id=a.os_firebase_id
        WHERE n.ambiente=$1 AND n.prestador_documento=$2 AND n.id=$3 ORDER BY a.id DESC LIMIT 101`, [...escopo,id]);
    return { nota, candidatas:rows.slice(0,100), vinculos:vinculos.rows.slice(0,100), listaLimitada:rows.length>100||vinculos.rows.length>100, confirmacaoDisponivel:nota.status==="valida"&&!nota.possuiConflito };
  }
  return { listar, detalhar, baixar, conciliacao };
}
function configurarConsultasFiscais(pool, env = process.env) {
  const contexto = { ambiente: env.FISCAL_AMBIENTE, prestadorDocumento: env.FISCAL_PRESTADOR_DOCUMENTO };
  // Sem contexto/autenticação explícitos, indisponível; nunca consultar todos os prestadores.
  if (env.FIREBASE_AUTH_ENABLED !== "true" || !contextoValido(contexto)) return null;
  return criarConsultasFiscais({ pool, contexto, obterStorage: () => configurarStoragePrivado(env) });
}
module.exports = { criarConsultasFiscais, configurarConsultasFiscais, ErroConsulta };
