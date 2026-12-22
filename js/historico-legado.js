import "./auth-guard.js";
import { db } from "./firebase-config.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { pertenceAoHistorico } from "./ciclo-operacional.mjs";
const modulo = document.getElementById("modulo"), busca = document.getElementById("busca"), resultado = document.getElementById("resultado"), registros = document.getElementById("registros"), mais = document.getElementById("mais");
const permitidos = new Set(["ordens","vistorias","orcamentos","financeiro","recibos"]);
let dados = [], limite = 50, requisicao = 0;
const texto = v => typeof v === "string" || typeof v === "number" ? String(v) : "";
const moeda = v => typeof v === "number" && Number.isFinite(v) ? v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"}) : "";
function render() {
  const termo = busca.value.trim().toLocaleLowerCase("pt-BR");
  const lista = dados.filter(d => [d.codigo,d.numero,d.titulo,d.descricao,d.descricaoServico,d.status,d.id].map(texto).join(" ").toLocaleLowerCase("pt-BR").includes(termo));
  registros.replaceChildren();
  resultado.textContent = lista.length + " registro(s) histórico(s)";
  for (const d of lista.slice(0,limite)) {
    const item = document.createElement("details"), resumo = document.createElement("summary"), corpo = document.createElement("dl");
    resumo.textContent = texto(d.codigo || d.numero || d.id) + " — " + (texto(d.titulo || d.descricao || d.descricaoServico) || "Registro");
    const campos = [["Identificador",d.id],["Status original",d.status],["Descrição",d.descricaoServico || d.descricao || d.titulo],["Cliente",d.cliente?.nome],["Condomínio",d.condominio?.nome],["Valor",moeda(d.valor ?? d.valorSalvateck ?? d.valorFinal ?? d.investimento?.valorFinal)],["Vencimento",d.vencimento]];
    for (const [nome,valor] of campos) { if (!texto(valor)) continue; const dt=document.createElement("dt"), dd=document.createElement("dd");dt.textContent=nome;dd.textContent=texto(valor);corpo.append(dt,dd); }
    item.append(resumo,corpo);registros.append(item);
  }
  mais.hidden = lista.length <= limite;
}
async function carregar() {
  const atual = ++requisicao, nome = modulo.value;
  dados=[];registros.replaceChildren();mais.hidden=true;resultado.textContent="Carregando…";
  if (!permitidos.has(nome)) return;
  try {
    const snapshot = await getDocs(collection(db,nome));
    if (atual !== requisicao) return;
    dados = snapshot.docs.filter(d=>pertenceAoHistorico(d.data())).map(d=>({...d.data(),id:d.id}));
    dados.sort((a,b)=>texto(b.codigo || b.numero || b.id).localeCompare(texto(a.codigo || a.numero || a.id),"pt-BR",{numeric:true}));
    limite=50;render();
  } catch { if(atual===requisicao) resultado.textContent="Não foi possível consultar este histórico."; }
}
const sessao = await window.salvateckSessionReady;
if(sessao?.role === "admin") {
  modulo.addEventListener("change",carregar);
  busca.addEventListener("input",()=>{limite=50;render();});
  mais.addEventListener("click",()=>{limite+=50;render();});
  carregar();
}
