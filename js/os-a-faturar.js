import "./auth-guard.js";
import { db } from "./firebase-config.js";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { classificarParaFaturamento } from "./os-a-faturar.mjs";
const busca=document.getElementById("busca"), situacao=document.getElementById("situacao"), resultado=document.getElementById("resultado"), registros=document.getElementById("registros");
const rotulos={candidata:"Candidata a faturamento",revisao:"Revisão necessária",sem_valor:"Sem valor definido"};
let dados=[];
function render(){
 const termo=busca.value.trim().toLowerCase();
 const lista=dados.filter(o=>(!situacao.value||o.situacao===situacao.value)&&String(o.codigo||"").concat(" ",o.titulo||"").toLowerCase().includes(termo));
 registros.replaceChildren();resultado.textContent=lista.length+" OS(s)";
 for(const o of lista){const item=document.createElement("details"), resumo=document.createElement("summary"), p=document.createElement("p"), a=document.createElement("a");
 resumo.textContent=[o.codigo||o.id,o.titulo||"Ordem de serviço",rotulos[o.situacao]].join(" — ");
 p.textContent=typeof o.valorSalvateck==="number"&&Number.isFinite(o.valorSalvateck)?o.valorSalvateck.toLocaleString("pt-BR",{style:"currency",currency:"BRL"}):"Valor não definido";
 a.textContent="Consultar OS";a.href="detalhes-solicitacao.html?id="+encodeURIComponent(o.id);item.append(resumo,p,a);registros.append(item);}
}
const sessao=await window.salvateckSessionReady;
if(sessao?.role==="admin"){
 resultado.textContent="Carregando…";
 try{const [os,fin]=await Promise.all([getDocs(query(collection(db,"ordens"),where("status","==","concluida"))),getDocs(collection(db,"financeiro"))]);
 const vinculados=new Map();for(const d of fin.docs){const f=d.data();for(const id of new Set([f.ordemId,f.ordem?.id].filter(Boolean))){if(!vinculados.has(id))vinculados.set(id,[]);vinculados.get(id).push(f);}}
 dados=os.docs.map(d=>({...d.data(),id:d.id,situacao:classificarParaFaturamento(d.data(),vinculados.get(d.id)||[])})).filter(o=>o.situacao!=="inelegivel");render();busca.addEventListener("input",render);situacao.addEventListener("change",render);
 }catch{resultado.textContent="Não foi possível carregar a triagem. Nenhuma cobrança foi gerada.";}
}
