"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { criarPool } = require("../src/database.cjs");
const { migrar, verificarMigracoes } = require("../src/migrations.cjs");

test("PostgreSQL: migrations concorrentes e inbox sem eventos duplicados", async () => {
  // Proteção: este teste insere dados fictícios somente em banco descartável.
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const pool = criarPool();
  try {
    const resultados = await Promise.all([migrar(pool), migrar(pool)]);
    assert.ok(resultados.every(n => n >= 0));
    assert.equal(await migrar(pool), 0);
    assert.equal(await verificarMigracoes(pool), true);
    const schemas = await pool.query("SELECT nspname FROM pg_namespace WHERE nspname IN ('fiscal', 'cobrancas', 'integracao') ORDER BY nspname");
    assert.deepEqual(schemas.rows.map(r => r.nspname), ['cobrancas', 'fiscal', 'integracao']);
    const id = "teste-" + require("node:crypto").randomUUID();
    const sql = `INSERT INTO integracao.eventos (provedor, ambiente, evento_externo_id, tipo, payload)
      VALUES ('sicoob', 'sandbox', $1, 'EVENTO_FICTICIO', '{}'::jsonb)`;
    await pool.query(sql, [id]);
    try {
      await assert.rejects(pool.query(sql, [id]), { code: "23505" });
      await pool.query(sql.replace("'sicoob'", "'asaas'"), [id]);
      await assert.rejects(pool.query(sql.replace("'sicoob'", "'asaas'"), [id]), { code: "23505" });
      await assert.rejects(pool.query(sql.replace("'sicoob'", "'desconhecido'"), [id]), { code: "23514" });
      await pool.query(sql.replace("'sicoob'", "'nfse'"), [id]);
    } finally {
      await pool.query("DELETE FROM integracao.eventos WHERE provedor IN ('sicoob', 'nfse', 'asaas') AND ambiente='sandbox' AND evento_externo_id=$1", [id]);
    }
  } finally { await pool.end(); }
});

