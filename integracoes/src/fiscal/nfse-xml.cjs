"use strict";
const { SaxesParser } = require("saxes");
const { createHash } = require("node:crypto");
const { TextDecoder } = require("node:util");

const NS = "http://www.sped.fazenda.gov.br/nfse";
const MAX_BYTES = 2 * 1024 * 1024;
const INF = "/NFSe/infNFSe";
const DPS = INF + "/DPS/infDPS";
const fields = {
  numero: INF + "/nNFSe",
  emitida: INF + "/dhProc",
  emitCnpj: INF + "/emit/CNPJ",
  emitCpf: INF + "/emit/CPF",
  prestCnpj: DPS + "/prest/CNPJ",
  prestCpf: DPS + "/prest/CPF",
  ambiente: DPS + "/tpAmb",
  tomaCnpj: DPS + "/toma/CNPJ",
  tomaCpf: DPS + "/toma/CPF",
  tomaNome: DPS + "/toma/xNome",
  descricao: DPS + "/serv/cServ/xDescServ",
  bruto: DPS + "/valores/vServPrest/vServ",
  liquido: INF + "/valores/vLiq",
  retencoes: INF + "/valores/vTotalRet",
  finalidade: DPS + "/IBSCBS/finNFSe",
};
const leaves = new Set(Object.values(fields));
const relevantes = new Set([...leaves].flatMap(p => {
  const partes = p.slice(1).split("/");
  return partes.map((_, i) => "/" + partes.slice(0, i + 1).join("/"));
}));

function falhar(campo) { throw new Error("NFS-e XML: " + campo); }
function centavos(valor, campo, obrigatorio = false) {
  if (valor === undefined) {
    if (obrigatorio) falhar(campo + " ausente");
    return null;
  }
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(valor)) falhar(campo + " inválido");
  const [inteiro, decimal = ""] = valor.split(".");
  const total = BigInt(inteiro) * 100n + BigInt(decimal.padEnd(2, "0"));
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) falhar(campo + " excede limite");
  return Number(total);
}
function documento(cnpj, cpf, campo, obrigatorio = false) {
  if (cnpj !== undefined && cpf !== undefined) falhar(campo + " ambíguo");
  if (cnpj !== undefined && !/^\d{14}$/.test(cnpj)) falhar(campo + " CNPJ inválido ou não suportado");
  if (cpf !== undefined && !/^\d{11}$/.test(cpf)) falhar(campo + " CPF inválido");
  const doc = cnpj ?? cpf ?? null;
  if (obrigatorio && !doc) falhar(campo + " ausente");
  return doc;
}
function dataFiscal(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(v || "");
  if (!m) falhar("dhProc inválido");
  const [, y, mes, dia, h, min, s] = m.map(Number);
  const calendario = new Date(Date.UTC(y, mes - 1, dia));
  if (calendario.getUTCFullYear() !== y || calendario.getUTCMonth() !== mes - 1 ||
      calendario.getUTCDate() !== dia || h > 23 || min > 59 || s > 59 ||
      !Number.isFinite(Date.parse(v))) falhar("dhProc inválido");
  return v;
}

