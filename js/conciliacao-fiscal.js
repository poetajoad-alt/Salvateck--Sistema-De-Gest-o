import "./auth-guard.js";
import { auth } from "./firebase-config.js";
const id=new URLSearchParams(location.search).get("nota");
const msg=document.getElementById("mensagem");
const moeda=v=>/^\d+$/.test(String(v))?(BigInt(v)/100n).toLocaleString("pt-BR") + "," + String(BigInt(v)%100n).padStart(2,"0"):"—";
function listar(id,lista,formatar){const el=document.getElementById(id);el.replaceChildren();if(!lista.length){el.textContent="Nenhum registro disponível.";return;}for(const item of lista){const p=document.createElement("p");p.textContent=formatar(item);el.append(p);}}
const sessao=await window.salvateckSessionReady;
if(sessao?.role==="admin"){
 try{
 if(!/^[1-9]\d{0,18}$/.test(id||""))throw Error();
 msg.textContent="Carregando…";
 const base=String(window.SALVATECK_INTEGRACOES_API||"http://127.0.0.1:3015").replace(/\/+$/,"");
 const token=await auth.currentUser.getIdToken();
 const r=await fetch(base+"/fiscal/notas/"+id+"/conciliacao",{headers:{Authorization:"Bearer "+token},cache:"no-store"});
 if(!r.ok)throw Error();
 const d=await r.json();
 document.getElementById("nota").textContent="Nota "+d.nota.numero+" — "+d.nota.tomadorNome+" — R$ "+moeda(d.nota.valorBrutoCentavos);
 listar("candidatas",d.candidatas,o=>o.codigo+" — Saldo R$ "+moeda(o.saldoCentavos));
 listar("vinculos",d.vinculos,o=>o.codigo+" — R$ "+moeda(o.valorCentavos)+" — "+o.status);
 msg.textContent=d.listaLimitada?"Consulta limitada aos primeiros 100 registros por seção.":"Consulta concluída. A ausência de candidatas não comprova ausência de OSs no Firestore.";
 }catch{msg.textContent="Não foi possível consultar a conciliação.";}
}
