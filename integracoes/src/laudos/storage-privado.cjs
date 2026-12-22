"use strict";

const { createHash } = require("node:crypto");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const EXT = Object.freeze({
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "audio/webm": "webm", "audio/mp4": "m4a", "audio/mpeg": "mp3",
  "audio/ogg": "ogg", "audio/wav": "wav",
});
const MAX = Object.freeze({ audio: 25 * 1024 * 1024, foto: 10 * 1024 * 1024 });
const caminhoValido = value => typeof value === "string" &&
  /^laudos\/v1\/[1-9][0-9]{0,18}\/[0-9a-f]{64}\.(jpg|png|webp|webm|m4a|mp3|ogg|wav)$/.test(value);

function assinaturaValida(bytes, mimeType) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return false;
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  if (mimeType === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (mimeType === "audio/webm") return bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  if (mimeType === "audio/mp4") return bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  if (mimeType === "audio/mpeg") return bytes.length >= 3 && (bytes.toString("ascii", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
  if (mimeType === "audio/ogg") return bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "OggS";
  if (mimeType === "audio/wav") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
  return false;
}

function validarArquivo({ bytes, mimeType }) {
  const tipo = mimeType?.startsWith("image/") ? "foto" : "audio";
  if (!Object.hasOwn(EXT, mimeType) || !Buffer.isBuffer(bytes) ||
      bytes.length < 1 || bytes.length > MAX[tipo] || !assinaturaValida(bytes, mimeType))
    throw new TypeError("Arquivo inválido ou formato não aceito");
  return { tipo, extensao: EXT[mimeType], sha256: sha256(bytes) };
}

async function criarStorageLaudos(bucket, projetoNumero) {
  if (!bucket || typeof bucket.name !== "string" || !/^salvateck-fiscal-[a-z0-9-]{1,45}[a-z0-9]$/.test(bucket.name) ||
      typeof projetoNumero !== "string" || !/^\d{6,20}$/.test(projetoNumero))
    throw new Error("Armazenamento privado de laudos não configurado");
  const [meta] = await bucket.getMetadata();
  if (String(meta.projectNumber) !== projetoNumero ||
      meta.iamConfiguration?.publicAccessPrevention !== "enforced" ||
      meta.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true)
    throw new Error("Armazenamento privado de laudos não atende aos requisitos de acesso");

  async function verificar(objeto, bytes, mimeType, digest, geracaoEsperada = null) {
    const [metadata] = await bucket.file(objeto).getMetadata();
    const geracao = String(metadata.generation || "");
    if (!/^[1-9][0-9]{0,29}$/.test(geracao) ||
        (geracaoEsperada && geracao !== geracaoEsperada) ||
        String(metadata.size) !== String(bytes.length) || metadata.contentType !== mimeType ||
        metadata.contentEncoding || metadata.metadata?.firebaseStorageDownloadTokens !== undefined)
      throw new Error("Objeto privado de laudo divergente");
    const [recebido] = await bucket.file(objeto, { generation: geracao }).download({ decompress: false });
    if (recebido.length !== bytes.length || sha256(recebido) !== digest)
      throw new Error("Integridade de anexo de laudo divergente");
    return geracao;
  }

  return {
    bucket: bucket.name,
    async guardar({ objeto, bytes, mimeType, digest }) {
      if (!caminhoValido(objeto) || !Object.hasOwn(EXT, mimeType) ||
          !Buffer.isBuffer(bytes) || sha256(bytes) !== digest || !assinaturaValida(bytes, mimeType))
        throw new Error("Anexo privado de laudo inválido");
      let criado = true;
      try {
        await bucket.file(objeto).save(bytes, {
          resumable: false,
          validation: "crc32c",
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: { contentType: mimeType, cacheControl: "private, no-store" },
        });
      } catch (error) {
        if (Number(error?.code) !== 412) throw error;
        criado = false;
      }
      const geracao = await verificar(objeto, bytes, mimeType, digest);
      return { geracao, criado };
    },
    async ler({ objeto, mimeType, digest, geracao, tamanhoBytes }) {
      if (!caminhoValido(objeto) || !Object.hasOwn(EXT, mimeType) ||
          typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest) ||
          typeof geracao !== "string" || !/^[1-9][0-9]{0,29}$/.test(geracao) ||
          !Number.isSafeInteger(tamanhoBytes) || tamanhoBytes < 1 || tamanhoBytes > MAX[mimeType.startsWith("image/") ? "foto" : "audio"])
        throw new Error("Referência privada de anexo inválida");
      const [metadata] = await bucket.file(objeto).getMetadata();
      if (String(metadata.generation) !== geracao || String(metadata.size) !== String(tamanhoBytes) ||
          metadata.contentType !== mimeType || metadata.contentEncoding ||
          metadata.metadata?.firebaseStorageDownloadTokens !== undefined)
        throw new Error("Objeto privado de laudo divergente");
      const [bytes] = await bucket.file(objeto, { generation: geracao }).download({ decompress: false });
      if (bytes.length !== tamanhoBytes || sha256(bytes) !== digest || !assinaturaValida(bytes, mimeType))
        throw new Error("Integridade do anexo de laudo divergente");
      return bytes;
    },
    async remover(objeto, geracao) {
      if (!caminhoValido(objeto) || typeof geracao !== "string" || !/^[1-9][0-9]{0,29}$/.test(geracao)) return;
      await bucket.file(objeto, { generation: geracao }).delete({ ifGenerationMatch: geracao, ignoreNotFound: true });
    },
  };
}

async function configurarStorageLaudos(env = process.env) {
  if (env.FIREBASE_AUTH_ENABLED !== "true" || env.FIREBASE_PROJECT_ID !== "salvateck-app" ||
      env.FIREBASE_STORAGE_EMULATOR_HOST || env.STORAGE_EMULATOR_HOST)
    throw new Error("Armazenamento de laudos desabilitado");
  const { getApp } = require("firebase-admin/app");
  const { getStorage } = require("firebase-admin/storage");
  return criarStorageLaudos(getStorage(getApp("salvateck-integracoes")).bucket(env.FISCAL_STORAGE_BUCKET), env.FISCAL_STORAGE_PROJECT_NUMBER);
}

module.exports = { criarStorageLaudos, configurarStorageLaudos, validarArquivo, MAX, sha256 };
