import { auth } from "./firebase-config.js";

const API_BASE = String(window.SALVATECK_INTEGRACOES_API || "http://127.0.0.1:3015").replace(/\/+$/, "");
const els = {
  rows: document.getElementById("fiscal-rows"), search: document.getElementById("fiscal-search"),
  status: document.getElementById("fiscal-status"), from: document.getElementById("fiscal-from"),
  to: document.getElementById("fiscal-to"), clear: document.getElementById("fiscal-clear"),
  refresh: document.getElementById("fiscal-refresh"), count: document.getElementById("fiscal-result-count"),
  empty: document.getElementById("fiscal-empty"), message: document.getElementById("fiscal-message"),
  prev: document.getElementById("fiscal-prev"), next: document.getElementById("fiscal-next"),
  page: document.getElementById("fiscal-page-label"), modal: document.getElementById("fiscal-modal"),
  detail: document.getElementById("fiscal-detail-content"),
};
const state = { page: 1, limit: 25, items: [], hasMore: false, request: 0 };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function cents(value) {
  if (value === null || value === undefined || !/^\d+$/.test(String(value))) return "—";
  const amount = BigInt(value);
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(amount) / 100);
}
function date(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(parsed);
}
function dateTime(value) {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(parsed);
}
function statusLabel(value) {
  return ({ pendente_validacao: "Pendente de validação", valida: "Conferida manualmente", cancelada: "Cancelada", substituida: "Substituída" })[value] || "Status indisponível";
}
function feedback(message = "", isError = false) {
  els.message.textContent = message;
  els.message.hidden = !message;
  els.message.classList.toggle("is-error", isError);
}
async function api(path, options = {}) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("Sua sessão expirou. Entre novamente.");
  const token = await currentUser.getIdToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    cache: "no-store",
  });
  if (!response.ok) {
    let status = "";
    try { status = (await response.json()).status || ""; } catch { /* resposta binária/sem corpo */ }
    if (response.status === 401 || response.status === 403) throw new Error("A sessão não tem permissão para consultar documentos fiscais.");
    if (response.status === 404) throw new Error("Nota ou documento não encontrado.");
    if (response.status === 409 && status === "nota_inelegivel_para_validacao") throw new Error("A nota ainda tem pendências, conflito ou falta de XML arquivado. Revise os dados antes de validar.");
    if (status === "fiscal_unavailable") throw new Error("O serviço fiscal está indisponível. Tente novamente em alguns instantes.");
    throw new Error("Não foi possível concluir a consulta. Tente novamente.");
  }
  return response;
}
function visibleItems() {
  const query = els.search.value.trim().toLocaleLowerCase("pt-BR");
  return state.items.filter(item => !query || [item.numero, item.tomadorNome, item.tomadorDocumento].some(value => String(value || "").toLocaleLowerCase("pt-BR").includes(query)));
}
function renderRows() {
  const items = visibleItems();
  els.rows.replaceChildren();
  els.empty.hidden = items.length !== 0;
  if (!items.length) {
    els.rows.innerHTML = '<tr><td colspan="6" class="fiscal-loading">Nenhuma nota nesta página.</td></tr>';
  } else {
    els.rows.innerHTML = items.map(item => {
      const docs = Array.isArray(item.documentos) ? item.documentos : [];
      const formatos = docs.map(doc => String(doc.formato).toUpperCase()).join(" · ") || "Sem arquivo";
      return `<tr>
        <td data-label="Nota"><span class="fiscal-note-id">ID ${escapeHtml(item.id)}</span><span class="fiscal-note-num">Nº ${escapeHtml(item.numero || "—")}</span></td>
        <td data-label="Tomador"><span class="fiscal-tomador">${escapeHtml(item.tomadorNome || "Tomador não informado")}</span><span class="fiscal-subline">${escapeHtml(item.tomadorDocumento || "Documento não informado")}</span></td>
        <td data-label="Emissão">${escapeHtml(date(item.emitidaEm))}</td><td data-label="Valor da nota">${escapeHtml(cents(item.valorBrutoCentavos))}</td>
        <td data-label="Status"><span class="fiscal-status" data-status="${escapeHtml(item.status)}">${escapeHtml(statusLabel(item.status))}</span>${item.possuiConflito ? '<span class="fiscal-conflict">Conflito de importação</span>' : ""}</td>
        <td data-label="Documentos"><button type="button" class="fiscal-open" data-note-id="${escapeHtml(item.id)}" aria-label="Abrir detalhes da nota ${escapeHtml(item.numero || item.id)}">Ver nota <span class="fiscal-subline">${escapeHtml(formatos)}</span></button></td>
      </tr>`;
    }).join("");
  }
  els.count.textContent = `${items.length} ${items.length === 1 ? "nota exibida" : "notas exibidas"}${els.search.value.trim() ? " nesta página" : ""}`;
  els.page.textContent = `Página ${state.page}`;
  els.prev.disabled = state.page <= 1;
  els.next.disabled = !state.hasMore;
}
async function loadNotes({ reset = false } = {}) {
  if (reset) state.page = 1;
  const requestId = ++state.request;
  els.refresh.disabled = true;
  els.rows.innerHTML = '<tr><td colspan="6" class="fiscal-loading">Carregando notas fiscais…</td></tr>';
  els.empty.hidden = true;
  feedback();
  const params = new URLSearchParams({ pagina: String(state.page), limite: String(state.limit) });
  if (els.status.value) params.set("status", els.status.value);
  if (els.from.value) params.set("de", els.from.value);
  if (els.to.value) params.set("ate", els.to.value);
  try {
    const response = await api(`/fiscal/notas?${params}`);
    const payload = await response.json();
    if (requestId !== state.request) return;
    state.items = Array.isArray(payload.itens) ? payload.itens : [];
    state.hasMore = payload.temMais === true;
    renderRows();
  } catch (error) {
    if (requestId !== state.request) return;
    state.items = []; state.hasMore = false;
    els.rows.innerHTML = '<tr><td colspan="6" class="fiscal-loading">Não foi possível carregar as notas.</td></tr>';
    els.count.textContent = "Consulta indisponível";
    const message = error instanceof TypeError
      ? "Falha ao conectar à API. Confira se o Docker da API está ativo e se a origem do Live Server está autorizada em FISCAL_WEB_ORIGINS."
      : error.message || "Não foi possível consultar as notas fiscais.";
    feedback(message, true);
  } finally {
    if (requestId === state.request) els.refresh.disabled = false;
  }
}
function field(label, value, wide = false) {
  return `<div class="fiscal-detail-field${wide ? " fiscal-detail-field--wide" : ""}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || "—")}</strong></div>`;
}
function showDetail(note) {
  const docs = Array.isArray(note.documentos) ? note.documentos : [];
  const docHtml = ["xml", "pdf"].map(format => {
    const doc = docs.find(item => item.formato === format);
    if (!doc) return "";
    const size = Number(doc.tamanhoBytes);
    const sizeLabel = Number.isFinite(size) ? `${new Intl.NumberFormat("pt-BR").format(size)} bytes` : "Tamanho não informado";
    return `<article class="fiscal-document"><div class="fiscal-document__meta"><strong>Arquivo ${format.toUpperCase()}</strong><span>${escapeHtml(sizeLabel)} · armazenado em área privada</span></div><button type="button" class="fiscal-download" data-format="${format}" data-note-id="${escapeHtml(note.id)}">Baixar ${format.toUpperCase()}</button></article>`;
  }).join("");
  const warning = note.possuiConflito ? '<p class="fiscal-detail-warning">Há um conflito de importação associado a esta nota. Confira os dados antes de usar o documento.</p>' : "";
  const possuiXml = docs.some(item => item.formato === "xml");
  const validationHtml = note.status === "pendente_validacao"
    ? (note.possuiConflito || !possuiXml
      ? '<section class="fiscal-validation"><h3>Validação manual</h3><p class="fiscal-detail-warning">Resolva o conflito e arquive o XML antes de marcar a nota como conferida.</p></section>'
      : '<section class="fiscal-validation"><h3>Validação manual</h3><p>Confira o XML, o tomador, o prestador, o ambiente e os valores. A ação registra a sua revisão e libera a nota para conciliação.</p><form data-validate-note><label class="fiscal-filter"><span>O que foi conferido?</span><textarea name="motivo" minlength="8" maxlength="500" required placeholder="Descreva a conferência realizada"></textarea></label><button class="fiscal-download" type="submit">Marcar nota como conferida</button></form></section>')
    : (note.status === "valida" && note.motivoValidacao
      ? '<section class="fiscal-validation"><h3>Validação registrada</h3><p>' + escapeHtml(note.motivoValidacao) + '</p>' + (note.validadaEm ? '<p class="fiscal-validation__time">Registrada em ' + escapeHtml(dateTime(note.validadaEm)) + '.</p>' : "") + '</section>'
      : "");
  els.detail.innerHTML = `${warning}<div class="fiscal-detail-grid">
    ${field("Número da nota", note.numero)}${field("Status", statusLabel(note.status))}
    ${field("Emitida em", date(note.emitidaEm))}${field("Ambiente", note.ambiente === "producao" ? "Produção" : "Homologação")}
    ${field("Tomador", note.tomadorNome)}${field("Documento do tomador", note.tomadorDocumento)}
    ${field("Prestador", note.prestadorDocumento)}${field("Valor bruto", cents(note.valorBrutoCentavos))}
    ${field("Valor líquido", cents(note.valorLiquidoCentavos))}${field("Retenções", cents(note.retencoesCentavos))}
    ${field("Chave de acesso", note.chaveAcesso, true)}${field("Descrição do serviço", note.descricaoServico, true)}
  </div>${validationHtml}<section class="fiscal-documents"><h3>Documentos disponíveis</h3>${docHtml || '<p class="fiscal-detail-warning">Esta nota ainda não possui XML ou PDF arquivado.</p>'}</section><a class="fiscal-download fiscal-detail-action" href="cobrancas.html?nota=${encodeURIComponent(note.id)}">Configurar cobrança</a><a class="fiscal-download fiscal-detail-action" href="conciliacao-fiscal.html?nota=${encodeURIComponent(note.id)}">Consultar conciliação de OSs</a>`;
  els.modal.hidden = false;
  document.body.style.overflow = "hidden";
  els.modal.querySelector("[data-close-detail]")?.focus();
}
async function openDetail(id, button) {
  state.detailId = id;
  els.detail.innerHTML = '<p class="fiscal-loading">Carregando dados da nota…</p>';
  els.modal.hidden = false;
  document.body.style.overflow = "hidden";
  try { showDetail(await (await api(`/fiscal/notas/${encodeURIComponent(id)}`)).json()); }
  catch (error) { els.detail.innerHTML = `<p class="fiscal-detail-warning">${escapeHtml(error.message)}</p>`; }
  button?.blur();
}
function closeDetail() { els.modal.hidden = true; document.body.style.overflow = ""; }
async function downloadDocument(button) {
  const { noteId, format } = button.dataset;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = "Baixando…";
  try {
    const response = await api(`/fiscal/notas/${encodeURIComponent(noteId)}/documentos/${encodeURIComponent(format)}`);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `nfse-${noteId}.${format}`;
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { feedback(error.message || "Não foi possível baixar o documento.", true); }
  finally { button.disabled = false; button.textContent = originalText; }
}

async function validarNota(form) {
  const button = form.querySelector('button[type="submit"]');
  const motivo = form.elements.motivo.value.trim();
  button.disabled = true;
  try {
    const response = await api("/fiscal/notas/" + encodeURIComponent(state.detailId) + "/validar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motivo }),
    });
    const result = await response.json();
    closeDetail();
    await loadNotes();
    feedback("Nota " + result.id + " marcada como conferida. A validação foi registrada.");
  } catch (error) {
    feedback(error.message || "Não foi possível registrar a validação.", true);
    button.disabled = false;
  }
}

