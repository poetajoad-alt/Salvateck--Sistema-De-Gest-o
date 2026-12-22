"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { criarStoragePrivado, sha256 } = require("../src/fiscal/storage-privado.cjs");

function falsoBucket() {
  const objetos = new Map();
  const meta = { projectNumber: "123456789", iamConfiguration: {
    publicAccessPrevention: "enforced", uniformBucketLevelAccess: { enabled: true },
  }};
  const bucket = {
    name: "salvateck-fiscal-teste",
    async getMetadata() { return [meta]; },
    file(nome, opcoes = {}) {
      return {
        async save(bytes, opts) {
          assert.equal(opts.preconditionOpts.ifGenerationMatch, 0);
          assert.equal(opts.metadata.cacheControl, "private, no-store");
          if (objetos.has(nome)) throw Object.assign(new Error("existente"), { code: 412 });
          objetos.set(nome, { bytes: Buffer.from(bytes), m: {
            generation: "12345678901234567", size: String(bytes.length), contentType: opts.metadata.contentType,
          } });
        },
        async getMetadata() { return [objetos.get(nome).m]; },
        createReadStream(opts) {
          const obj = objetos.get(nome);
          assert.equal(opcoes.generation, obj.m.generation);
          assert.equal(opts.decompress, false);
          return Readable.from([obj.bytes]);
        },
        async download() {
          const obj = objetos.get(nome);
          assert.equal(opcoes.generation, obj.m.generation);
          return [obj.bytes];
        },
      };
    },
  };
  return { bucket, meta, objetos };
}
function doc() {
  const bytes = Buffer.from("conteudo ficticio");
  const hash = sha256(bytes);
  return { formato: "xml", bytes, sha256: hash,
    objeto: "fiscal/v1/sandbox/" + "a".repeat(64) + "/xml-" + hash + ".xml" };
}
test("Storage: bloqueia projeto incorreto, bucket padrão e acesso público/ACL", async () => {
  const { bucket, meta } = falsoBucket();
  await assert.rejects(criarStoragePrivado(bucket, "123456780"));
  meta.iamConfiguration.publicAccessPrevention = "inherited";
  await assert.rejects(criarStoragePrivado(bucket, "123456789"));
  meta.iamConfiguration.publicAccessPrevention = "enforced";
  meta.iamConfiguration.uniformBucketLevelAccess.enabled = false;
  await assert.rejects(criarStoragePrivado(bucket, "123456789"));
  meta.iamConfiguration.uniformBucketLevelAccess.enabled = true;
  bucket.name = "salvateck-app.appspot.com";
  await assert.rejects(criarStoragePrivado(bucket, "123456789"));
});
test("Storage: criação condicional, retomada idempotente e geração preservada", async () => {
  const { bucket, objetos } = falsoBucket();
  const storage = await criarStoragePrivado(bucket, "123456789");
  const d = doc();
  const geracao = await storage.guardar(d);
  assert.equal(geracao, "12345678901234567");
  assert.equal(await storage.guardar(d), geracao);
  assert.equal(await storage.guardar(d, geracao), geracao);
  assert.equal(objetos.size, 1);
  await assert.rejects(storage.guardar(d, "999"), /divergente/);
  const obj = objetos.get(d.objeto);
  obj.m.metadata = { firebaseStorageDownloadTokens: "token-ficticio" };
  await assert.rejects(storage.guardar(d), /inseguro/);
  delete obj.m.metadata;
  obj.bytes[0] ^= 1;
  await assert.rejects(storage.guardar(d), /Integridade/);
  objetos.delete(d.objeto);
  await assert.rejects(storage.guardar(d, geracao));
  assert.equal(objetos.size, 0);
});
test("Storage: rejeita caminho, hash e tamanho divergentes antes de gravar", async () => {
  const { bucket, objetos } = falsoBucket();
  const storage = await criarStoragePrivado(bucket, "123456789");
  const d = doc();
  await assert.rejects(storage.guardar({...d, objeto: "publico/teste.xml"}));
  await assert.rejects(storage.guardar({...d, sha256: "0".repeat(64)}));
  await assert.rejects(storage.guardar({...d, bytes: Buffer.alloc(2 * 1024 * 1024 + 1)}));
  assert.equal(objetos.size, 0);
});

test("Storage: leitura privada verifica referência, geração, conteúdo e tamanho antes de retornar", async () => {
  const { bucket, objetos } = falsoBucket();
  const storage = await criarStoragePrivado(bucket, "123456789");
  const d = doc();
  const geracao = await storage.guardar(d);
  const ref = { bucket: bucket.name, formato: d.formato, sha256: d.sha256,
    objeto: d.objeto, geracao, tamanhoBytes: d.bytes.length };
  assert.deepEqual(await storage.ler(ref), d.bytes);
  await assert.rejects(storage.ler({...ref, bucket:"outro-bucket"}));
  await assert.rejects(storage.ler({...ref, geracao:"999"}));
  await assert.rejects(storage.ler({...ref, objeto:"outra/pasta"}));
  await assert.rejects(storage.ler({...ref, tamanhoBytes:1}));
  const obj = objetos.get(d.objeto);
  obj.m.metadata = { firebaseStorageDownloadTokens: "ficticio" };
  await assert.rejects(storage.ler(ref), /inseguro/);
  delete obj.m.metadata;
  obj.m.contentEncoding = "gzip";
  await assert.rejects(storage.ler(ref), /inseguro/);
  delete obj.m.contentEncoding;
  obj.bytes = Buffer.concat([d.bytes, Buffer.from("extra")]);
  await assert.rejects(storage.ler(ref), /Tamanho/);
  obj.bytes = Buffer.from(d.bytes);
  obj.bytes[0] ^= 1;
  await assert.rejects(storage.ler(ref), /Integridade/);
  objetos.delete(d.objeto);
  await assert.rejects(storage.ler(ref));
});
