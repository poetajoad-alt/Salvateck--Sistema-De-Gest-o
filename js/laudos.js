import { auth } from "./firebase-config.js";

const API_BASE = String(window.SALVATECK_INTEGRACOES_API || "http://127.0.0.1:3015").replace(/\/+$/, "");
const botaoNovo = document.querySelector("#laudos-new");
const dialog = document.querySelector("#laudos-dialog");
const form = document.querySelector("#laudos-form");
const closeButtons = [document.querySelector("#laudos-close"), document.querySelector("#laudos-cancel")];
const sourceInputs = [...document.querySelectorAll('input[name="origemLaudo"]')];
const osField = document.querySelector("#laudos-os-field");
const osInput = document.querySelector("#laudos-os-reference");
const searchOsButton = document.querySelector("#laudos-search-os");
const osResult = document.querySelector("#laudos-os-result");
const audioInput = document.querySelector("#laudos-audio");
const recordButton = document.querySelector("#laudos-record");
const recordLabel = document.querySelector("#laudos-record-label");
const recordStatus = document.querySelector("#laudos-record-status");
const photosInput = document.querySelector("#laudos-photos");
const fileList = document.querySelector("#laudos-file-list");
const status = document.querySelector("#laudos-form-status");
const records = document.querySelector("#laudos-records");
const empty = document.querySelector("#laudos-empty");
const listStatus = document.querySelector("#laudos-list-status");
const statusFilter = document.querySelector("#laudos-status-filter");
const summaryStatus = document.querySelector("#laudos-summary-status");
const summaryFields = {
  total: document.querySelector("#laudos-count-total"),
  rascunhos: document.querySelector("#laudos-count-rascunhos"),
  emRevisao: document.querySelector("#laudos-count-revisao"),
  emitidos: document.querySelector("#laudos-count-emitidos"),
  vinculadosOs: document.querySelector("#laudos-count-os"),
  avulsos: document.querySelector("#laudos-count-avulsos"),
};

let photoUrls = [];
let ordemSelecionada = null;
let rascunhoPendente = null;
let recordedAudioFile = null;
let recordingRequested = false;
let recordingPointerId = null;
let mediaRecorder = null;
let mediaStream = null;
let recordingChunks = [];

async function api(path, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sua sessão expirou. Entre novamente.");
  const token = await user.getIdToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    cache: "no-store",
  });
  let data = {};
  try { data = await response.json(); } catch { /* resposta inválida tratada abaixo */ }
  if (!response.ok) {
    const mensagens = {
      unauthenticated: "Sua sessão expirou. Entre novamente.",
      forbidden: "Sua conta não tem permissão para acessar os laudos.",
      firestore_unavailable: "Não foi possível consultar as ordens de serviço agora.",
      os_not_found: "Nenhuma ordem de serviço foi encontrada com essa referência.",
      os_ambigua: "Há mais de uma OS com essa referência. Use o código exato da ordem.",
      os_divergente: "A OS mudou durante a consulta. Busque novamente e tente outra vez.",
      laudo_unavailable: "O serviço de laudos está indisponível. Tente novamente.",
      material_inicial_ausente: "Informe o relato ou o sistema avaliado para criar um laudo avulso.",
      invalid_request: "Confira os dados informados e tente novamente.",
      anexo_invalido: "O arquivo não é compatível ou está danificado. Use foto JPG, PNG ou WebP, ou áudio WEBM, MP4, MP3, OGG ou WAV.",
      payload_too_large: "O arquivo excede o limite permitido: 10 MB por foto e 25 MB por áudio.",
      limite_anexos: "Este laudo permite até um áudio e cinco fotos.",
      storage_unavailable: "O armazenamento privado está indisponível. O rascunho foi preservado; tente enviar os anexos novamente.",
      laudo_nao_editavel: "Este rascunho não está mais aberto para receber anexos.",
      not_found: "O rascunho não foi encontrado. Atualize a lista e tente novamente.",
    };
    if (response.status === 401) throw new Error(mensagens.unauthenticated);
    if (response.status === 403) throw new Error(mensagens.forbidden);
    throw new Error(mensagens[data.status] || "Não foi possível concluir a operação. Tente novamente.");
  }
  return data;
}