els.refresh.addEventListener("click", () => loadNotes());
els.status.addEventListener("change", () => loadNotes({ reset: true }));
els.from.addEventListener("change", () => loadNotes({ reset: true }));
els.to.addEventListener("change", () => loadNotes({ reset: true }));
els.search.addEventListener("input", renderRows);
els.clear.addEventListener("click", () => { els.search.value = ""; els.status.value = ""; els.from.value = ""; els.to.value = ""; loadNotes({ reset: true }); });
els.prev.addEventListener("click", () => { if (state.page > 1) { state.page--; loadNotes(); } });
els.next.addEventListener("click", () => { if (state.hasMore) { state.page++; loadNotes(); } });
els.rows.addEventListener("click", event => { const button = event.target.closest("[data-note-id]"); if (button) openDetail(button.dataset.noteId, button); });
els.detail.addEventListener("click", event => { const button = event.target.closest("[data-format]"); if (button) downloadDocument(button); });
els.detail.addEventListener("submit", event => {
  const form = event.target.closest("[data-validate-note]");
  if (!form) return;
  event.preventDefault();
  validarNota(form);
});
els.modal.addEventListener("click", event => { if (event.target.closest("[data-close-detail]")) closeDetail(); });
document.addEventListener("keydown", event => { if (event.key === "Escape" && !els.modal.hidden) closeDetail(); });

window.salvateckSessionReady?.then(session => {
  if (session?.role === "admin") loadNotes();
}).catch(() => feedback("Não foi possível validar o acesso à consulta fiscal.", true));
