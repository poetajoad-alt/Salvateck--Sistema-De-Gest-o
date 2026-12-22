"use strict";
const { createHash } = require("node:crypto");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const MIME = { xml: "application/xml", pdf: "application/pdf" };
const MAX = { xml: 2 * 1024 * 1024, pdf: 10 * 1024 * 1024 };
const bucketValido = nome => typeof nome === "string" &&
  /^salvateck-fiscal-[a-z0-9-]{1,45}[a-z0-9]$/.test(nome);
const geracaoValida = v => typeof v === "string" && /^[1-9][0-9]{0,29}$/.test(v);

async function criarStoragePrivado(bucket, projetoNumero) {
  if (!bucketValido(bucket?.name) || typeof projetoNumero !== "string" ||
      !/^\d{6,20}$/.test(projetoNumero)) throw new Error("Bucket fiscal ou projeto não configurado");
  const [meta] = await bucket.getMetadata();
  if (String(meta.projectNumber) !== projetoNumero ||
      meta.iamConfiguration?.publicAccessPrevention !== "enforced" ||
      meta.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true)
    throw new Error("Bucket fiscal não atende aos requisitos de privacidade/projeto");

  async function verificar(d, geracaoEsperada) {
    const [m] = await bucket.file(d.objeto).getMetadata();
    const geracao = m.generation;
    if (!geracaoValida(geracao) || (geracaoEsperada && geracaoEsperada !== geracao) ||
        String(m.size) !== String(d.bytes.length) || m.contentType !== MIME[d.formato] ||
        m.contentEncoding || m.metadata?.firebaseStorageDownloadTokens !== undefined)
      throw new Error("Objeto fiscal divergente ou inseguro");
    const [bytes] = await bucket.file(d.objeto, { generation: geracao }).download();
    if (bytes.length !== d.bytes.length || sha256(bytes) !== d.sha256)
      throw new Error("Integridade do documento fiscal divergente");
    return geracao;
  }
  // Leitura baseada somente na referência persistida, conferida antes de responder.
  async function ler(d) {
    if (d?.bucket !== bucket.name || !Object.hasOwn(MIME, d.formato) ||
        !Number.isInteger(d.tamanhoBytes) || d.tamanhoBytes <= 0 || d.tamanhoBytes > MAX[d.formato] ||
        typeof d.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(d.sha256) ||
        !geracaoValida(d.geracao) ||
        typeof d.objeto !== "string" ||
        !/^fiscal\/v1\/(sandbox|producao)\/[0-9a-f]{64}\/(xml|pdf)-[0-9a-f]{64}\.(xml|pdf)$/.test(d.objeto) ||
        !d.objeto.endsWith("/" + d.formato + "-" + d.sha256 + "." + d.formato))
      throw new Error("Referência fiscal inválida");
    const [m] = await bucket.file(d.objeto).getMetadata();
    if (m.generation !== d.geracao || String(m.size) !== String(d.tamanhoBytes) ||
        m.contentType !== MIME[d.formato] || m.contentEncoding ||
        m.metadata?.firebaseStorageDownloadTokens !== undefined)
      throw new Error("Objeto fiscal divergente ou inseguro");
    // Limite explícito mesmo se um provedor devolver mais dados que o metadado.
    const stream = bucket.file(d.objeto, { generation: d.geracao }).createReadStream({ decompress: false, validation: "crc32c" });
    const partes = [];
    let total = 0;
    for await (const chunk of stream) {
      total += chunk.length;
      if (total > d.tamanhoBytes) throw new Error("Tamanho do documento divergente");
      partes.push(chunk);
    }
    const bytes = Buffer.concat(partes, total);
    if (total !== d.tamanhoBytes || sha256(bytes) !== d.sha256)
      throw new Error("Integridade do documento fiscal divergente");
    return bytes;
  }

  return {
    bucket: bucket.name,
    ler,
    async guardar(d, geracaoEsperada = null) {
      if (!Object.hasOwn(MIME, d?.formato) || !Buffer.isBuffer(d.bytes) ||
          d.bytes.length < 1 || d.bytes.length > MAX[d.formato] ||
          sha256(d.bytes) !== d.sha256 ||
          !/^fiscal\/v1\/(sandbox|producao)\/[0-9a-f]{64}\/(xml|pdf)-[0-9a-f]{64}\.(xml|pdf)$/.test(d.objeto) ||
          !d.objeto.endsWith("/" + d.formato + "-" + d.sha256 + "." + d.formato) ||
          (geracaoEsperada !== null && !geracaoValida(geracaoEsperada)))
        throw new Error("Documento fiscal inválido");
      // Se já existe referência, não recriar ou sobrescrever objeto perdido.
      if (geracaoEsperada !== null) return verificar(d, geracaoEsperada);
      try {
        await bucket.file(d.objeto).save(d.bytes, {
          resumable: false,
          validation: "crc32c",
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: { contentType: MIME[d.formato], cacheControl: "private, no-store" },
        });
      } catch (error) {
        if (Number(error?.code) !== 412) throw error;
        // Repetição após falha de confirmação: conferir objeto existente,
        // nunca sobrescrevê-lo nem confiar só no nome ou metadados.
      }
      return verificar(d, null);
    },
  };
}

async function configurarStoragePrivado(env = process.env) {
  if (env.FIREBASE_AUTH_ENABLED !== "true" || env.FIREBASE_PROJECT_ID !== "salvateck-app" ||
      env.FIREBASE_STORAGE_EMULATOR_HOST || env.STORAGE_EMULATOR_HOST ||
      !bucketValido(env.FISCAL_STORAGE_BUCKET))
    throw new Error("Storage fiscal desabilitado ou configuração inválida");
  const { getApp } = require("firebase-admin/app");
  const { getStorage } = require("firebase-admin/storage");
  const bucket = getStorage(getApp("salvateck-integracoes")).bucket(env.FISCAL_STORAGE_BUCKET);
  return criarStoragePrivado(bucket, env.FISCAL_STORAGE_PROJECT_NUMBER);
}
module.exports = { criarStoragePrivado, configurarStoragePrivado, sha256, MAX };