function statusLabel(value) {
  return ({
    rascunho: "Em rascunho",
    em_processamento: "Em preparação",
    aguardando_revisao: "Em revisão",
    aprovado: "Aprovado",
    emitido: "Emitido",
    falha: "Falha na preparação",
    cancelado: "Cancelado",
  })[value] || "Situação indisponível";
}

function dataCurta(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Data indisponível" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(date);
}

async function carregarResumo() {
  if (summaryStatus) summaryStatus.textContent = "Atualizando indicadores…";
  try {
    const resumo = await api("/laudos/resumo");
    for (const [campo, elemento] of Object.entries(summaryFields)) {
      if (!elemento) continue;
      const valor = resumo[campo];
      elemento.textContent = typeof valor === "string" && /^\d+$/.test(valor)
        ? BigInt(valor).toLocaleString("pt-BR")
        : "—";
    }
    if (summaryStatus) summaryStatus.textContent = "Resumo geral dos registros.";
  } catch (error) {
    for (const elemento of Object.values(summaryFields)) if (elemento) elemento.textContent = "—";
    if (summaryStatus) summaryStatus.textContent = error.message || "Não foi possível carregar os indicadores.";
  }
}

async function carregarLaudos() {
  void carregarResumo();
  listStatus.textContent = "Carregando laudos…";
  records.replaceChildren();
  empty.hidden = true;
  try {
    const statusSelecionado = statusFilter.value === "revisao" ? "aguardando_revisao" : statusFilter.value;
    const filtro = statusSelecionado === "todos" ? "" : `&status=${encodeURIComponent(statusSelecionado)}`;
    const resultado = await api(`/laudos?limite=25${filtro}`);
    const itens = Array.isArray(resultado.itens) ? resultado.itens : [];
    empty.hidden = itens.length > 0;
    for (const laudo of itens) {
      const card = document.createElement("article");
      card.className = "laudos-record-card";
      const copy = document.createElement("span");
      copy.className = "laudos-record-card__copy";
      const title = document.createElement("strong");
      title.textContent = laudo.sistemaAvaliado || (laudo.origem === "os" ? `OS ${laudo.osReferencia}` : `Laudo ${laudo.id}`);
      const detail = document.createElement("span");
      detail.textContent = `${laudo.origem === "os" ? "Vinculado à OS" : "Avulso"} · Atualizado ${dataCurta(laudo.atualizadoEm)}`;
      const badge = document.createElement("span");
      badge.className = "laudos-record-card__status";
      badge.textContent = statusLabel(laudo.status);
      copy.append(title, detail);
      card.append(copy, badge);
      records.append(card);
    }
    listStatus.textContent = itens.length ? `Exibindo ${itens.length} laudo(s) recentes${resultado.temMais ? ". Há outros registros." : "."}` : "";
  } catch (error) {
    empty.hidden = true;
    listStatus.textContent = error.message || "Não foi possível carregar o histórico de laudos.";
  }
}

function mostrarResultadoOs(texto, ordem = null, erro = false) {
  ordemSelecionada = ordem ? { ...ordem, referencia: osInput.value.trim() } : null;
  osResult.replaceChildren();
  osResult.classList.toggle("is-error", erro);
  const title = document.createElement("strong");
  title.textContent = ordem ? `${ordem.codigo} — ${ordem.titulo}` : texto;
  osResult.append(title);
  if (ordem) {
    const detail = document.createElement("span");
    detail.textContent = [ordem.status, ordem.condominioNome, ordem.clienteNome, ...(ordem.servicos || [])].filter(Boolean).join(" · ") || "OS localizada";
    osResult.append(detail);
  }
  osResult.hidden = false;
}