// Extrai apenas os campos conhecidos. Não valida XSD, assinatura digital,
// autenticidade, cancelamento ou situação fiscal. Não grava nem gera cobrança.
function lerNfseXml(entrada, contexto) {
  if (!contexto || !["sandbox", "producao"].includes(contexto.ambiente) ||
      typeof contexto.prestadorDocumento !== "string" ||
      !/^(?:\d{11}|\d{14})$/.test(contexto.prestadorDocumento)) falhar("contexto fiscal obrigatório");
  if (typeof entrada !== "string" && !Buffer.isBuffer(entrada)) falhar("arquivo inválido");
  const bytes = Buffer.isBuffer(entrada) ? entrada : Buffer.from(entrada, "utf8");
  if (!bytes.length || bytes.length > MAX_BYTES) falhar("tamanho inválido (máximo 2 MiB)");
  let xml;
  try { xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { falhar("codificação UTF-8 inválida"); }
  const valores = new Map();
  const vistos = new Set();
  const pilha = [];
  let id, versao;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", () => falhar("XML malformado"));
  parser.on("doctype", () => falhar("DTD e entidades externas proibidos"));
  parser.on("xmldecl", decl => {
    if (decl.encoding && !/^utf-8$/i.test(decl.encoding)) falhar("codificação não suportada");
  });
  parser.on("opentag", tag => {
    if (pilha.length >= 64) falhar("profundidade excedida");
    if (pilha.at(-1)?.leaf) falhar("campo textual contém elemento");
    const local = tag.uri === NS ? tag.local : "#outro";
    const p = (pilha.at(-1)?.path || "") + "/" + local;
    const leaf = leaves.has(p);
    if (!pilha.length) {
      if (p !== "/NFSe") falhar("raiz ou namespace não suportado");
      versao = tag.attributes.versao?.value;
      if (!["1.00", "1.01"].includes(versao)) falhar("versão não homologada");
    }
    if (relevantes.has(p)) {
      if (vistos.has(p)) falhar("campo ou grupo duplicado");
      vistos.add(p);
    }
    if (p === INF) id = tag.attributes.Id?.value;
    pilha.push({ path: p, leaf, texto: "" });
  });
  function texto(t) {
    const atual = pilha.at(-1);
    if (atual?.leaf) atual.texto += t;
  }
  parser.on("text", texto);
  parser.on("cdata", texto);
  parser.on("closetag", () => {
    const atual = pilha.pop();
    if (atual.leaf) valores.set(atual.path, atual.texto.trim());
  });
  parser.write(xml).close();
  const campo = nome => valores.get(fields[nome]);
  if (!/^NFS\d{50}$/.test(id || "")) falhar("identificador de acesso não suportado");
  if (!/^\d{1,13}$/.test(campo("numero") || "")) falhar("número inválido");
  const ambiente = { "1": "producao", "2": "sandbox" }[campo("ambiente")];
  if (ambiente !== contexto.ambiente) falhar("ambiente divergente");
  const emitente = documento(campo("emitCnpj"), campo("emitCpf"), "emitente", true);
  const prestador = documento(campo("prestCnpj"), campo("prestCpf"), "prestador");
  if (emitente !== contexto.prestadorDocumento || (prestador && prestador !== emitente))
    falhar("prestador divergente");
  const tomador = documento(campo("tomaCnpj"), campo("tomaCpf"), "tomador");
  const finalidade = campo("finalidade");
  if (finalidade !== undefined && finalidade !== "0") falhar("nota de ajuste não suportada");
  const bruto = centavos(campo("bruto"), "vServ", true);
  const liquido = centavos(campo("liquido"), "vLiq");
  const retencoes = centavos(campo("retencoes"), "vTotalRet");
  const pendencias = [];
  if (!tomador) pendencias.push("Identificar tomador");
  if (!campo("descricao")) pendencias.push("Conferir descrição do serviço");
  if (liquido === null) pendencias.push("Conferir valor líquido");
  if (bruto === 0 || liquido === 0 || (liquido !== null && liquido > bruto))
    pendencias.push("Conferir valores fiscais");
  return {
    ambiente,
    chave_acesso: id.slice(3),
    numero: campo("numero"),
    prestador_documento: emitente,
    tomador_documento: tomador,
    tomador_nome: campo("tomaNome") || null,
    descricao_servico: campo("descricao") || null,
    emitida_em: dataFiscal(campo("emitida")),
    valor_bruto_centavos: bruto,
    valor_liquido_centavos: liquido,
    retencoes_centavos: retencoes,
    status: "pendente_validacao",
    versao_xml: versao,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    pendencias,
  };
}
module.exports = { lerNfseXml };