test("PostgreSQL: integridade fiscal e bancária", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const pool = criarPool();
  let client;
  try {
    await migrar(pool);
    client = await pool.connect();
    await client.query("BEGIN");
    const uuid = require("node:crypto").randomUUID;
    const chave = "teste-" + uuid();
    async function rejeitar(sql, params, code) {
      await client.query("SAVEPOINT tentativa");
      try { await assert.rejects(client.query(sql, params), { code }); }
      finally { await client.query("ROLLBACK TO SAVEPOINT tentativa"); await client.query("RELEASE SAVEPOINT tentativa"); }
    }
    const notaSql = `INSERT INTO fiscal.notas_fiscais
      (ambiente,chave_acesso,numero,prestador_documento,emitida_em,valor_bruto_centavos,origem)
      VALUES ($1,$2,'TESTE','FICTICIO',now(),60000,'xml') RETURNING id`;
    const nota = (await client.query(notaSql, ["sandbox", chave])).rows[0].id;
    await rejeitar(notaSql, ["sandbox", chave], "23505");
    await client.query(notaSql, ["producao", chave]);
    const cobrancaSql = `INSERT INTO cobrancas.cobrancas
      (ambiente,nota_fiscal_id,pagador_documento,pagador_nome,descricao,valor_total_centavos,quantidade_parcelas,criado_por_uid)
      VALUES ($1,$2,'FICTICIO','Teste','Teste',60000,$3,'teste') RETURNING id`;
    await rejeitar(cobrancaSql, ["producao", nota, 2], "23503");
    await rejeitar(cobrancaSql, ["sandbox", nota, 7], "23514");
    const cobranca = (await client.query(cobrancaSql, ["sandbox", nota, 2])).rows[0].id;
    await rejeitar(cobrancaSql, ["sandbox", nota, 2], "23505");
    const parcelaSql = `INSERT INTO cobrancas.parcelas
      (cobranca_id,ambiente,numero,valor_centavos,vencimento)
      VALUES ($1,'sandbox',$2,$3,$4) RETURNING id`;
    const parcela = (await client.query(parcelaSql, [cobranca, 1, 30000, "2027-01-10"])).rows[0].id;
    const outra = (await client.query(parcelaSql, [cobranca, 2, 30000, "2027-02-10"])).rows[0].id;
    await rejeitar(parcelaSql, [cobranca, 1, 30000, "2027-03-10"], "23505");
    await rejeitar(parcelaSql, [cobranca, 3, -1, "2027-03-10"], "23514");
    const boletoSql = `INSERT INTO cobrancas.boletos
      (parcela_id,ambiente,conta_ref,referencia_interna)
      VALUES ($1,'sandbox','conta-teste',$2) RETURNING id`;
    const boleto = (await client.query(boletoSql, [parcela, uuid()])).rows[0].id;
    await rejeitar("UPDATE cobrancas.cobrancas SET metodo_pagamento='pix' WHERE id=$1",[cobranca],"23514");
    await client.query("UPDATE cobrancas.cobrancas SET metodo_pagamento='boleto_parcelado' WHERE id=$1",[cobranca]);
    await client.query("UPDATE cobrancas.boletos SET provedor='asaas' WHERE id=$1",[boleto]);
    await rejeitar("UPDATE cobrancas.boletos SET provedor='invalido' WHERE id=$1",[boleto],"23514");
    await rejeitar(boletoSql, [parcela, uuid()], "23505");
    const pagamentoSql = `INSERT INTO cobrancas.pagamentos
      (parcela_id,boleto_id,ambiente,origem,conta_ref,referencia_externa,natureza,valor_bruto_centavos,ocorrido_em)
      VALUES ($1,$2,'sandbox','sicoob','conta-teste',$3,'recebimento',30000,now())`;
    const referencia = uuid();
    await rejeitar(pagamentoSql, [outra, boleto, referencia], "23503");
    await client.query(pagamentoSql, [parcela, boleto, referencia]);
    await rejeitar(pagamentoSql, [parcela, boleto, referencia], "23505");
  } finally {
    try { if (client) await client.query("ROLLBACK"); }
    finally { if (client) client.release(); await pool.end(); }
  }
});