async function buscarOrdem() {
  const referencia = osInput.value.trim();
  ordemSelecionada = null;
  if (!referencia) {
    mostrarResultadoOs("Informe o código ou número da OS.", null, true);
    osInput.focus();
    return;
  }
  searchOsButton.disabled = true;
  searchOsButton.textContent = "Buscando…";
  try {
    const resultado = await api(`/laudos/ordens?referencia=${encodeURIComponent(referencia)}`);
    mostrarResultadoOs("", resultado.ordem);
  } catch (error) {
    mostrarResultadoOs(error.message || "Não foi possível localizar a OS.", null, true);
  } finally {
    searchOsButton.disabled = false;
    searchOsButton.textContent = "Buscar OS";
  }
}

function origemAtual() {
  return sourceInputs.find(input => input.checked)?.value || "os";
}

function atualizarOrigem() {
  const origem = origemAtual();
  osField.hidden = origem !== "os";
  osInput.required = origem === "os";
  ordemSelecionada = null;
  osResult.hidden = true;
  document.querySelectorAll("[data-source-card]").forEach(card => {
    card.classList.toggle("is-selected", card.dataset.sourceCard === origem);
  });
  status.hidden = true;
}

function tamanhoLegivel(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function liberarUrls() {
  photoUrls.forEach(url => URL.revokeObjectURL(url));
  photoUrls = [];
}

function adicionarArquivo(nome, detalhe, imagemUrl = null) {
  const item = document.createElement("div");
  item.className = "laudos-file";
  if (imagemUrl) {
    const img = document.createElement("img");
    img.src = imagemUrl;
    img.alt = "Prévia da foto selecionada";
    item.append(img);
  } else {
    const icon = document.createElement("span");
    icon.className = "laudos-file__icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "♪";
    item.append(icon);
  }
  const copy = document.createElement("span");
  copy.className = "laudos-file__copy";
  const title = document.createElement("strong");
  title.textContent = nome;
  const subtitle = document.createElement("span");
  subtitle.textContent = detalhe;
  copy.append(title, subtitle);
  item.append(copy);
  fileList.append(item);
}

function atualizarArquivos() {
  liberarUrls();
  fileList.replaceChildren();
  const audio = recordedAudioFile || audioInput.files?.[0];
  if (audio) adicionarArquivo(audio.name, `Áudio · ${tamanhoLegivel(audio.size)}`);
  for (const foto of photosInput.files || []) {
    const url = URL.createObjectURL(foto);
    photoUrls.push(url);
    adicionarArquivo(foto.name, `Foto · ${tamanhoLegivel(foto.size)}`, url);
  }
}

function atualizarBotaoGravacao(gravando = false) {
  recordButton.classList.toggle("is-recording", gravando);
  recordButton.setAttribute("aria-pressed", String(gravando));
  recordLabel.textContent = gravando ? "Solte para finalizar" : "Segure para falar";
}

function encerrarMicrofone() {
  mediaStream?.getTracks().forEach(track => track.stop());
  mediaStream = null;
}

async function iniciarGravacao(event) {
  if (recordingRequested || mediaRecorder?.state === "recording") return;
  if (event?.type === "pointerdown" && event.button !== 0) return;

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    recordStatus.textContent = "A gravação pelo microfone não está disponível neste navegador. Você ainda pode escolher um arquivo de áudio.";
    recordStatus.classList.add("is-error");
    return;
  }

  recordingRequested = true;
  if (Number.isInteger(event?.pointerId)) {
    recordingPointerId = event.pointerId;
    try { recordButton.setPointerCapture(event.pointerId); } catch { /* o botão continua utilizável sem captura */ }
  }
  recordStatus.classList.remove("is-error");
  recordStatus.classList.add("is-active");
  recordStatus.textContent = "Conectando ao microfone…";
  recordLabel.textContent = "Preparando microfone…";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!recordingRequested) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    mediaStream = stream;
    const tipo = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
      .find(item => MediaRecorder.isTypeSupported?.(item));
    mediaRecorder = tipo ? new MediaRecorder(stream, { mimeType: tipo }) : new MediaRecorder(stream);
    recordingChunks = [];
    mediaRecorder.addEventListener("dataavailable", item => {
      if (item.data?.size) recordingChunks.push(item.data);
    });
    mediaRecorder.addEventListener("stop", () => {
      const blob = new Blob(recordingChunks, { type: mediaRecorder.mimeType || "audio/webm" });
      if (blob.size) {
        const extensao = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
        recordedAudioFile = new File([blob], `relato-de-voz-${Date.now()}.${extensao}`, { type: blob.type });
        audioInput.value = "";
        atualizarArquivos();
        recordStatus.textContent = "Áudio gravado e pronto para a próxima etapa.";
      } else {
        recordStatus.textContent = "Não foi possível guardar esta gravação. Tente novamente.";
        recordStatus.classList.add("is-error");
      }
      encerrarMicrofone();
      mediaRecorder = null;
      recordingChunks = [];
      atualizarBotaoGravacao(false);
      recordStatus.classList.remove("is-active");
    }, { once: true });
    mediaRecorder.start();
    atualizarBotaoGravacao(true);
    recordStatus.textContent = "Gravando. Solte o botão para encerrar.";
  } catch {
    recordingRequested = false;
    recordingPointerId = null;
    encerrarMicrofone();
    atualizarBotaoGravacao(false);
    recordStatus.classList.remove("is-active");
    recordStatus.classList.add("is-error");
    recordStatus.textContent = "Não foi possível acessar o microfone. Confira a permissão do navegador e tente novamente.";
  }
}

