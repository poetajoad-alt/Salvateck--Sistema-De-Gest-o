"use strict";

const test = require("node:test");
const fs = require("node:fs");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { collection, doc, getDoc, getDocs, query, where, setDoc, updateDoc, deleteDoc } = require("firebase/firestore");
const { ref, uploadBytes, getBytes, deleteObject } = require("firebase/storage");

test("regras dos recibos e regressão administrativa — emuladores", async () => {
  // Impede execução acidental contra produção.
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error("Execute apenas com os emuladores de Firestore e Storage.");
  }
  const env = await initializeTestEnvironment({
    projectId: "demo-salvateck-recibos",
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") },
    storage: { rules: fs.readFileSync("storage.rules", "utf8") },
  });
  try {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const [uid, role, ativo] of [["admin","admin",true],["inativo","admin",false],["cliente","cliente",true],["funcionario","funcionario",true]]) {
        await setDoc(doc(db,"usuarios",uid),{ role, ativo });
      }
      await setDoc(doc(db,"ordens","os1"),{ status:"agendada",clienteUid:"cliente" });
      await setDoc(doc(db,"recibos","r1"),{ ordemId:"os1",numero:58,status:"emitido" });
      await setDoc(doc(db,"recibos","avulso1"),{ ordemId:"",avulso:true,numero:59,status:"emitido" });
      await setDoc(doc(db,"recibosVinculos","v1"),{ reciboId:"r1" });
      await setDoc(doc(db,"contadores","recibos"),{ ultimoNumero:58 });
      await setDoc(doc(db,"contadores","ordens"),{ ultimoNumero:10 });
      await setDoc(doc(db,"financeiro","p1"),{ ordemId:"os1",tipo:"income",status:"paid",valor:100 });
      await uploadBytes(ref(ctx.storage(),"recibos/r1/recibo.pdf"),new Uint8Array([1,2,3]),{contentType:"application/pdf"});
    });

    const admin = env.authenticatedContext("admin");
    const adb = admin.firestore();
    await assertSucceeds(getDoc(doc(adb,"recibos","r1")));
    await assertSucceeds(getDoc(doc(adb,"recibos","avulso1")));
    const all = await assertSucceeds(getDocs(collection(adb,"recibos")));
    if(all.size!==2)throw new Error("Central deve listar ambos os tipos de recibo.");
    await assertSucceeds(getDocs(query(collection(adb,"recibos"),where("ordemId","==","os1"))));
    for(const uid of ["inativo","cliente","funcionario"]) {
      const db=env.authenticatedContext(uid).firestore();
      await assertFails(getDoc(doc(db,"recibos","r1")));
      await assertFails(getDoc(doc(db,"recibos","avulso1")));
      await assertFails(getDocs(collection(db,"recibos")));
      await assertFails(getDocs(query(collection(db,"recibos"),where("ordemId","==","os1"))));
      await assertFails(setDoc(doc(db,"recibos","r2"),{numero:59,ordemId:"os1"}));
    }
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),"recibos","r1")));
    await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(),"recibos")));
    await assertFails(setDoc(doc(adb,"recibos","avulso2"),{ordemId:"",avulso:true,numero:60}));
    await assertFails(setDoc(doc(adb,"recibos","r2"),{numero:59,ordemId:"os1"}));
    await assertFails(updateDoc(doc(adb,"recibos","r1"),{numero:100}));
    await assertFails(deleteDoc(doc(adb,"recibos","r1")));
    await assertFails(getDoc(doc(adb,"recibosVinculos","v1")));
    await assertFails(setDoc(doc(adb,"recibosVinculos","v2"),{reciboId:"r2"}));
    await assertFails(deleteDoc(doc(adb,"recibosVinculos","v1")));
    await assertFails(updateDoc(doc(adb,"contadores","recibos"),{ultimoNumero:999}));
    await assertFails(deleteDoc(doc(adb,"contadores","recibos")));
    await assertSucceeds(getDoc(doc(adb,"ordens","os1")));
    await assertSucceeds(getDoc(doc(adb,"financeiro","p1")));
    await assertFails(updateDoc(doc(adb,"financeiro","p1"),{valor:200}));
    for (const nome of ["ordens","vistorias","orcamentos","financeiro"]) {
      await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(),nome,"legado"),{status:"rascunho"}));
      await assertSucceeds(getDoc(doc(adb,nome,"legado")));
      await assertFails(updateDoc(doc(adb,nome,"legado"),{versaoFluxo:2}));
      await assertFails(deleteDoc(doc(adb,nome,"legado")));
      await assertFails(setDoc(doc(adb,nome,"sem-versao"),{status:"rascunho"}));
      await assertSucceeds(setDoc(doc(adb,nome,"novo"),{status:"rascunho",versaoFluxo:2}));
      await assertFails(updateDoc(doc(adb,nome,"novo"),{versaoFluxo:1}));
    }
    await assertSucceeds(updateDoc(doc(adb,"financeiro","novo"),{valor:200}));
    await assertSucceeds(updateDoc(doc(adb,"contadores","ordens"),{ultimoNumero:11}));
    await assertSucceeds(setDoc(doc(adb,"regressaoTeste","r"),{ok:true}));
    await assertSucceeds(updateDoc(doc(adb,"regressaoTeste","r"),{ok:false}));
    await assertSucceeds(deleteDoc(doc(adb,"regressaoTeste","r")));
    for(const ctx of [admin,env.authenticatedContext("cliente"),env.authenticatedContext("funcionario"),env.unauthenticatedContext()]) {
      const st=ctx.storage();
      await assertFails(getBytes(ref(st,"recibos/r1/recibo.pdf")));
      await assertFails(uploadBytes(ref(st,"recibos/r2/recibo.pdf"),new Uint8Array([1,2,3]),{contentType:"application/pdf"}));
      await assertFails(deleteObject(ref(st,"recibos/r1/recibo.pdf")));
    }
  } finally {
    await env.cleanup();
  }
});
