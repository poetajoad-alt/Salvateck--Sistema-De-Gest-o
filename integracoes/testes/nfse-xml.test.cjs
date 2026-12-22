"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lerNfseXml } = require("../src/fiscal/nfse-xml.cjs");

// XML sintético para testar extração; não representa NFS-e autorizada.
const contexto = { ambiente: "sandbox", prestadorDocumento: "00000000000000" };
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
<infNFSe Id="NFS${"1".repeat(50)}">
<nNFSe>000125</nNFSe><dhProc>2026-12-17T18:30:00-03:00</dhProc>
<emit><CNPJ>00000000000000</CNPJ></emit>
<valores><vTotalRet>75.09</vTotalRet><vLiq>924.92</vLiq></valores>
<DPS><infDPS><tpAmb>2</tpAmb><toma><CNPJ>11111111111111</CNPJ><xNome>Condomínio fictício</xNome></toma>
<serv><cServ><xDescServ>Manutenção &amp; vistoria</xDescServ></cServ></serv>
<valores><vServPrest><vServ>1000.01</vServ></vServPrest></valores>
</infDPS></DPS></infNFSe></NFSe>`;
test("extrai dados e centavos sem aprovar o documento", () => {
  const nota = lerNfseXml(xml, contexto);
  assert.equal(nota.chave_acesso, "1".repeat(50));
  assert.equal(nota.numero, "000125");
  assert.equal(nota.valor_bruto_centavos, 100001);
  assert.equal(nota.valor_liquido_centavos, 92492);
  assert.equal(nota.retencoes_centavos, 7509);
  assert.equal(nota.descricao_servico, "Manutenção & vistoria");
  assert.equal(nota.tomador_documento, "11111111111111");
  assert.equal(nota.status, "pendente_validacao");
  assert.match(nota.sha256, /^[a-f0-9]{64}$/);
});
test("não inventa valores ou tomador ausentes", () => {
  const nota = lerNfseXml(xml.replace("<vLiq>924.92</vLiq>", "").replace(/<toma>.*?<\/toma>/s, ""), contexto);
  assert.equal(nota.valor_liquido_centavos, null);
  assert.equal(nota.tomador_documento, null);
  assert.ok(nota.pendencias.length >= 2);
});
test("rejeita DTD, XML malformado, namespace incorreto e DPS isolada", () => {
  for (const invalido of [
    xml.replace("<NFSe ", '<!DOCTYPE NFSe [<!ENTITY x SYSTEM "file:///tmp/teste">]><NFSe '),
    xml.replace("</NFSe>", ""),
    xml.replace("http://www.sped.fazenda.gov.br/nfse", "urn:outro"),
    '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse"/>',
  ]) assert.throws(() => lerNfseXml(invalido, contexto));
});
test("rejeita contexto divergente, data inválida e campos duplicados", () => {
  assert.throws(() => lerNfseXml(xml, { ...contexto, ambiente: "producao" }));
  assert.throws(() => lerNfseXml(xml, { ...contexto, prestadorDocumento: "22222222222222" }));
  for (const invalido of [
    xml.replace("<nNFSe>000125</nNFSe>", "<nNFSe>1</nNFSe><nNFSe>2</nNFSe>"),
    xml.replace("<vServ>1000.01</vServ>", "<vServ>1.001</vServ>"),
    xml.replace("2026-12-17", "2026-02-30"),
    xml.replace("<vLiq>924.92</vLiq>", "<vLiq><x>924.92</x></vLiq>"),
  ]) assert.throws(() => lerNfseXml(invalido, contexto));
});
test("rejeita arquivo grande e versão desconhecida", () => {
  assert.throws(() => lerNfseXml(Buffer.alloc(2 * 1024 * 1024 + 1), contexto));
  assert.throws(() => lerNfseXml(xml.replace('versao="1.01"', 'versao="9.99"'), contexto));
});