function finalizarGravacao() {
  if (!recordingRequested && mediaRecorder?.state !== "recording") return;
  recordingRequested = false;
  recordingPointerId = null;
  if (mediaRecorder?.state === "recording") {
    recordLabel.textContent = "Finalizando gravação…";
    recordStatus.textContent = "Finalizando o áudio…";
    mediaRecorder.stop();
  } else if (mediaStream) {
    encerrarMicrofone();
    atualizarBotaoGravacao(false);
    recordStatus.classList.remove("is-active");
  } else {
    atualizarBotaoGravacao(false);
    recordStatus.classList.remove("is-active");
    recordStatus.textContent = "Gravação cancelada.";
  }
}

function abrirDialog() {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  window.setTimeout(() => sourceInputs[0]?.focus(), 0);
}

function fecharDialog() {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

botaoNovo.addEventListener("click", abrirDialog);
closeButtons.forEach(button => button.addEventListener("click", fecharDialog));
sourceInputs.forEach(input => input.addEventListener("change", atualizarOrigem));
searchOsButton.addEventListener("click", buscarOrdem);
osInput.addEventListener("input", () => {
  ordemSelecionada = null;
  osResult.hidden = true;
});
audioInput.addEventListener("change", atualizarArquivos);
photosInput.addEventListener("change", atualizarArquivos);

recordButton.addEventListener("pointerdown", iniciarGravacao);
recordButton.addEventListener("pointerup", finalizarGravacao);
recordButton.addEventListener("pointercancel", finalizarGravacao);
recordButton.addEventListener("lostpointercapture", finalizarGravacao);
recordButton.addEventListener("keydown", event => {
  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
    event.preventDefault();
    iniciarGravacao(event);
  }
});
recordButton.addEventListener("keyup", event => {
  if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    finalizarGravacao();
  }
});
window.addEventListener("blur", finalizarGravacao);
audioInput.addEventListener("change", () => {
  if (audioInput.files?.length) {
    recordedAudioFile = null;
    recordStatus.classList.remove("is-error", "is-active");
    recordStatus.textContent = "Arquivo de áudio selecionado.";
  }
});

dialog.addEventListener("click", event => {
  if (event.target === dialog) fecharDialog();
});

