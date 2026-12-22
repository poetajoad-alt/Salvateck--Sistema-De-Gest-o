const botaoNovo = document.querySelector("#laudos-new");
const dialog = document.querySelector("#laudos-dialog");
const form = document.querySelector("#laudos-form");
const closeButtons = [document.querySelector("#laudos-close"), document.querySelector("#laudos-cancel")];
const sourceInputs = [...document.querySelectorAll('input[name="origemLaudo"]')];
const osField = document.querySelector("#laudos-os-field");
const osInput = document.querySelector("#laudos-os-reference");
const audioInput = document.querySelector("#laudos-audio");
const recordButton = document.querySelector("#laudos-record");
const recordLabel = document.querySelector("#laudos-record-label");
const recordStatus = document.querySelector("#laudos-record-status");
const photosInput = document.querySelector("#laudos-photos");
const fileList = document.querySelector("#laudos-file-list");
const status = document.querySelector("#laudos-form-status");

let photoUrls = [];
let recordedAudioFile = null;
let recordingRequested = false;
let recordingPointerId = null;
let mediaRecorder = null;
let mediaStream = null;
let recordingChunks = [];

function origemAtual() {
  return sourceInputs.find(input => input.checked)?.value || "os";
}

function atualizarOrigem() {
  const origem = origemAtual();
  osField.hidden = origem !== "os";
  osInput.required = origem === "os";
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

form.addEventListener("submit", event => {
  event.preventDefault();
  const origem = origemAtual();
  const relato = document.querySelector("#laudos-notes").value.trim();
  const temAudio = Boolean(recordedAudioFile || audioInput.files?.length);
  const temFotos = Boolean(photosInput.files?.length);
  const temMaterialAvulso = Boolean(relato || temAudio || temFotos);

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

  status.textContent = "As informações foram organizadas nesta tela. A geração do rascunho será conectada ao fluxo de laudos na próxima etapa.";
});

atualizarOrigem();
