/* eslint-disable max-len */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dados = require("./recibos-dados");
function ambiente() {
  const records = new Map([["contadores/recibos", {ultimoNumero: 59}], ["ordens/os1", {status:"agendada",codigo:"OS-1",clienteUid:"c1"}], ["ordens/os2", {status:"cancelada"}]]);
  const pdfs = new Map();
  const snap = (k) => ({exists: records.has(k), data: () => records.get(k)});
  const db = {
    collection: (c) => ({doc: (id) => {
      assert.ok(id, "ID vazio jamais deve alcançar Firestore");
      const k=c+"/"+id; return {k,get:async()=>snap(k)};
    }}),
    runTransaction: async (cb) => {
      const writes=[];
      const tx={get:async(r)=>snap(r.k),create:(r,d)=>writes.push(()=>{assert.ok(!records.has(r.k));records.set(r.k,d);}),
        update:(r,d)=>writes.push(()=>records.set(r.k,{...records.get(r.k),...d})),delete:(r)=>writes.push(()=>records.delete(r.k))};
      const result=await cb(tx);writes.forEach((w)=>w());return result;
    },
  };
  class HttpsError extends Error { constructor(code,message){super(message);this.code=code;} }
  const storage={bucket:()=>({file:(k)=>({save:async(b)=>{if(pdfs.has(k))throw Object.assign(new Error("exists"),{code:412});pdfs.set(k,b);},download:async()=>[pdfs.get(k)]})})};
  const mod={exports:{}};
  const imports={"firebase-functions/v2/https":{onCall:(_o,fn)=>fn,HttpsError},"firebase-admin/firestore":{getFirestore:()=>db,FieldValue:{serverTimestamp:()=>0}},"firebase-admin/storage":{getStorage:()=>storage},"./recibos-dados":dados,"./recibos-pdf":{criarPdf:require("./recibos-pdf").criarPdf}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"recibos.js"),"utf8"),{module:mod,require:(n)=>imports[n]});
  const functions=mod.exports.criarFuncoesRecibos(async(uid)=>{if(uid!=="admin")throw new HttpsError("permission-denied","Sem acesso");});
  return {functions,records,pdfs};
}
test("emissão avulsa e vinculada compartilham contador e preservam regras", async()=>{
  const {functions,records,pdfs}=ambiente();
  const base={ordemId:"",financeiroId:"",avulso:true,chave:"12345678-1234-4123-8123-123456789abc",
    pagador:{tipo:"outro",nome:"Pagador teste",documento:"52998224725"},valorCentavos:15000,referenteA:"Manutenção teste",formaPagamento:"pix",dataPagamento:dados.hoje(),confirmado:true};
  const emit=(data,uid="admin")=>functions.emitirRecibo({auth:{uid},data});
  const first=await emit(base);
  assert.equal(first.numero,60);
  const r=records.get("recibos/"+first.reciboId);
  assert.equal(r.ordemId,"");assert.equal(r.clienteUid,"");assert.equal(r.condominioId,"");assert.equal(r.financeiroId,"");assert.equal(r.status,"emitido");
  assert.equal((await emit(base)).reciboId,first.reciboId);
  const other={...base,chave:"22345678-1234-4123-8123-123456789abc"};
  await assert.rejects(emit(other),{code:"already-exists"});
  await assert.rejects(emit({...other,avulso:false}),{code:"invalid-argument"});
  await assert.rejects(emit({...other,ordemId:"os1"}),{code:"invalid-argument"});
  await assert.rejects(emit({...other,financeiroId:"p1"}),{code:"invalid-argument"});
  await assert.rejects(emit({...other,avulso:false,ordemId:"os2"}),{code:"failed-precondition"});
  await assert.rejects(emit(other,"cliente"),{code:"permission-denied"});
  const linked=await emit({...other,avulso:false,ordemId:"os1"});
  assert.equal(linked.numero,61);
  assert.equal(records.get("recibos/"+linked.reciboId).codigoOS,"OS-1");
  assert.equal(records.get("ordens/os1").status,"agendada");
  assert.ok(![...records.keys()].some(k=>k.startsWith("financeiro/")));
  const pdf=await functions.obterPdfRecibo({auth:{uid:"admin"},data:{reciboId:first.reciboId}});
  assert.equal(pdf.nome,"Salvateck-Recibo-060.pdf");
  assert.ok(pdf.base64);
  await functions.cancelarRecibo({auth:{uid:"admin"},data:{reciboId:first.reciboId,motivo:"Teste de cancelamento"}});
  assert.equal(records.get("recibos/"+first.reciboId).status,"cancelado");
  assert.ok(pdfs.has(r.pdfPath));
  await assert.rejects(functions.obterPdfRecibo({auth:{uid:"admin"},data:{reciboId:first.reciboId}}),{code:"failed-precondition"});
  const again=await emit({...base,chave:"32345678-1234-4123-8123-123456789abc"});
  assert.equal(again.numero,62);
  assert.equal(records.get("contadores/recibos").ultimoNumero,62);
});