test("PostgreSQL: importação XML concorrente, repetição e conflito sem sobrescrever nota", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const { importarXml } = require("../src/fiscal/importar-xml.cjs");
  const { randomInt } = require("node:crypto");
  const chave = Array.from({length: 50}, () => String(randomInt(10))).join("");
  const contexto = { ambiente: "sandbox", prestadorDocumento: "00000000000000" };
  const xml = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
    <infNFSe Id="NFS${chave}">
      <nNFSe>125</nNFSe><dhProc>2026-12-17T18:30:00-03:00</dhProc>
      <emit><CNPJ>00000000000000</CNPJ></emit>
      <valores><vLiq>900.00</vLiq></valores>
      <DPS><infDPS><tpAmb>2</tpAmb>
        <toma><CNPJ>11111111111111</CNPJ><xNome>Teste fictício</xNome></toma>
        <serv><cServ><xDescServ>Teste</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>1000.00</vServ></vServPrest></valores>
      </infDPS></DPS>
    </infNFSe></NFSe>`;
  const pool = criarPool();
  try {
    await migrar(pool);
    const resultados = await Promise.all([importarXml(pool, xml, contexto), importarXml(pool, xml, contexto)]);
    assert.deepEqual(resultados.map(r => r.resultado).sort(), ["importada", "ja_importada"]);
    const id = resultados[0].notaId;
    assert.equal(resultados[1].notaId, id);
    assert.equal(resultados[0].status, "pendente_validacao");
    // Simula decisão fiscal posterior: reimportação nunca reativa nota cancelada.
    await pool.query("UPDATE fiscal.notas_fiscais SET status='cancelada' WHERE id=$1", [id]);
    const repetida = await importarXml(pool, xml, contexto);
    assert.equal(repetida.status, "cancelada");
    const alterado = xml.replace("900.00", "800.00");
    for (let i = 0; i < 2; i++) {
      const conflito = await importarXml(pool, alterado, contexto);
      assert.equal(conflito.resultado, "conflito");
      assert.equal(conflito.requerRevisao, true);
      assert.equal(conflito.status, "cancelada");
    }
    const { rows } = await pool.query("SELECT valor_liquido_centavos, status FROM fiscal.notas_fiscais WHERE id=$1", [id]);
    assert.equal(rows[0].valor_liquido_centavos, "90000");
    assert.equal(rows[0].status, "cancelada");
    const divergencias = await pool.query("SELECT count(*) AS total FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=$1", [id]);
    assert.equal(divergencias.rows[0].total, "1");
    await assert.rejects(importarXml(pool, xml, {...contexto, ambiente:"producao"}));
    await assert.rejects(importarXml(pool, xml, {...contexto, prestadorDocumento:"22222222222222"}));
  } finally {
    try {
      await pool.query(`DELETE FROM fiscal.conflitos_importacao WHERE nota_fiscal_id IN
        (SELECT id FROM fiscal.notas_fiscais WHERE ambiente='sandbox' AND chave_acesso=$1)`, [chave]);
      await pool.query("DELETE FROM fiscal.notas_fiscais WHERE ambiente='sandbox' AND chave_acesso=$1", [chave]);
    } finally { await pool.end(); }
  }
});

test("PostgreSQL: arquivamento privado e retomada sem duplicar nem substituir", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const { importarXml } = require("../src/fiscal/importar-xml.cjs");
  const { arquivarDocumentos } = require("../src/fiscal/arquivar-documentos.cjs");
  const { randomInt } = require("node:crypto");
  const chave = Array.from({length: 50}, () => String(randomInt(10))).join("");
  const contexto = { ambiente: "sandbox", prestadorDocumento: "00000000000000" };
  const xml = Buffer.from(`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
    <infNFSe Id="NFS${chave}">
      <nNFSe>125</nNFSe><dhProc>2026-12-17T18:30:00-03:00</dhProc>
      <emit><CNPJ>00000000000000</CNPJ></emit>
      <valores><vLiq>100.00</vLiq></valores>
      <DPS><infDPS><tpAmb>2</tpAmb>
        <toma><CNPJ>11111111111111</CNPJ><xNome>Teste fictício</xNome></toma>
        <serv><cServ><xDescServ>Teste</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>100.00</vServ></vServPrest></valores>
      </infDPS></DPS>
    </infNFSe></NFSe>`);
  const pdf = Buffer.from("%PDF-1.4\nFICTICIO\n%%EOF");
  const objetos = new Map();
  let falharPdf = true, chamadas = 0;
  const storage = {
    bucket: "salvateck-fiscal-teste",
    async guardar(d, geracaoEsperada) {
      chamadas++;
      if (d.formato === "pdf" && falharPdf) throw new Error("falha de upload simulada");
      if (geracaoEsperada) assert.equal(objetos.get(d.objeto), geracaoEsperada);
      objetos.set(d.objeto, "12345678901234567");
      return objetos.get(d.objeto);
    },
  };
  const pool = criarPool();
  let id;
  try {
    await migrar(pool);
    id = (await importarXml(pool, xml, contexto)).notaId;
    const dados = { notaId: id, xml, pdf, pdfConferido: true };
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, pdfConferido: false}, contexto));
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, xml: Buffer.from(xml.toString().replace("100.00", "80.00"))}, contexto));
    assert.equal(chamadas, 0);
    await assert.rejects(arquivarDocumentos(pool, storage, dados, contexto), /falha de upload/);
    const total = async () => (await pool.query(
      "SELECT count(*) AS n FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1", [id])).rows[0].n;
    assert.equal(await total(), "0");
    assert.equal(objetos.size, 1);
    falharPdf = false;
    const [a, b] = await Promise.all([
      arquivarDocumentos(pool, storage, dados, contexto),
      arquivarDocumentos(pool, storage, dados, contexto),
    ]);
    assert.equal(a.status, "pendente_validacao");
    assert.equal(b.status, "pendente_validacao");
    assert.deepEqual([a.documentos[0].resultado, b.documentos[0].resultado].sort(), ["arquivado", "ja_arquivado"]);
    assert.equal(objetos.size, 2);
    assert.equal(await total(), "2");
    const antes = chamadas;
    await assert.rejects(arquivarDocumentos(pool, storage, {...dados, pdf: Buffer.from("%PDF-1.4\nOUTRO")}, contexto), /diferente/);
    assert.equal(chamadas, antes);
    const docs = (await pool.query(
      "SELECT formato, tamanho_bytes, geracao FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1 ORDER BY formato", [id])).rows;
    assert.deepEqual(docs.map(d => d.tamanho_bytes), [String(pdf.length), String(xml.length)]);
    assert.ok(docs.every(d => d.geracao === "12345678901234567"));
  } finally {
    try {
      if (id) {
        await pool.query("DELETE FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=$1", [id]);
        await pool.query("DELETE FROM fiscal.notas_fiscais WHERE id=$1", [id]);
      }
    } finally { await pool.end(); }
  }
});

test("PostgreSQL: consultas fiscais isolam prestador/ambiente, filtram datas e leem referências privadas", async () => {
  assert.equal(process.env.PGDATABASE, "salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB, "1");
  const { criarConsultasFiscais } = require("../src/fiscal/consultas.cjs");
  const { sha256 } = require("../src/fiscal/storage-privado.cjs");
  const { randomInt } = require("node:crypto");
  const pool = criarPool();
  const ids = [];
  const contexto = { ambiente:"sandbox", prestadorDocumento:"88888888888888" };
  const bytes = Buffer.from("arquivo ficticio");
  const hash = sha256(bytes);
  let chamadasStorage = 0;
  async function inserir(ambiente, prestador, numero, data, status) {
    const chave = Array.from({ length:50 }, () => String(randomInt(10))).join("");
    const {rows} = await pool.query(`INSERT INTO fiscal.notas_fiscais
      (ambiente,chave_acesso,numero,prestador_documento,tomador_documento,tomador_nome,descricao_servico,
       emitida_em,valor_bruto_centavos,valor_liquido_centavos,status,origem,xml_sha256,versao_xml,cliente_firebase_id,condominio_firebase_id)
      VALUES ($1,$2,$3,$4,'11111111111111','Ficticio','Teste',$5,10000,10000,$6,'xml',$7,'1.01','cliente-ficticio','condominio-ficticio')
      RETURNING id`, [ambiente,chave,numero,prestador,data,status,hash]);
    ids.push(rows[0].id);
    return {id:rows[0].id,chave};
  }
  try {
    await migrar(pool);
    const antiga = await inserir("sandbox",contexto.prestadorDocumento,"100","2026-12-01T02:59:59Z","valida");
    const inicio = await inserir("sandbox",contexto.prestadorDocumento,"101","2026-12-01T03:00:00Z","valida");
    const fim = await inserir("sandbox",contexto.prestadorDocumento,"102","2026-12-02T02:59:59Z","pendente_validacao");
    const proxima = await inserir("sandbox",contexto.prestadorDocumento,"103","2026-12-02T03:00:00Z","valida");
    const outraIdentidade = await inserir("sandbox","77777777777777","104","2026-12-01T12:00:00Z","valida");
    const outroAmbiente = await inserir("producao",contexto.prestadorDocumento,"105","2026-12-01T12:00:00Z","valida");
    const objeto = "fiscal/v1/sandbox/" + sha256(fim.chave) + "/xml-" + hash + ".xml";
    await pool.query(`INSERT INTO fiscal.documentos_fiscais
      (nota_fiscal_id,formato,bucket,objeto_privado,sha256,tamanho_bytes,geracao)
      VALUES ($1,'xml','salvateck-fiscal-teste',$2,$3,$4,'123456789')`,[fim.id,objeto,hash,bytes.length]);
    await pool.query("INSERT INTO fiscal.conflitos_importacao (nota_fiscal_id,sha256_recebido) VALUES ($1,$2)",[fim.id,"a".repeat(64)]);
    const consultas = criarConsultasFiscais({
      pool, contexto, obterStorage:async () => ({ler:async ref => {
        chamadasStorage++;
        assert.deepEqual(ref,{bucket:"salvateck-fiscal-teste",formato:"xml",objeto,sha256:hash,geracao:"123456789",tamanhoBytes:bytes.length});
        return bytes;
      }}),
    });
    const todas = await consultas.listar();
    assert.deepEqual(todas.itens.map(n=>n.id),[proxima.id,fim.id,inicio.id,antiga.id]);
    const periodo = "de=2026-12-01&ate=2026-12-01";
    const primeira = await consultas.listar(periodo+"&limite=1");
    assert.deepEqual(primeira.itens.map(n=>n.id),[fim.id]);
    assert.equal(primeira.temMais,true);
    const segunda = await consultas.listar(periodo+"&limite=1&pagina=2");
    assert.deepEqual(segunda.itens.map(n=>n.id),[inicio.id]);
    assert.equal(segunda.temMais,false);
    const filtrada = await consultas.listar(periodo+"&status=valida&clienteId=cliente-ficticio&condominioId=condominio-ficticio&tomadorDocumento=11111111111111&numero=101");
    assert.deepEqual(filtrada.itens.map(n=>n.id),[inicio.id]);
    assert.deepEqual((await consultas.listar("clienteId=nao-existe")).itens,[]);
    const nota = await consultas.detalhar(fim.id);
    assert.equal(nota.status,"pendente_validacao");
    assert.equal(nota.possuiConflito,true);
    assert.equal(nota.valorBrutoCentavos,"10000");
    assert.deepEqual(nota.documentos,[{formato:"xml",tamanhoBytes:bytes.length}]);
    const json = JSON.stringify(nota);
    for (const oculto of [objeto,hash,"salvateck-fiscal-teste","123456789"]) assert.equal(json.includes(oculto),false);
    for (const id of [outraIdentidade.id,outroAmbiente.id]) {
      assert.equal(await consultas.detalhar(id),null);
      assert.equal(await consultas.baixar(id,"xml"),null);
    }
    assert.equal(await consultas.baixar(fim.id,"pdf"),null);
    assert.equal(chamadasStorage,0);
    assert.deepEqual(await consultas.baixar(fim.id,"xml"),bytes);
    assert.equal(chamadasStorage,1);
    await pool.query("UPDATE fiscal.documentos_fiscais SET objeto_privado='outra/pasta' WHERE nota_fiscal_id=$1",[fim.id]);
    await assert.rejects(consultas.baixar(fim.id,"xml"),{statusCode:503});
    assert.equal(chamadasStorage,1);
    assert.equal((await consultas.detalhar(fim.id)).status,"pendente_validacao");
  } finally {
    try {
      await pool.query("DELETE FROM fiscal.conflitos_importacao WHERE nota_fiscal_id=ANY($1::bigint[])",[ids]);
      await pool.query("DELETE FROM fiscal.documentos_fiscais WHERE nota_fiscal_id=ANY($1::bigint[])",[ids]);
      await pool.query("DELETE FROM fiscal.notas_fiscais WHERE id=ANY($1::bigint[])",[ids]);
    } finally { await pool.end(); }
  }
});

test("PostgreSQL: rascunho transacional, escopo, valor e concorrência", async () => {
  assert.equal(process.env.PGDATABASE,"salvateck_integracoes_test");
  assert.equal(process.env.SALVATECK_TEST_DB,"1");
  const { criarRascunhos }=require("../src/cobrancas/rascunhos.cjs");
  const pool=criarPool();
  let id;
  try {
    await migrar(pool);
    const {rows}=await pool.query(`INSERT INTO fiscal.notas_fiscais
      (ambiente,chave_acesso,numero,prestador_documento,tomador_documento,tomador_nome,descricao_servico,emitida_em,valor_bruto_centavos,valor_liquido_centavos,origem)
      VALUES ('sandbox',$1,'123','88888888888888','11111111111111','Ficticio','Teste',now(),10000,10000,'xml') RETURNING id`,[require("node:crypto").randomUUID()]);
    id=rows[0].id;
    const contexto={ambiente:"sandbox",prestadorDocumento:"88888888888888"};
    const svc=criarRascunhos(pool,contexto);
    const d={notaId:id,metodo:"pix",totalCentavos:10000,parcelas:[{valorCentavos:10000,vencimento:"2027-01-10"}]};
    await assert.rejects(criarRascunhos(pool,{...contexto,ambiente:"producao"}).criar(d,"teste"),{statusCode:404});
    await assert.rejects(criarRascunhos(pool,{...contexto,prestadorDocumento:"77777777777777"}).criar(d,"teste"),{statusCode:404});
    await assert.rejects(svc.criar({...d,totalCentavos:9000,parcelas:[{valorCentavos:9000,vencimento:"2027-01-10"}]},"teste"),{statusCode:409,message:"valor_divergente"});
    await pool.query("UPDATE fiscal.notas_fiscais SET status='cancelada' WHERE id=$1",[id]);
    await assert.rejects(svc.criar(d,"teste"),{statusCode:409,message:"nota_inelegivel"});
    await pool.query("UPDATE fiscal.notas_fiscais SET status='pendente_validacao' WHERE id=$1",[id]);
    const resultados=await Promise.allSettled([svc.criar(d,"teste"),svc.criar(d,"teste")]);
    assert.equal(resultados.filter(r=>r.status==="fulfilled").length,1);
    assert.equal(resultados.find(r=>r.status==="rejected").reason.message,"cobranca_existente");
    const r=resultados.find(r=>r.status==="fulfilled").value;
    assert.equal(r.status,"rascunho"); assert.equal(r.aprovacaoDisponivel,false);
    const p=await pool.query("SELECT valor_centavos,status FROM cobrancas.parcelas WHERE cobranca_id=$1",[r.id]);
    assert.deepEqual(p.rows,[{valor_centavos:"10000",status:"planejada"}]);
    const consulta=await svc.consultar(id);
    assert.equal(consulta.itens.length,1);
    assert.equal(consulta.itens[0].id,r.id);
    assert.equal(consulta.itens[0].totalCentavos,"10000");
    assert.equal(consulta.itens[0].statusFiscal,"pendente_validacao");
    assert.equal(consulta.itens[0].aprovacaoDisponivel,false);
    assert.deepEqual(consulta.itens[0].parcelas,[{numero:1,valorCentavos:"10000",vencimento:"2027-01-10",status:"planejada"}]);
    assert.deepEqual(await criarRascunhos(pool,{...contexto,ambiente:"producao"}).consultar(id),{itens:[]});
    assert.deepEqual(await criarRascunhos(pool,{...contexto,prestadorDocumento:"77777777777777"}).consultar(id),{itens:[]});
    await assert.rejects(svc.consultar("abc"),{statusCode:400});
    assert.equal(r.versao,1);
    const ed={versao:1,metodo:"boleto_parcelado",totalCentavos:10000,parcelas:[
      {valorCentavos:4000,vencimento:"2027-01-10"},{valorCentavos:6000,vencimento:"2027-02-10"}]};
    await assert.rejects(criarRascunhos(pool,{...contexto,ambiente:"producao"}).editar(r.id,ed,"teste"),{statusCode:404});
    await assert.rejects(svc.editar(r.id,{...ed,totalCentavos:9000},"teste"),{statusCode:400});
    await assert.rejects(svc.cancelar(r.id,{versao:1,motivo:" "},"teste"),{statusCode:400});
    // Falha injetada somente na conexão do serviço, depois das alterações SQL.
    const poolFalha={connect:async()=>{
      const client=await pool.connect();
      return {query:async(sql,args)=>{
        if(sql.includes("INSERT INTO cobrancas.historico")) throw new Error("falha de auditoria simulada");
        return client.query(sql,args);
      },release:()=>client.release()};
    }};
    const antes=(await svc.consultar(id)).itens[0];
    await assert.rejects(criarRascunhos(poolFalha,contexto).editar(r.id,ed,"teste"),/falha de auditoria simulada/);
    await assert.rejects(criarRascunhos(poolFalha,contexto).cancelar(r.id,{versao:1,motivo:"Teste"},"teste"),/falha de auditoria simulada/);
    assert.deepEqual((await svc.consultar(id)).itens[0],antes);
    assert.equal((await pool.query("SELECT count(*) AS n FROM cobrancas.historico WHERE cobranca_id=$1",[r.id])).rows[0].n,"0");
    const parcela=(await pool.query("SELECT id FROM cobrancas.parcelas WHERE cobranca_id=$1",[r.id])).rows[0].id;
    const uuid=require("node:crypto").randomUUID;
    async function bloqueado(){
      await assert.rejects(svc.editar(r.id,ed,"teste"),{statusCode:409,message:"cobranca_com_vinculos"});
      await assert.rejects(svc.cancelar(r.id,{versao:1,motivo:"Teste"},"teste"),{statusCode:409,message:"cobranca_com_vinculos"});
      assert.deepEqual((await svc.consultar(id)).itens[0],antes);
    }
    await pool.query("INSERT INTO cobrancas.boletos(parcela_id,ambiente,conta_ref,referencia_interna) VALUES($1,'sandbox','teste',$2)",[parcela,uuid()]);
    try {await bloqueado();} finally {await pool.query("DELETE FROM cobrancas.boletos WHERE parcela_id=$1",[parcela]);}
    await pool.query("INSERT INTO cobrancas.pix(parcela_id,ambiente,provedor,conta_ref,referencia_interna,status) VALUES($1,'sandbox','asaas','teste',$2,'solicitado')",[parcela,uuid()]);
    try {await bloqueado();} finally {await pool.query("DELETE FROM cobrancas.pix WHERE parcela_id=$1",[parcela]);}
    await pool.query("INSERT INTO cobrancas.pagamentos(parcela_id,ambiente,origem,conta_ref,referencia_externa,natureza,valor_bruto_centavos,ocorrido_em) VALUES($1,'sandbox','manual','teste',$2,'recebimento',10000,now())",[parcela,uuid()]);
    try {await bloqueado();} finally {await pool.query("DELETE FROM cobrancas.pagamentos WHERE parcela_id=$1",[parcela]);}
    await pool.query("UPDATE cobrancas.parcelas SET financeiro_firebase_id='teste' WHERE id=$1",[parcela]);
    try {await bloqueado();} finally {await pool.query("UPDATE cobrancas.parcelas SET financeiro_firebase_id=NULL WHERE id=$1",[parcela]);}
    await pool.query("UPDATE cobrancas.cobrancas SET status='aprovada' WHERE id=$1",[r.id]);
    try {
      await assert.rejects(svc.editar(r.id,ed,"teste"),{statusCode:409,message:"cobranca_nao_editavel"});
      await assert.rejects(svc.cancelar(r.id,{versao:1,motivo:"Teste"},"teste"),{statusCode:409,message:"cobranca_nao_editavel"});
    } finally {await pool.query("UPDATE cobrancas.cobrancas SET status='rascunho' WHERE id=$1",[r.id]);}
    const concorrentes=await Promise.allSettled([svc.editar(r.id,ed,"editor"),svc.editar(r.id,ed,"editor")]);
    assert.equal(concorrentes.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(concorrentes.find(x=>x.status==="rejected").reason.message,"versao_divergente");
    const editada=(await svc.consultar(id)).itens[0];
    assert.equal(editada.versao,2);
    assert.deepEqual(editada.parcelas.map(x=>x.valorCentavos),["4000","6000"]);
    await assert.rejects(svc.cancelar(r.id,{versao:1,motivo:"Teste"},"teste"),{statusCode:409,message:"versao_divergente"});
    const cancelada=await svc.cancelar(r.id,{versao:2,motivo:"Teste"},"cancelador");
    assert.equal(cancelada.versao,3);
    assert.equal(cancelada.status,"cancelada");
    assert.ok(cancelada.parcelas.every(x=>x.status==="cancelada"));
    await assert.rejects(svc.editar(r.id,{...ed,versao:3},"teste"),{statusCode:409});
    const auditoria=(await pool.query("SELECT * FROM cobrancas.historico WHERE cobranca_id=$1 ORDER BY versao_nova",[r.id])).rows;
    assert.equal(auditoria.length,2);
    assert.deepEqual(auditoria.map(x=>[x.acao,x.versao_anterior,x.versao_nova,x.responsavel_uid]),[
      ["edicao",1,2,"editor"],["cancelamento",2,3,"cancelador"]]);
    assert.deepEqual(auditoria[0].posterior,auditoria[1].anterior);
    assert.equal(auditoria[1].motivo,"Teste");
    const novo=await svc.criar(d,"teste");
    const historico=await svc.consultar(id);
    const list=await svc.listar("busca=123&status=cancelada&metodo=boleto_parcelado&de=2027-02-10&ate=2027-02-10");
    assert.ok(list.itens.some(x=>x.id===r.id&&x.parcelas.length===2&&x.totalCentavos==="10000"));
    assert.ok(!list.itens.some(x=>x.id===novo.id));
    for(const ctx of [{...contexto,ambiente:"producao"},{...contexto,prestadorDocumento:"77777777777777"}]) {
      assert.ok(!(await criarRascunhos(pool,ctx).listar("busca=123")).itens.some(x=>x.id===r.id||x.id===novo.id));
    }
    assert.ok(!(await svc.listar("de=2027-02-11&ate=2027-02-12")).itens.some(x=>x.id===r.id));
    await pool.query("UPDATE fiscal.notas_fiscais SET status='cancelada' WHERE id=$1",[id]);
    await assert.rejects(svc.editar(novo.id,ed,"teste"),{statusCode:409,message:"nota_inelegivel"});
    assert.equal((await svc.cancelar(novo.id,{versao:1,motivo:"Nota cancelada"},"teste")).status,"cancelada");
    assert.deepEqual(historico.itens.map(x=>[x.id,x.status]),[[novo.id,"rascunho"],[r.id,"cancelada"]]);
  } finally {
    try { if(id) {
      await pool.query("DELETE FROM cobrancas.historico WHERE cobranca_id IN (SELECT id FROM cobrancas.cobrancas WHERE nota_fiscal_id=$1)",[id]);
      await pool.query("DELETE FROM cobrancas.parcelas WHERE cobranca_id IN (SELECT id FROM cobrancas.cobrancas WHERE nota_fiscal_id=$1)",[id]);
      await pool.query("DELETE FROM cobrancas.cobrancas WHERE nota_fiscal_id=$1",[id]);
      await pool.query("DELETE FROM fiscal.notas_fiscais WHERE id=$1",[id]);
    }} finally {await pool.end();}
  }
});
