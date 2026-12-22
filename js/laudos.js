const botaoNovo = document.querySelector("#laudos-new");
const dialog = document.querySelector("#laudos-dialog");
const form = document.querySelector("#laudos-form");
const closeButtons = [document.querySelector("#laudos-close"), document.querySelector("#laudos-cancel")];
const sourceInputs = [...document.querySelectorAll('input[name="origemLaudo"]')];
const osField = document.querySelector("#laudos-os-field");
const osInput = document.querySelector("#laudos-os-reference");
const audioInput = document.querySelector("#laudos-audio");
const photosInput = document.querySelector("#laudos-photos");
const fileList = document.querySelector("#laudos-file-list");
const status = document.querySelector("#laudos-form-status");

let photoUrls = [];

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
  const audio = audioInput.files?.[0];
  if (audio) adicionarArquivo(audio.name, `Áudio · ${tamanhoLegivel(audio.size)}`);
  for (const foto of photosInput.files || []) {
    const url = URL.createObjectURL(foto);
    photoUrls.push(url);
    adicionarArquivo(foto.name, `Foto · ${tamanhoLegivel(foto.size)}`, url);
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

dialog.addEventListener("click", event => {
  if (event.target === dialog) fecharDialog();
});

dialog.addEventListener("close", () => {
  status.hidden = true;
});

form.addEventListener("submit", event => {
  event.preventDefault();
  const origem = origemAtual();
  const relato = document.querySelector("#laudos-notes").value.trim();
  const temAudio = Boolean(audioInput.files?.length);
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
