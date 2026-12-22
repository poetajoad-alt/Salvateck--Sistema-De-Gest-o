import "./auth-guard.js";
import { auth, db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

const API_BASE = String(window.SALVATECK_INTEGRACOES_API || "http://127.0.0.1:3015").replace(/\/+$/, "");
const id = new URLSearchParams(location.search).get("nota");
const els = {
  note: document.getElementById("nota"),
  status: document.getElementById("estado-nota"),
  message: document.getElementById("mensagem"),
  sync: document.getElementById("sincronizar"),
  candidates: document.getElementById("candidatas"),
  links: document.getElementById("vinculos"),
};
function formatCents(value) {
  if (!/^\d+$/.test(String(value ?? ""))) return "—";
  const cents = BigInt(value);
  return "R$ " + (cents / 100n).toLocaleString("pt-BR") + "," + String(cents % 100n).padStart(2, "0");
}
function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Sao_Paulo",
      }).format(date);
}
function centsToInput(value) {
  if (!/^\d+$/.test(String(value ?? ""))) return "";
  const cents = BigInt(value);
  return String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0");
}
function inputToCents(value) {
  const text = String(value || "").trim().replace(",", ".");
  const match = /^(0|[1-9]\d{0,12})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const fraction = (match[2] || "").padEnd(2, "0");
  const cents = BigInt(match[1]) * 100n + BigInt(fraction || "0");
  if (cents <= 0n || cents > 9223372036854775807n) return null;
  return String(cents);
}
function showMessage(text, isError = false) {
  els.message.textContent = text;
  els.message.classList.toggle("is-error", isError);
}
async function api(path, options = {}) {
  if (!auth.currentUser) throw new Error("Sua sessão expirou. Entre novamente.");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, ...(options.headers || {}) },
    cache: "no-store",
  });
  if (!response.ok) {
    let status = "";
    try { status = (await response.json()).status || ""; } catch { /* resposta inesperada */ }
    if (response.status === 401 || response.status === 403) throw new Error("A sessão não tem permissão para esta operação.");
    if (response.status === 404) throw new Error("A nota, OS ou vínculo não foi encontrado.");
    if (response.status === 409) {
      if (status === "saldo_insuficiente") throw new Error("O valor ultrapassa o saldo disponível da nota ou da OS.");
      if (status === "nota_ou_os_inelegivel") throw new Error("A nota ou a OS deixou de atender aos critérios de conciliação. Atualize a consulta.");
      if (status === "identidade_ou_revisao_divergente") throw new Error("A OS mudou desde a última sincronização. Atualize as OSs antes de confirmar.");
      if (status === "alocacao_existente") throw new Error("Já existe um vínculo ativo entre esta nota e esta OS.");
      if (status === "alocacao_divergente") throw new Error("Este vínculo já foi alterado. Atualize a consulta.");
    }
    if (status === "firestore_unavailable" || status === "origem_indisponivel") throw new Error("Não foi possível reler a OS no Firestore. Nenhum vínculo foi confirmado.");
    if (status === "fiscal_unavailable") throw new Error("O serviço fiscal está indisponível. Tente novamente.");
    throw new Error("Não foi possível concluir a operação.");
  }
  return response;
}
function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function makeActionForm(type, label) {
  const form = node("form", "conciliacao-form");
  form.dataset[type] = "";
  const description = node("label");
  description.append(document.createTextNode(label));
  const input = node("textarea");
  input.name = "motivo";
  input.required = true;
  input.minLength = 8;
  input.maxLength = 500;
  input.placeholder = type === "decision" ? "Explique a conferência ou o motivo da rejeição" : "Descreva a conferência realizada";
  description.append(input);
  form.append(description);
  const actions = node("div", "conciliacao-form__actions");
  const primary = node("button", "conciliacao-primary", type === "decision" ? "Confirmar vínculo" : "Sugerir vínculo");
  primary.type = "submit";
  if (type === "decision") primary.name = "acao", primary.value = "confirmar";
  actions.append(primary);
  if (type === "decision") {
    const reject = node("button", "conciliacao-secondary", "Rejeitar sugestão");
    reject.type = "submit";
    reject.name = "acao";
    reject.value = "rejeitar";
    actions.append(reject);
  }
  form.append(actions);
  return form;
}
function renderCandidates(data) {
  els.candidates.replaceChildren();
  if (data.nota.status !== "valida") {
    els.candidates.append(node("p", "conciliacao-empty", "Valide a nota na tela de Notas Fiscais antes de criar vínculos."));
    return;
  }
  if (!data.candidatas.length) {
    els.candidates.append(node("p", "conciliacao-empty", "Nenhuma OS sincronizada e compatível com esta nota."));
    return;
  }
  const ativos = (data.vinculos || []).filter(item => ["sugerida", "confirmada"].includes(item.status));
  const alocado = ativos.reduce((sum, item) => sum + BigInt(item.valorCentavos || 0), 0n);
  const restanteNota = BigInt(data.nota.valorBrutoCentavos || 0) - alocado;
  for (const ordem of data.candidatas) {
    const saldo = BigInt(ordem.saldoCentavos || 0);
    const item = node("article", "conciliacao-item");
    const top = node("div", "conciliacao-item__top");
    top.append(node("h3", "", ordem.codigo || ordem.osId));
    top.append(node("span", "conciliacao-item__status", "Disponível"));
    item.append(top);
    item.append(node("p", "", "Saldo da OS: " + formatCents(ordem.saldoCentavos)));
    const amount = saldo < restanteNota ? saldo : restanteNota;
    const form = node("form", "conciliacao-form");
    form.dataset.suggest = "";
    form.dataset.osId = ordem.osId;
    const label = node("label");
    label.append(document.createTextNode("Valor a vincular"));
    const input = node("input");
    input.type = "text";
    input.name = "valor";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.required = true;
    input.value = amount > 0n ? centsToInput(String(amount)) : "";
    label.append(input);
    form.append(label);
    const actions = node("div", "conciliacao-form__actions");
    const submit = node("button", "conciliacao-primary", "Criar sugestão");
    submit.type = "submit";
    actions.append(submit);
    form.append(actions);
    item.append(form);
    els.candidates.append(item);
  }
}
function renderLinks(data) {
  els.links.replaceChildren();
  if (!data.vinculos.length) {
    els.links.append(node("p", "conciliacao-empty", "Nenhum vínculo foi registrado para esta nota."));
    return;
  }
  const labels = { sugerida: "Em revisão", confirmada: "Confirmada", rejeitada: "Rejeitada", cancelada: "Cancelada", substituida: "Substituída" };
  for (const link of data.vinculos) {
    const item = node("article", "conciliacao-item");
    const top = node("div", "conciliacao-item__top");
    top.append(node("h3", "", link.codigo || "OS"));
    const status = node("span", "conciliacao-item__status", labels[link.status] || "Status indisponível");
    status.dataset.status = link.status;
    top.append(status);
    item.append(top);
    item.append(node("p", "", "Valor: " + formatCents(link.valorCentavos)));
    item.append(node("p", "", "Registrada em " + formatDateTime(link.criadoEm)));
    if (link.status === "confirmada") {
      item.append(node("p", "", "Confirmada em " + formatDateTime(link.confirmadoEm)));
      if (link.motivoConfirmacao) item.append(node("p", "", "Conferência: " + link.motivoConfirmacao));
    }
    if (link.status === "rejeitada") {
      item.append(node("p", "", "Rejeitada em " + formatDateTime(link.rejeitadaEm)));
      if (link.motivoRejeicao) item.append(node("p", "", "Motivo: " + link.motivoRejeicao));
    }
    if (link.status === "sugerida") {
      const form = makeActionForm("decision", "Motivo e observação");
      form.dataset.allocationId = link.id;
      item.append(form);
    }
    els.links.append(item);
  }
}
function render(data) {
  els.note.textContent = "Nota " + (data.nota.numero || data.nota.id) + " — " + (data.nota.tomadorNome || "Tomador não informado");
  els.status.textContent = "Status: " + (data.nota.status === "valida" ? "validada manualmente" : "pendente de validação") + " · valor " + formatCents(data.nota.valorBrutoCentavos);
  renderCandidates(data);
  renderLinks(data);
  if (data.listaLimitada) showMessage("A consulta está limitada aos primeiros 100 registros por seção.");
  else showMessage(data.nota.status === "valida"
    ? "Consulta concluída. Revise o tomador, os saldos e os valores antes de criar ou confirmar vínculos."
    : "A nota precisa ser conferida manualmente antes da conciliação.");
}
async function carregar() {
  if (!/^[1-9]\d{0,18}$/.test(id || "")) throw new Error("Identificador da nota inválido.");
  const response = await api("/fiscal/notas/" + encodeURIComponent(id) + "/conciliacao");
  render(await response.json());
}
async function sincronizarOrdens() {
  els.sync.disabled = true;
  showMessage("Lendo as OSs concluídas do novo ciclo…");
  try {
    const snapshot = await getDocs(query(collection(db, "ordens"), where("status", "==", "concluida")));
    const ids = snapshot.docs.filter(doc => doc.data().versaoFluxo === 2).map(doc => doc.id);
    if (!ids.length) {
      await carregar();
      showMessage("Não há OSs concluídas do novo ciclo para sincronizar.");
      return;
    }
    let sincronizadas = 0;
    let ignoradas = 0;
    let divergentes = 0;
    for (let i = 0; i < ids.length; i += 100) {
      const response = await api("/fiscal/ordens/sincronizar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ids.slice(i, i + 100) }),
      });
      const result = await response.json();
      sincronizadas += Number(result.sincronizadas || 0);
      ignoradas += Number(result.ignoradas || 0);
      divergentes += Number(result.divergentes || 0);
    }
    await carregar();
    showMessage("OSs sincronizadas: " + sincronizadas + ". Ignoradas: " + ignoradas + ". Com revisão divergente: " + divergentes + ".");
  } catch (error) {
    showMessage(error.message || "Não foi possível atualizar as OSs.", true);
  } finally {
    els.sync.disabled = false;
  }
}
async function enviarDecisao(endpoint, body, button) {
  if (button) button.disabled = true;
  try {
    await api(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await carregar();
    showMessage("A decisão foi registrada na conciliação.");
  } catch (error) {
    showMessage(error.message || "Não foi possível registrar a decisão.", true);
    if (button) button.disabled = false;
  }
}
els.sync.addEventListener("click", sincronizarOrdens);
els.candidates.addEventListener("submit", event => {
  const form = event.target.closest("[data-suggest]");
  if (!form) return;
  event.preventDefault();
  const valorCentavos = inputToCents(form.elements.valor.value);
  if (!valorCentavos) {
    showMessage("Informe um valor maior que zero, com até duas casas decimais.", true);
    return;
  }
  const button = event.submitter;
  enviarDecisao("/fiscal/notas/" + encodeURIComponent(id) + "/conciliacao/alocacoes", {
    osId: form.dataset.osId,
    valorCentavos,
  }, button);
});
els.links.addEventListener("submit", event => {
  const form = event.target.closest("[data-decision]");
  if (!form) return;
  event.preventDefault();
  const motivo = form.elements.motivo.value.trim();
  if (motivo.length < 8) {
    showMessage("Registre uma justificativa com pelo menos oito caracteres.", true);
    return;
  }
  const button = event.submitter;
  const action = button?.value;
  const idAlocacao = encodeURIComponent(form.dataset.allocationId);
  const suffix = action === "rejeitar" ? "/rejeitar" : "/confirmar";
  enviarDecisao("/fiscal/alocacoes/" + idAlocacao + suffix, { motivo }, button);
});
const sessao = await window.salvateckSessionReady;
if (sessao?.role === "admin") {
  try { await carregar(); }
  catch (error) { showMessage(error.message || "Não foi possível carregar a conciliação.", true); }
}
