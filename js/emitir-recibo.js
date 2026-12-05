import "./auth-guard.js";
import { app, db } from "./firebase-config.js";
import { doc, getDocFromServer, getDocsFromServer, collection, query, where } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-functions.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const osId = params.get("os") || "";
const central = !params.has("os");
let formOpen = false, visibleCount = 30, activeFilter = "";
const filterLabels = {"todos":"Todos","emitido":"Emitidos","processando":"Em processamento","cancelado":"Cancelados","avulso":"Avulsos","os":"Vinculados à OS"};
const functions = getFunctions(app, "southamerica-east1");
const call = (name, data) => httpsCallable(functions, name)(data).then((r) => r.data);
const methods = { pix:"PIX", dinheiro:"Dinheiro", transferencia:"Transferência", cartao:"Cartão", boleto:"Boleto", outro:"Outro" };
const statuses = { agendada:"Agendada", agendado:"Agendada", concluida:"Concluída", concluido:"Concluída", finalizada:"Concluída", finalizado:"Concluída", cancelada:"Cancelada", cancelado:"Cancelada", recusada:"Recusada", recusado:"Recusada", "aguardando-validacao":"Aguardando validação", "em-analise":"Em análise", "nova-solicitacao":"Nova solicitação" };
const eligible = new Set(["agendada","agendado","concluida","concluido","finalizada","finalizado"]);
const norm = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const money = (c) => (c/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const formatAmount = (c) => (c/100).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
function validPaymentDate(value) {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const d=new Date(value+"T12:00:00Z");
  return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value&&value<=today();
}
const formatDate = (d) => validPaymentDate(d) ? d.split("-").reverse().join("/") : "Não informada";
const today = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
};
let order, client = {}, condo = {}, receipts = [], payments = [];
let historyReady = false, paymentReady = false, pending = null, issuing = false, currentPdf = null, cancelId = "";
let memoryKey = "";
const keyStore = "salvateck:recibo:tentativa:"+(central?"avulso":osId);
function key() {
  if (memoryKey) return memoryKey;
  try { memoryKey = sessionStorage.getItem(keyStore) || ""; } catch {}
  if (!memoryKey) {
    memoryKey = crypto.randomUUID();
    try { sessionStorage.setItem(keyStore,memoryKey); } catch {}
  }
  return memoryKey;
}
function clearKey() {
  memoryKey = "";
  try { sessionStorage.removeItem(keyStore); } catch {}
}
function say(text,error=false) {
  const box=$("receipt-message");
  box.textContent=text; box.hidden=false; box.classList.toggle("is-error",error);
}
function errorText(err,fallback) {
  if (err?.code === "functions/not-found") return "Recibo ou serviço não encontrado. Verifique se o backend de recibos está publicado.";
  if (err?.code === "functions/unavailable" || err?.code === "functions/deadline-exceeded") return "Não foi possível concluir a solicitação. Consulte o histórico e retome o mesmo recibo caso esteja em processamento.";
  if (err?.code === "functions/internal" || err?.code === "internal") return fallback;
  if (err?.code === "permission-denied" || err?.code === "functions/permission-denied") return "Acesso não autorizado. Verifique sua sessão e as regras publicadas.";
  return err?.message || fallback;
}
function amountCents(v) {
  const s=String(v).trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s)) return 0;
  const [r,c=""]=s.replace(/\./g,"").split(",");
  const cents=Number(r)*100+Number(c.padEnd(2,"0"));
  return Number.isSafeInteger(cents)&&cents>0&&cents<=99999999999?cents:0;
}
function button(label,cls,handler) {
  const b=document.createElement("button"); b.type="button"; b.className="receipt-btn "+cls;b.textContent=label;
  b.addEventListener("click",async()=>{b.disabled=true;try{await handler();}finally{b.disabled=false;}});
  return b;
}
function element(tag,txt,cls) {
  const n=document.createElement(tag); if(cls)n.className=cls;n.textContent=txt;return n;
}
async function readOptional(name,id) {
  if(!id)return {};
  try { const s=await getDocFromServer(doc(db,name,id));return s.exists()?s.data():{}; }catch{return {};}
}
function updateOrderState() {
  if(central){
    $("emitir").hidden=!formOpen;
    $("receipt-new").disabled=!historyReady||issuing||formOpen;
    $("receipt-review").disabled=!formOpen||!historyReady||issuing;
    $("receipt-form-close").disabled=issuing;
    updateQuickFilters();
    return;
  }
  if(!order)return;
  const status=norm(order.status);
  $("receipt-os-code").textContent=order.codigo||osId;
  $("receipt-os-title").textContent=order.titulo||order.servicoPrincipal||"Ordem de serviço";
  $("receipt-os-status").textContent=statuses[status]||"Status não elegível";
  $("emitir").hidden=!eligible.has(status);
  $("receipt-review").disabled=!eligible.has(status)||!historyReady||!paymentReady||issuing;
}
function selectedPayment() {
  return payments.find(p=>p.id===$("receipt-payment").value);
}
function defaultPayer(p) {
  if(p&&(p.clienteUid||p.cliente?.id)&&!(p.condominioId||p.condominio?.id))return "cliente";
  return order.condominioId||order.condominio?.id||condo.nome||order.condominio?.nome?"condominio":"cliente";
}
function applyPayer() {
  if(central)return;
  const type=$("receipt-payer").value, p=selectedPayment();
  if(type==="cliente") {
    $("receipt-name").value=client.nome||order.cliente?.nome||p?.cliente?.nome||"";
    $("receipt-document").value=client.cpf||order.cliente?.cpf||p?.cliente?.cpf||"";
  } else if(type==="condominio") {
    $("receipt-name").value=condo.razaoSocial||condo.nome||order.condominio?.nome||p?.condominio?.nome||"";
    $("receipt-document").value=condo.cnpj||order.condominio?.cnpj||order.condominioCnpj||p?.condominio?.cnpj||"";
  } else {
    $("receipt-name").value="";$("receipt-document").value="";
  }
}
function updateOther() {
  const other=$("receipt-method").value==="outro";
  $("receipt-other-wrap").hidden=!other; $("receipt-other").required=other;
}
function paymentOptions() {
  if(central)return;
  const select=$("receipt-payment"),old=select.value;
  select.replaceChildren(new Option("Selecione um recebimento",""));
  const used=new Set(receipts.filter(r=>r.status!=="cancelado"&&r.financeiroId).map(r=>r.financeiroId));
  const available=payments.filter(p=>!used.has(p.id));
  for(const p of available) {
    select.add(new Option(money(Math.round(Number(p.valor)*100))+" · "+formatDate(p.pagamentoEm)+" · "+(p.descricao||"Recebimento"),p.id));
  }
  select.add(new Option("Recebimento manual confirmado","manual"));
  const existing=old&&Array.from(select.options).some(o=>o.value===old);
  if(existing)select.value=old;
  else if(historyReady&&paymentReady&&available.length===1)select.value=available[0].id;
  else if(historyReady&&paymentReady&&payments.length===0)select.value="manual";
  else select.value="";
  if(select.value!==old||!existing)applyPayment();
  if(!select.value&&available.length>1)$("receipt-payment-help").textContent="Há mais de um pagamento registrado. Escolha a parcela que deseja emitir.";
  else if(!select.value&&paymentReady&&payments.length&&!available.length)$("receipt-payment-help").textContent="Os pagamentos registrados já possuem recibo. Escolha manual apenas para um recebimento diferente.";
}
function openDatePicker() {
  const date=$("receipt-date");
  if(date.readOnly||date.disabled)return;
  date.focus();
  if(typeof date.showPicker==="function"){
    try{date.showPicker();}catch{/* Manter a seleção nativa. */}
  }
}
function updateDatePicker() {
  const date=$("receipt-date"),trigger=$("receipt-date-picker");
  const custom=typeof date.showPicker==="function"&&!date.readOnly&&!date.disabled;
  trigger.hidden=!custom;
  date.classList.toggle("has-picker-button",custom);
}
function applyPayment() {
  if(central)return;
  const selected=$("receipt-payment").value,p=selectedPayment(),manual=selected==="manual";
  const amount=$("receipt-amount"),date=$("receipt-date"),method=$("receipt-method");
  const suggested=manual&&payments.length===0&&Number.isFinite(Number(order?.valorSalvateck))&&Number(order.valorSalvateck)>0;
  amount.readOnly=!!p;
  amount.value=p?formatAmount(Math.round(Number(p.valor)*100)):suggested?formatAmount(Math.round(Number(order.valorSalvateck)*100)):"";
  // A data do recibo é declarada pelo administrador, nunca pela agenda da OS.
  // Um registro financeiro válido serve apenas como sugestão.
  const recordedDate=validPaymentDate(p?.pagamentoEm)?p.pagamentoEm:"";
  date.readOnly=false;
  date.disabled=false;
  date.value=recordedDate||today();
  $("receipt-date-help").textContent=recordedDate
    ?"Data sugerida pelo financeiro. Altere se necessário."
    :"Data de hoje sugerida. Informe a data real em que o valor foi recebido.";
  updateDatePicker();
  method.disabled=!!p?.formaPagamento&&Object.hasOwn(methods,p.formaPagamento);
  method.value=Object.hasOwn(methods,p?.formaPagamento)?p.formaPagamento:"";
  $("receipt-other").value="";
  $("receipt-confirmed").checked=false;
  $("receipt-amount-help").textContent=p?"Valor efetivamente registrado como recebido."
    :suggested?"Valor da OS sugerido. Ajuste para o valor efetivamente recebido."
    :manual?"Informe somente o valor efetivamente recebido.":"Selecione o recebimento.";
  $("receipt-payment-help").textContent=manual
    ?"Confirme que este recebimento ainda não possui recibo. Não será criado lançamento no financeiro."
    :p?"Dados preenchidos pelo pagamento registrado no financeiro da OS.":"Escolha um pagamento existente ou informe um recebimento manual confirmado.";
  if(p||manual){$("receipt-payer").value=defaultPayer(p);applyPayer();}
  $("receipt-reference").value=referenceText(p);
  updateOther();
}
async function loadPayments() {
  paymentReady=false;
  updateOrderState();
  try {
    const q=await getDocsFromServer(query(collection(db,"financeiro"),where("ordemId","==",osId)));
    // Alguns registros anteriores podem conter apenas o vínculo aninhado.
    const legacy=await getDocsFromServer(query(collection(db,"financeiro"),where("ordem.id","==",osId)));
    const unique=new Map([...q.docs,...legacy.docs].map(s=>[s.id,{...s.data(),id:s.id}]));
    payments=Array.from(unique.values()).filter(p=>p.tipo==="income"&&p.status==="paid"&&Number.isFinite(Number(p.valor))&&Number(p.valor)>0);
    paymentReady=true; paymentOptions();
    if($("receipt-payment").value)applyPayment();
  } catch(e) { say(errorText(e,"Não foi possível consultar o financeiro."),true); }
  updateOrderState();
}
async function loadHistory() {
  historyReady=false;
  updateOrderState();
  $("receipt-more").hidden=true;
  if(central)$("receipt-results").hidden=true;
  $("receipt-list").replaceChildren(element("p","Carregando recibos...","receipt-description"));
  try {
    const snap=await getDocsFromServer(central?collection(db,"recibos"):query(collection(db,"recibos"),where("ordemId","==",osId)));
    receipts=snap.docs.map(s=>({...s.data(),id:s.id})).sort((a,b)=>Number(b.numero)-Number(a.numero));
    historyReady=true; renderHistory(); paymentOptions();
  } catch(e) {
    if(central){receipts=[];updateQuickFilters();}
    $("receipt-total").textContent="—";$("receipt-count").textContent="Histórico indisponível";
    $("receipt-list").replaceChildren(element("p",errorText(e,"Não foi possível consultar os recibos."),"receipt-description"));
    say("A emissão exige uma consulta válida ao histórico. Verifique a conexão e a publicação das regras.",true);
  }
  updateOrderState();
}
function matchesQuickFilter(r, filter){
  if(filter==="todos")return true;
  if(filter==="avulso")return !r.ordemId;
  if(filter==="os")return !!r.ordemId;
  return !!filter&&r.status===filter;
}
function updateQuickFilters(){
  if(!central)return;
  for(const id of Object.keys(filterLabels)){
    const b=$("receipt-filter-"+id),selected=historyReady&&activeFilter===id;
    b.disabled=!historyReady;
    b.classList.toggle("is-active",selected);
    b.setAttribute("aria-pressed",String(selected));
    $("receipt-count-"+id).textContent=historyReady?String(receipts.filter(r=>matchesQuickFilter(r,id)).length):"—";
  }
  $("receipt-filter-hint").hidden=historyReady&&!!activeFilter;
  $("receipt-filter-hint").textContent=historyReady?"Selecione um filtro para consultar os recibos.":"Consulte ou atualize o histórico para carregar os filtros.";
}
function selectQuickFilter(id){
  activeFilter=activeFilter===id?"":id;
  $("receipt-search").value="";
  visibleCount=30;
  renderHistory();
}
function filteredReceipts(){
  if(!central)return receipts;
  const term=norm($("receipt-search").value);
  const compact=term.replace(/[^a-z0-9]/g,"");
  return receipts.filter(r=>{
    if(!matchesQuickFilter(r,activeFilter))return false;
    const fields=[String(r.numero).padStart(3,"0"),r.codigo,r.pagador?.nome,r.pagador?.documento,r.codigoOS,r.referenteA];
    return !term||fields.some(v=>norm(v).includes(term))||
      (!!compact&&norm(r.pagador?.documento).replace(/[^a-z0-9]/g,"").includes(compact));
  });
}
function renderHistory() {
  if(central){
    updateQuickFilters();
    const open=historyReady&&!!activeFilter;
    $("receipt-results").hidden=!open;
    $("receipt-search-wrap").hidden=!open;
    if(!open){
      $("receipt-list").replaceChildren();
      $("receipt-more").hidden=true;
      return;
    }
    $("receipt-results-title").textContent=filterLabels[activeFilter];
  }
  const filtered=filteredReceipts();
  const valid=filtered.filter(r=>r.status==="emitido");
  $("receipt-total").textContent=money(valid.reduce((sum,r)=>sum+Number(r.valorCentavos||0),0));
  $("receipt-count").textContent=valid.length+" recibo(s) válido(s) · "+filtered.length+" registro(s)"+(central?" no filtro":"");
  const list=$("receipt-list");list.replaceChildren();
  $("receipt-more").hidden=!central||filtered.length<=visibleCount;
  if(!filtered.length){list.append(element("p",central?"Nenhum recibo encontrado.":"Nenhum recibo registrado para esta OS.","receipt-description"));return;}
  for(const r of central?filtered.slice(0,visibleCount):filtered){
    const card=element("article","","receipt-item");
    const status=r.status==="emitido"?"Emitido":r.status==="cancelado"?"Cancelado":"Processando";
    card.append(element("h3","Recibo nº "+String(r.numero).padStart(3,"0")),element("span",status,"receipt-tag "+r.status));
    if(central)card.append(element("p",r.ordemId?"Vinculado à OS · "+(r.codigoOS||r.ordemId):"Recibo avulso"));
    card.append(element("p",money(Number(r.valorCentavos)),"receipt-amount"));
    card.append(element("p",(r.pagador?.nome||"Pagador")+" · "+formatDate(r.dataPagamento)));
    card.append(element("p",(r.referenteA||"")+" · "+(r.formaPagamento==="outro"?r.detalhePagamento:(methods[r.formaPagamento]||""))));
    const actions=element("div","","receipt-actions");
    if(r.status==="emitido")actions.append(button("Abrir PDF","receipt-btn-primary",()=>preparePdf(r)));
    if(r.status==="processando")actions.append(button("Retomar geração","receipt-btn-primary",async()=>{
      try{await call("finalizarRecibo",{reciboId:r.id});clearKey();say("Recibo gerado com sucesso.");await loadHistory();}
      catch(e){say(errorText(e,"Não foi possível gerar o PDF."),true);}
    }));
    if(r.status==="cancelado")card.append(element("p","Motivo: "+(r.motivoCancelamento||"Não informado")));
    if(r.status!=="cancelado")actions.append(button("Cancelar recibo","receipt-btn-secondary",()=>{
      cancelId=r.id;$("receipt-cancel-reason").value="";$("receipt-cancel-dialog").showModal();
    }));
    card.append(actions);list.append(card);
  }
}
function buildPayload() {
  const cents=amountCents($("receipt-amount").value);
  if(!cents)throw new Error("Informe um valor válido em reais (ex.: 1.200,50).");
  const p=central?"manual":$("receipt-payment").value;
  if(!p)throw new Error("Selecione o recebimento.");
  if(!$("receipt-confirmed").checked)throw new Error("Confirme que o valor foi recebido.");
  if(!validPaymentDate($("receipt-date").value))throw new Error("Informe uma data de pagamento válida, não posterior a hoje.");
  const linked=selectedPayment();
  if(linked?.formaPagamento&&!Object.hasOwn(methods,linked.formaPagamento))throw new Error("Corrija a forma de pagamento no Financeiro antes de emitir.");
  return {ordemId:osId,financeiroId:p==="manual"?"":p,...(central?{avulso:true}:{}),
    pagador:{tipo:$("receipt-payer").value,nome:$("receipt-name").value.trim(),documento:$("receipt-document").value.trim()},
    valorCentavos:cents,referenteA:$("receipt-reference").value.trim(),formaPagamento:$("receipt-method").value,
    detalhePagamento:$("receipt-other").value.trim(),dataPagamento:$("receipt-date").value,confirmado:true};
}
$("receipt-form").addEventListener("submit",e=>{
  e.preventDefault();
  if(!historyReady||issuing||(central?!formOpen:(!order||!eligible.has(norm(order.status))||!paymentReady)))return;
  try{
    pending=buildPayload();
    const s=$("receipt-summary");s.replaceChildren();
    const rows=[["Número","Atribuído ao emitir"],["Pagador",pending.pagador.nome],["CPF / CNPJ",pending.pagador.documento],
      ["Valor recebido",money(pending.valorCentavos)],["Data do pagamento",formatDate(pending.dataPagamento)],
      ["Referente a",pending.referenteA],["Forma de pagamento",pending.formaPagamento==="outro"?pending.detalhePagamento:methods[pending.formaPagamento]],
      ["Origem",central?"Recibo avulso":pending.financeiroId?"Recebimento vinculado ao financeiro":"Recebimento manual confirmado"]];
    for(const [label,value] of rows)s.append(element("dt",label),element("dd",value));
    $("receipt-review-dialog").showModal();
  }catch(err){say(err.message,true);}
});
$("receipt-issue").addEventListener("click",async()=>{
  if(!pending||issuing)return;
  issuing=true;updateOrderState();
  const b=$("receipt-issue");b.disabled=true;b.textContent="Emitindo...";
  $("receipt-review-close").disabled=true;
  try{
    const result=await call("emitirRecibo",{...pending,chave:key()});
    clearKey();pending=null;
    $("receipt-review-dialog").close();
    if(central){
      resetCentralForm();
      formOpen=false;
      $("receipt-search").value="";activeFilter="";
      visibleCount=30;
    }else{
      $("receipt-form").reset();
      $("receipt-payer").value=defaultPayer();
      applyPayer();applyPayment();
    }
    say("Recibo nº "+String(result.numero).padStart(3,"0")+" emitido com sucesso."+(central?" Selecione Emitidos para abrir o PDF.":""));
    await loadHistory(); $("historico").scrollIntoView({behavior:"smooth"});
  }catch(e){
    $("receipt-review-dialog").close();
    say(errorText(e,"Não foi possível emitir o recibo."),true);
    await loadHistory();
  }finally{
    issuing=false;b.disabled=false;b.textContent="Confirmar e emitir";$("receipt-review-close").disabled=false;updateOrderState();
  }
});
$("receipt-review-dialog").addEventListener("cancel",e=>{if(issuing)e.preventDefault();});
$("receipt-review-close").addEventListener("click",()=>$("receipt-review-dialog").close());
$("receipt-payer").addEventListener("change",applyPayer);
$("receipt-payment").addEventListener("change",applyPayment);
$("receipt-date").addEventListener("click",openDatePicker);
$("receipt-date").addEventListener("change",()=>{
  $("receipt-confirmed").checked=false;
  if(validPaymentDate($("receipt-date").value)&&$("receipt-message").textContent.startsWith("Informe uma data de pagamento válida"))$("receipt-message").hidden=true;
});
$("receipt-date-picker").addEventListener("click",openDatePicker);
$("receipt-method").addEventListener("change",updateOther);
$("receipt-refresh").addEventListener("click",async()=>{
  if(central){await loadHistory();return;}
  if(!order)return;
  try{
    const s=await getDocFromServer(doc(db,"ordens",osId));
    if(!s.exists())throw new Error("Ordem de serviço não encontrada.");
    order=s.data();updateOrderState();
    await loadHistory();if(eligible.has(norm(order.status)))await loadPayments();
  }catch(e){say(errorText(e,"Não foi possível atualizar a OS."),true);}
});
function releasePdf(){if(currentPdf)URL.revokeObjectURL(currentPdf.url);currentPdf=null;}
async function preparePdf(r){
  try{
    const data=await call("obterPdfRecibo",{reciboId:r.id});
    const bytes=Uint8Array.from(atob(data.base64),ch=>ch.charCodeAt(0));
    const file=new File([bytes],data.nome,{type:"application/pdf"});
    releasePdf();currentPdf={file,url:URL.createObjectURL(file)};
    $("receipt-pdf-title").textContent="Recibo nº "+String(r.numero).padStart(3,"0");
    $("receipt-pdf-message").textContent="";
    $("receipt-pdf-dialog").showModal();
  }catch(e){say(errorText(e,"Não foi possível abrir o PDF."),true);}
}
function savePdf(view=false){
  if(!currentPdf)return;
  const a=document.createElement("a");a.href=currentPdf.url;
  if(view){a.target="_blank";a.rel="noopener noreferrer";}else a.download=currentPdf.file.name;
  document.body.append(a);a.click();a.remove();
}
$("receipt-view").addEventListener("click",()=>savePdf(true));
$("receipt-download").addEventListener("click",()=>savePdf(false));
$("receipt-share").addEventListener("click",async()=>{
  if(!currentPdf)return;
  const payload={files:[currentPdf.file],title:"Recibo de pagamento Salvateck"};
  try{
    if(navigator.share&&navigator.canShare?.(payload)){await navigator.share(payload);return;}
    savePdf(false);$("receipt-pdf-message").textContent="Compartilhamento direto indisponível neste dispositivo. Envie o arquivo baixado pelo WhatsApp ou e-mail.";
  }catch(e){
    if(e.name!=="AbortError")$("receipt-pdf-message").textContent="Não foi possível compartilhar. Baixe o PDF e envie pelo aplicativo de sua preferência.";
  }
});
$("receipt-pdf-close").addEventListener("click",()=>$("receipt-pdf-dialog").close());
$("receipt-pdf-dialog").addEventListener("close",releasePdf);
window.addEventListener("pagehide",releasePdf);
$("receipt-cancel-close").addEventListener("click",()=>$("receipt-cancel-dialog").close());
$("receipt-cancel-form").addEventListener("submit",async e=>{
  e.preventDefault();if(!cancelId)return;
  const b=$("receipt-cancel-confirm");if(b.disabled)return;
  b.disabled=true;$("receipt-cancel-close").disabled=true;
  try{
    await call("cancelarRecibo",{reciboId:cancelId,motivo:$("receipt-cancel-reason").value.trim()});
    clearKey();$("receipt-cancel-dialog").close();say("Recibo cancelado. O histórico foi preservado.");await loadHistory();
  }catch(err){$("receipt-cancel-dialog").close();say(errorText(err,"Não foi possível cancelar o recibo."),true);}
  finally{b.disabled=false;$("receipt-cancel-close").disabled=false;}
});
$("receipt-cancel-dialog").addEventListener("cancel",e=>{if($("receipt-cancel-confirm").disabled)e.preventDefault();});
function resetCentralForm(){
  $("receipt-form").reset();
  const payment=$("receipt-payment");
  payment.replaceChildren(new Option("Recebimento manual confirmado","manual"));
  payment.value="manual";
  $("receipt-payer").value="outro";
  $("receipt-date").value=today();
  $("receipt-date").max=today();
  $("receipt-amount-help").textContent="Informe somente o valor efetivamente recebido.";
  $("receipt-date-help").textContent="Data de hoje sugerida. Informe a data real do pagamento.";
  updateOther();updateDatePicker();
}
$("receipt-new").addEventListener("click",()=>{
  if(!central||!historyReady||issuing)return;
  // Não apagar uma tentativa anterior: permite retomar o mesmo envio após falha de rede.
  formOpen=true;updateOrderState();$("emitir").scrollIntoView({behavior:"smooth"});
});
$("receipt-form-close").addEventListener("click",()=>{
  if(!central||issuing)return;
  formOpen=false;updateOrderState();$("historico").scrollIntoView({behavior:"smooth"});
});
for(const id of Object.keys(filterLabels)){
  $("receipt-filter-"+id).addEventListener("click",()=>{
    if(!central||!historyReady)return;
    selectQuickFilter(id);
  });
}
$("receipt-filter-close").addEventListener("click",()=>{
  const previous=activeFilter;
  selectQuickFilter(activeFilter);
  if(previous)$("receipt-filter-"+previous).focus();
});
$("receipt-search").addEventListener("input",()=>{
  if(!central||!historyReady||!activeFilter)return;
  visibleCount=30;renderHistory();
});
$("receipt-more").addEventListener("click",()=>{visibleCount+=30;renderHistory();});
function referenceText(p){
  const parts=["Ordem de serviço "+(order.codigo||osId)];
  if(order.origem?.codigoOrcamento)parts.push("Orçamento "+order.origem.codigoOrcamento);
  const title=String(order.titulo||order.servicoPrincipal||"").trim(),description=String(p?.descricao||"").trim();
  if(title)parts.push(title);
  if(description&&description!==title)parts.push(description);
  return parts.join(" - ").slice(0,180);
}
async function init(){
  const session=await window.salvateckSessionReady;
  if(session.role!=="admin")return;
  if(central){
    $("receipt-back").href="principal.html?perfil=admin";
    $("receipt-back").setAttribute("aria-label","Voltar ao painel de controle");
    $("receipt-shell").hidden=false;
    $("receipt-central-actions").hidden=false;
    $("receipt-os-code").textContent="Gestão financeira";
    $("receipt-os-title").textContent="Central de Recibos";
    $("receipt-os-status").textContent="Avulsos e vinculados às ordens de serviço";
    $("receipt-form-description").textContent="Emita um recibo sem cadastrar cliente, condomínio ou OS. Registre apenas valores já recebidos. Nenhum lançamento financeiro será criado.";
    $("receipt-history-description").textContent="Selecione uma categoria para consultar os recibos. Os cancelados permanecem no histórico.";
    $("receipt-payment-wrap").hidden=true;
    $("receipt-payer-wrap").hidden=true;
    $("receipt-form-close").hidden=false;
    $("receipt-filters").hidden=false;
    $("receipt-results").hidden=true;
    resetCentralForm();updateOrderState();
    await loadHistory();
    if(location.hash==="#emitir"&&historyReady){formOpen=true;updateOrderState();$("emitir").scrollIntoView();}
    return;
  }
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(osId)){location.replace("ordens.html");return;}
  const backParams=new URLSearchParams({id:osId});
  for(const name of ["origem","condominio"])if(params.get(name))backParams.set(name,params.get(name));
  $("receipt-back").href="detalhes-solicitacao.html?"+backParams.toString();
  $("receipt-shell").hidden=false;
  $("receipt-date").max=today();
  try{
    const s=await getDocFromServer(doc(db,"ordens",osId));
    if(!s.exists())throw new Error("Ordem de serviço não encontrada.");
    order=s.data();updateOrderState();
    const clientId=order.clienteUid||order.cliente?.id||"";
    const condoId=order.condominioId||order.condominio?.id||"";
    [client,condo]=await Promise.all([readOptional("usuarios",clientId),readOptional("condominios",condoId)]);
    $("receipt-payer").value=defaultPayer();
    applyPayer();$("receipt-reference").value=referenceText();
    $("receipt-date").value=today();updateDatePicker();
    await loadHistory();
    if(eligible.has(norm(order.status)))await loadPayments();
    if(location.hash==="#historico")$("historico").scrollIntoView();
    if(location.hash==="#emitir"&&!$("emitir").hidden)$("emitir").scrollIntoView();
  }catch(err){
    $("emitir").hidden=true;$("receipt-os-title").textContent="Não foi possível carregar a ordem";
    say(errorText(err,"Não foi possível carregar a OS."),true);
  }
}
init();