dialog.addEventListener("close", () => {
  finalizarGravacao();
  status.hidden = true;
});

function anexosSelecionados() {
  const audio = recordedAudioFile || audioInput.files?.[0] || null;
  return [...(audio ? [audio] : []), ...Array.from(photosInput.files || [])];
}

async function enviarAnexo(laudoId, arquivo) {
  return api(`/laudos/${encodeURIComponent(laudoId)}/anexos`, {
    method: "POST",
    headers: {
      "Content-Type": arquivo.type,
      "X-File-Name": encodeURIComponent(arquivo.name),
    },
    body: arquivo,
  });
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const origem = origemAtual();
  const relato = document.querySelector("#laudos-notes").value.trim();
  const sistemaAvaliado = document.querySelector("#laudos-subject").value.trim();
  const arquivos = anexosSelecionados();
  const temMaterialAvulso = Boolean(relato || sistemaAvaliado || arquivos.length);

  status.classList.remove("is-error");
  status.hidden = false;
  if (origem === "os" && !osInput.value.trim()) {
    status.textContent = "Informe a referência da ordem de serviço para continuar.";
    status.classList.add("is-error");
    osInput.focus();
    return;
  }
  if (origem === "avulso" && !temMaterialAvulso) {
    status.textContent = "Adicione um relato, um áudio ou pelo menos uma foto para começar o laudo avulso.";
    status.classList.add("is-error");
    document.querySelector("#laudos-notes").focus();
    return;
  }
  if (origem === "os" && (!ordemSelecionada || ordemSelecionada.referencia !== osInput.value.trim())) {
    status.textContent = "Busque e confirme a ordem de serviço antes de salvar o rascunho.";
    status.classList.add("is-error");
    searchOsButton.focus();
    return;
  }
  if (arquivos.filter(file => file.type.startsWith("audio/")).length > 1 ||
      arquivos.filter(file => file.type.startsWith("image/")).length > 5) {
    status.textContent = "Envie até um áudio e cinco fotos por rascunho.";
    status.classList.add("is-error");
    return;
  }

  const payload = {
    origem,
    sistemaAvaliado,
    relato,
    ...(origem === "os" ? { osReferencia: ordemSelecionada.referencia, osFirebaseId: ordemSelecionada.id } : {}),
    ...(origem === "avulso" && arquivos.length ? { anexosPendentes: true } : {}),
  };
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = rascunhoPendente ? "Retomando rascunho…" : "Salvando…";
  try {
    let salvo;
    if (rascunhoPendente) {
      const atualizacao = { ...payload, versao: rascunhoPendente.versao };
      delete atualizacao.anexosPendentes;
      salvo = await api(`/laudos/${encodeURIComponent(rascunhoPendente.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(atualizacao),
      });
    } else {
      salvo = await api("/laudos/rascunhos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    rascunhoPendente = { id: salvo.id, versao: salvo.versao };
    for (const arquivo of arquivos) await enviarAnexo(salvo.id, arquivo);
    await carregarLaudos();
    listStatus.textContent = arquivos.length
      ? `Rascunho ${salvo.id} salvo com ${arquivos.length} anexo(s).`
      : `Rascunho ${salvo.id} salvo.`;
    rascunhoPendente = null;
    recordedAudioFile = null;
    form.reset();
    atualizarOrigem();
    atualizarArquivos();
    fecharDialog();
  } catch (error) {
    status.textContent = error.message || "Não foi possível salvar o rascunho.";
    if (rascunhoPendente) status.textContent += " O rascunho foi mantido; corrija o arquivo ou tente reenviar.";
    status.classList.add("is-error");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Preparar informações";
  }
});

atualizarOrigem();
statusFilter.addEventListener("change", carregarLaudos);
if (window.salvateckSessionReady) window.salvateckSessionReady.then(carregarLaudos).catch(() => { listStatus.textContent = "Entre como administrador para consultar os laudos."; });
