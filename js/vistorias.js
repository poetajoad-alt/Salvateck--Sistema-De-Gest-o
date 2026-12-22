import { pertenceAoNovoCiclo } from "./ciclo-operacional.mjs";
import "./auth-guard.js";

import {
  collection,
  getDocs,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

import { db } from "./firebase-config.js";

/* =========================================
   CONFIGURAÇÕES
========================================= */

const INSPECTIONS_PER_PAGE = 10;

/* =========================================
   CONFIGURAÇÕES DE EXIBIÇÃO
========================================= */

const inspectionTypeConfig = {
  preventive: {
    nome: "Preventiva",
  },

  initial: {
    nome: "Inicial ou diagnóstico",
  },

  return: {
    nome: "Retorno",
  },

  emergency: {
    nome: "Emergencial",
  },
};

const inspectionPriorityConfig = {
  low: {
    nome: "Baixa",
    classe: "priority--low",
  },

  normal: {
    nome: "Normal",
    classe: "priority--normal",
  },

  high: {
    nome: "Alta",
    classe: "priority--high",
  },

  critical: {
    nome: "Crítica",
    classe: "priority--critical",
  },
};

const viewConfig = {
  all: {
    eyebrow: "Acompanhamento técnico",
    title: "Todas as vistorias",
  },

  scheduled: {
    eyebrow: "Próximos atendimentos",
    title: "Vistorias programadas",
  },

  progress: {
    eyebrow: "Execução técnica",
    title: "Vistorias em andamento",
  },

  pending: {
    eyebrow: "Atenção necessária",
    title: "Vistorias com pendências",
  },

  "completed-month": {
    eyebrow: "Histórico do mês",
    title: "Vistorias concluídas no mês",
  },

  validation: {
    eyebrow: "Validação administrativa",
    title: "Vistorias aguardando validação",
  },

  overdue: {
    eyebrow: "Atenção necessária",
    title: "Vistorias atrasadas",
  },
};

/* =========================================
   ELEMENTOS
========================================= */

const backToMainButton = document.getElementById("back-to-main-button");

const inspectionsPageTitle = document.getElementById("inspections-page-title");

const inspectionsIntroBadge = document.getElementById(
  "inspections-intro-badge",
);

const inspectionsIntroTitle = document.getElementById(
  "inspections-intro-title",
);

const inspectionsIntroDescription = document.getElementById(
  "inspections-intro-description",
);

const newInspectionButton = document.getElementById("new-inspection-button");

const summaryScheduled = document.getElementById("summary-scheduled");

const summaryProgress = document.getElementById("summary-progress");

const summaryCritical = document.getElementById("summary-critical");

const summaryCompleted = document.getElementById("summary-completed");

const summaryValidation = document.getElementById("summary-validation");

const inspectionsOverviewHint = document.getElementById(
  "inspections-overview-hint",
);

const inspectionsTools = document.querySelector(".inspections-tools");

const inspectionsContent = document.querySelector(".inspections-content");

const viewButtons = document.querySelectorAll("[data-inspection-view]");

const inspectionsSearch = document.getElementById("inspections-search");

const openFilterButton = document.getElementById("open-filter-button");

const closeFilterButton = document.getElementById("close-filter-button");

const filterPanel = document.getElementById("filter-panel");

const activeFilterCount = document.getElementById("active-filter-count");

const activeFiltersList = document.getElementById("active-filters-list");

const typeFilter = document.getElementById("type-filter");

const priorityFilter = document.getElementById("priority-filter");

const periodFilter = document.getElementById("period-filter");

const clearFiltersButton = document.getElementById("clear-filters-button");

const applyFiltersButton = document.getElementById("apply-filters-button");

const clearEmptyFiltersButton = document.getElementById(
  "clear-empty-filters-button",
);

const inspectionsContentEyebrow = document.getElementById(
  "inspections-content-eyebrow",
);

const inspectionsContentTitle = document.getElementById(
  "inspections-content-title",
);

const inspectionsCount = document.getElementById("inspections-count");

const inspectionsList = document.getElementById("inspections-list");

const loadMoreButton = document.getElementById("load-more-button");

const emptyState = document.getElementById("empty-state");

const inspectionItemTemplate = document.getElementById(
  "inspection-item-template",
);

const feedbackMessage = document.getElementById("feedback-message");

/* =========================================
   ESTADO
========================================= */

let currentSession = null;

let inspectionOrders = [];

let currentView = "";

let currentLimit = INSPECTIONS_PER_PAGE;

let appliedFilters = {
  tipo: "",
  prioridade: "",
  periodo: "",
};

let feedbackTimeout;

/* =========================================
   FUNÇÕES AUXILIARES
========================================= */

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function cleanText(value) {
  return String(value || "").trim();
}

function clampNumber(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value) || 0));
}

function getStartOfDay(date = new Date()) {
  const result = new Date(date);

  result.setHours(0, 0, 0, 0);

  return result;
}

function parseLocalDate(value) {
  if (!value) {
    return null;
  }

  if (typeof value.toDate === "function") {
    const date = value.toDate();

    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (value instanceof Date) {
    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
  }

  const dateValue = String(value).split("T")[0];

  const date = new Date(`${dateValue}T12:00:00`);

  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = parseLocalDate(value);

  if (!date) {
    return "Data não informada";
  }

  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function isCurrentMonth(value) {
  const date = parseLocalDate(value);

  const today = new Date();

  if (!date) {
    return false;
  }

  return (
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  );
}

function formatQuantity(quantity, singular, plural) {
  const value = Number(quantity) || 0;

  return value === 1 ? `1 ${singular}` : `${value} ${plural}`;
}

function formatInspectionQuantity(quantity) {
  return formatQuantity(quantity, "vistoria", "vistorias");
}
function showFeedback(message) {
  window.clearTimeout(feedbackTimeout);

  feedbackMessage.textContent = message;

  feedbackMessage.hidden = false;

  feedbackTimeout = window.setTimeout(() => {
    feedbackMessage.hidden = true;
  }, 3000);
}

function renderProfileExperience() {
  const isFuncionario = currentSession.role === "funcionario";

  document.body.dataset.profile = currentSession.role;

  backToMainButton.href = `principal.html?perfil=${currentSession.role}`;

  newInspectionButton.hidden = isFuncionario;

  if (!isFuncionario) {
    return;
  }

  document.title = "Minhas Vistorias | Salvateck";

  inspectionsPageTitle.textContent = "Minhas Vistorias";

  inspectionsIntroBadge.textContent = "Área do funcionário";

  inspectionsIntroTitle.textContent = "Vistorias atribuídas a você";

  inspectionsIntroDescription.textContent =
    "Acompanhe as vistorias sob sua responsabilidade, consulte os dados do atendimento e acesse a execução técnica.";

  viewConfig.all.eyebrow = "Sua operação";

  viewConfig.all.title = "Minhas vistorias";

  viewConfig.scheduled.eyebrow = "Próximos atendimentos";

  viewConfig.scheduled.title = "Minhas vistorias programadas";

  viewConfig.progress.eyebrow = "Execução técnica";

  viewConfig.progress.title = "Minhas vistorias em andamento";

  viewConfig.pending.eyebrow = "Revisão necessária";

  viewConfig.pending.title = "Minhas vistorias devolvidas";

  viewConfig.validation.eyebrow = "Execução enviada";

  viewConfig.validation.title = "Minhas vistorias aguardando validação";

  const returnedSummaryLabel = document.querySelector(
    '[data-inspection-view="pending"] span',
  );

  if (returnedSummaryLabel) {
    returnedSummaryLabel.textContent = "Devolvidas";
  }
}

/* =========================================
   LEITURA DAS ORDENS
========================================= */

async function loadInspectionOrdersFromFirestore() {
  const ordersReference = collection(db, "ordens");

  let inspectionsQuery = query(
    ordersReference,
    where("tipoAtendimento", "==", "vistoria"),
  );

  if (currentSession.role === "funcionario") {
    inspectionsQuery = query(
      ordersReference,
      where("tipoAtendimento", "==", "vistoria"),
      where("funcionarioResponsavelUid", "==", currentSession.uid),
    );

    const ordersSnapshot = await getDocs(inspectionsQuery);

    inspectionOrders = ordersSnapshot.docs
      .filter((d) => pertenceAoNovoCiclo(d.data()))
      .map((documentSnapshot) => ({
        id: documentSnapshot.id,
        ...documentSnapshot.data(),
      }))
      .filter(isInspectionOrder)
      .map(normalizeInspectionOrder);

    console.info("[Vistorias] Vistorias do funcionário carregadas:", {
      funcionarioUid: currentSession.uid,
      total: inspectionOrders.length,
    });

    return;
  }

  const [ordersSnapshot, inspectionsSnapshot] = await Promise.all([
    getDocs(inspectionsQuery),
    getDocs(collection(db, "vistorias")),
  ]);

  const independentInspections = inspectionsSnapshot.docs.filter((d) => pertenceAoNovoCiclo(d.data())).map(
    (documentSnapshot, index) =>
      normalizeIndependentInspection(
        {
          id: documentSnapshot.id,
          ...documentSnapshot.data(),
        },
        index,
      ),
  );

  /*
    Quando uma VST já estiver ligada a uma OS de vistoria,
    exibimos o registro VST e evitamos duplicar a mesma
    inspeção usando também o registro da coleção ordens.
  */
  const linkedOrderIds = new Set(
    independentInspections
      .map((inspection) => inspection.ordemId)
      .filter(Boolean),
  );

  const orderInspections = ordersSnapshot.docs
    .filter((d) => pertenceAoNovoCiclo(d.data()))
    .map((documentSnapshot) => ({
      id: documentSnapshot.id,
      ...documentSnapshot.data(),
    }))
    .filter(isInspectionOrder)
    .filter((order) => !linkedOrderIds.has(order.id))
    .map(normalizeInspectionOrder);

  inspectionOrders = [...orderInspections, ...independentInspections];

  console.info("[Vistorias] Registros carregados:", {
    vindasDeOrdens: orderInspections.length,
    vistoriasIndependentes: independentInspections.length,
    total: inspectionOrders.length,
  });
}

function isInspectionOrder(order) {
  if (!order) {
    return false;
  }

  if (normalizeText(order.tipoAtendimento) === "vistoria") {
    return true;
  }

  if (normalizeText(order.categoriaPrincipal) === "vistoria") {
    return true;
  }

  if (
    Array.isArray(order.categorias) &&
    order.categorias.some((category) => normalizeText(category) === "vistoria")
  ) {
    return true;
  }

  return Boolean(order.vistoria);
}

/* =========================================
   NORMALIZAÇÃO DOS DADOS
========================================= */

function getInspectionType(order) {
  const text = normalizeText(
    order.vistoria?.tipo || order.servicoPrincipal || order.titulo,
  );

  if (text.includes("preventiva")) {
    return "preventive";
  }

  if (text.includes("retorno")) {
    return "return";
  }

  if (text.includes("emergencial")) {
    return "emergency";
  }

  return "initial";
}

function getInspectionPriority(order) {
  const priority = normalizeText(
    order.vistoria?.prioridade || order.prioridade,
  );

  const map = {
    baixa: "low",
    low: "low",

    normal: "normal",

    alta: "high",
    high: "high",

    critica: "critical",
    critical: "critical",
    urgente: "critical",
  };

  return map[priority] || "normal";
}

function getOrderDate(order) {
  return (
    order.atendimento?.dataPreferida ||
    order.dataAgendada ||
    order.criadoEm ||
    ""
  );
}

function getCompletedDate(order) {
  return (
    order.vistoria?.concluidaEm ||
    order.concluidaEm ||
    order.atualizadoEm ||
    getOrderDate(order)
  );
}

function getAddressSummary(order) {
  if (cleanText(order.endereco?.resumo)) {
    return order.endereco.resumo;
  }

  const firstLine = [
    order.endereco?.rua,
    order.endereco?.numero,
    order.endereco?.complemento,
  ]
    .filter(Boolean)
    .join(", ");

  const secondLine = [order.endereco?.bairro, order.endereco?.cidade]
    .filter(Boolean)
    .join(" — ");

  return (
    [firstLine, secondLine].filter(Boolean).join(" | ") ||
    "Endereço não informado"
  );
}

function getInspectionMainName(order) {
  return (
    order.condominio?.nome ||
    order.cliente?.nome ||
    "Vistoria sem identificação"
  );
}

function getResponsibleName(order) {
  return (
    order.funcionarioResponsavel?.nome ||
    order.responsavel?.nome ||
    order.executor?.nome ||
    order.vistoria?.responsavel ||
    order.responsavel ||
    "Ainda não definido"
  );
}

function getInspectionObservation(order) {
  return (
    order.vistoria?.observacao ||
    order.observacoes?.interna ||
    order.observacoes?.cliente ||
    order.observacao ||
    ""
  );
}

function normalizeInspectionOrder(order, index) {
  const progress = clampNumber(
    order.vistoria?.progresso ?? order.progresso,
    0,
    100,
  );

  return {
    original: order,

    origemRegistro: "ordem",

    id: order.id || `ordem-vistoria-${index + 1}`,

    codigo: order.codigo || `OS-${String(index + 1).padStart(4, "0")}`,

    titulo:
      order.titulo ||
      order.servicoPrincipal ||
      order.vistoria?.tipo ||
      "Vistoria técnica",

    tipo: getInspectionType(order),

    prioridade: getInspectionPriority(order),

    dataAgendada: getOrderDate(order),

    concluidaEm: getCompletedDate(order),

    condominioId: order.condominio?.id || "",

    condominio: order.condominio?.nome || "",

    clienteId: order.cliente?.id || "",

    cliente: order.cliente?.nome || "Cliente não informado",

    nomePrincipal: getInspectionMainName(order),

    endereco: getAddressSummary(order),

    responsavel: getResponsibleName(order),

    progresso: progress,

    totalItens: Number(order.vistoria?.totalItens) || 0,

    itensConcluidos: Number(order.vistoria?.itensConcluidos) || 0,

    equipamentosAvaliados: Number(order.vistoria?.equipamentosAvaliados) || 0,

    naoConformidades: Number(order.vistoria?.naoConformidades) || 0,

    pendenciasCriticas: Number(order.vistoria?.pendenciasCriticas) || 0,

    fotos:
      Number(order.vistoria?.quantidadeFotos ?? order.quantidadeFotos) || 0,

    observacao: getInspectionObservation(order),

    statusOriginal:
      order.vistoria?.status || order.status || "nova-solicitacao",

    validada: Boolean(
      order.vistoria?.validada || order.vistoria?.status === "concluida",
    ),

    ordemVinculada: true,

    ordemId: order.id || "",

    codigoOS: order.codigo || "",

    vistoriaId: cleanText(order.vistoria?.id || order.vistoria?.vistoriaId),

    funcionarioResponsavelUid: cleanText(
      order.funcionarioResponsavelUid ||
        order.funcionarioResponsavel?.usuarioUid,
    ),

    statusOS: cleanText(order.status),
  };
}

function normalizeIndependentInspection(inspection, index) {
  const progress = clampNumber(inspection.progresso, 0, 100);

  const addressData =
    inspection.endereco || inspection.condominio?.endereco || {};

  return {
    original: inspection,

    origemRegistro: "vistoria",

    id: inspection.id || `vistoria-${index + 1}`,

    codigo: inspection.codigo || `VST-${String(index + 1).padStart(4, "0")}`,

    titulo: inspection.titulo || inspection.tipo || "Vistoria técnica",

    tipo: getInspectionType(inspection),

    prioridade: getInspectionPriority(inspection),

    dataAgendada: inspection.validadaEm || inspection.criadoEm || "",

    concluidaEm:
      inspection.validadaEm ||
      inspection.atualizadoEm ||
      inspection.criadoEm ||
      "",

    condominioId: inspection.condominioId || inspection.condominio?.id || "",

    condominio: inspection.condominio?.nome || "Condomínio não informado",

    clienteId: inspection.clienteUid || inspection.cliente?.id || "",

    cliente: inspection.cliente?.nome || "Cliente não informado",

    nomePrincipal: inspection.condominio?.nome || "Vistoria sem identificação",

    endereco: getAddressSummary({
      endereco: addressData,
    }),

    responsavel:
      inspection.tecnico?.nome ||
      inspection.criadoPorNome ||
      "Técnico não informado",

    progresso: progress,

    totalItens: Number(inspection.totalItens) || 0,

    itensConcluidos: Number(inspection.itensConcluidos) || 0,

    equipamentosAvaliados: Number(inspection.equipamentosAvaliados) || 0,

    naoConformidades: Number(inspection.naoConformidades) || 0,

    pendenciasCriticas: Number(inspection.pendenciasCriticas) || 0,

    fotos: Number(inspection.quantidadeFotos) || 0,

    observacao: getInspectionObservation(inspection),

    statusOriginal: inspection.status || "concluida",

    validada: inspection.validada === true,

    ordemVinculada: inspection.ordemVinculada === true,

    ordemId: inspection.ordemId || inspection.origem?.ordemId || "",

    codigoOS: inspection.codigoOS || inspection.origem?.codigoOS || "",
  };
}

/* =========================================
   STATUS
========================================= */

function getStatusData(inspection) {
  const status = normalizeText(inspection.statusOriginal);

  if (status.includes("cancel") || status.includes("recus")) {
    return {
      grupo: "cancelled",
      nome: "Cancelada",
      classe: "status--cancelled",
    };
  }

  if (status === "aguardando-validacao") {
    return {
      grupo: "validation",
      nome: "Aguardando validação",
      classe: "status--validation",
    };
  }

  if (status === "devolvida") {
    return {
      grupo: "returned",
      nome: "Devolvida",
      classe: "status--returned",
    };
  }

  if (inspection.origemRegistro === "vistoria" && inspection.ordemVinculada) {
    return {
      grupo: "completed",

      nome: inspection.codigoOS
        ? `Vinculada à ${inspection.codigoOS}`
        : "Vinculada à OS",

      classe: "status--completed",
    };
  }

  if (inspection.origemRegistro === "vistoria" && inspection.validada) {
    return {
      grupo: "completed",
      nome: "Validada — sem OS",
      classe: "status--completed",
    };
  }

  if (
    status.includes("conclu") ||
    status.includes("finaliz") ||
    status === "completed"
  ) {
    return {
      grupo: "completed",
      nome: "Concluída",
      classe: "status--completed",
    };
  }

  if (
    status.includes("andamento") ||
    status.includes("iniciad") ||
    status === "progress"
  ) {
    return {
      grupo: "progress",
      nome: "Em andamento",
      classe: "status--progress",
    };
  }

  if (status.includes("atras") || status === "overdue") {
    return {
      grupo: "overdue",
      nome: "Atrasada",
      classe: "status--overdue",
    };
  }

  const scheduledDate = parseLocalDate(inspection.dataAgendada);

  const today = getStartOfDay();

  if (scheduledDate && scheduledDate < today) {
    return {
      grupo: "overdue",
      nome: "Atrasada",
      classe: "status--overdue",
    };
  }

  const requested = status.includes("solicit") || status.includes("nova");

  return {
    grupo: "scheduled",

    nome: requested ? "Solicitada" : "Programada",

    classe: "status--scheduled",
  };
}

/* =========================================
   RESUMO
========================================= */

function updateSummary() {
  const scheduled = inspectionOrders.filter(
    (inspection) => getStatusData(inspection).grupo === "scheduled",
  ).length;

  const inProgress = inspectionOrders.filter(
    (inspection) => getStatusData(inspection).grupo === "progress",
  ).length;

  const pending = inspectionOrders.filter((inspection) => {
    const statusGroup = getStatusData(inspection).grupo;

    if (currentSession.role === "funcionario") {
      return statusGroup === "returned";
    }

    const requiresOrder =
      inspection.origemRegistro === "vistoria" &&
      !inspection.ordemVinculada &&
      inspection.naoConformidades > 0;

    if (requiresOrder) {
      return true;
    }

    const isClosed = statusGroup === "completed" || statusGroup === "cancelled";

    if (isClosed) {
      return false;
    }

    return statusGroup === "overdue" || inspection.pendenciasCriticas > 0;
  }).length;

  const completed = inspectionOrders.filter(
    (inspection) =>
      getStatusData(inspection).grupo === "completed" &&
      isCurrentMonth(inspection.concluidaEm),
  ).length;

  const awaitingValidation = inspectionOrders.filter(
    (inspection) => getStatusData(inspection).grupo === "validation",
  ).length;

  summaryScheduled.textContent = String(scheduled);

  summaryProgress.textContent = String(inProgress);

  summaryCritical.textContent = String(pending);

  summaryCompleted.textContent = String(completed);

  summaryValidation.textContent = String(awaitingValidation);
}

/* =========================================
   ABAS
========================================= */

function updateViewHeading() {
  const configuration = viewConfig[currentView] || viewConfig.all;

  inspectionsContentEyebrow.textContent = configuration.eyebrow;

  inspectionsContentTitle.textContent = configuration.title;
}

function changeView(view, { forceOpen = false, scroll = true } = {}) {
  const shouldClose = !forceOpen && currentView === view;

  currentView = shouldClose ? "" : view;

  currentLimit = INSPECTIONS_PER_PAGE;

  viewButtons.forEach((button) => {
    const active = button.dataset.inspectionView === currentView;

    button.classList.toggle("is-active", active);

    button.setAttribute("aria-pressed", String(active));
  });

  const isOpen = Boolean(currentView);

  inspectionsOverviewHint.hidden = isOpen;

  inspectionsTools.hidden = !isOpen;

  inspectionsContent.hidden = !isOpen;

  if (!isOpen) {
    closeFilters();

    activeFiltersList.hidden = true;

    inspectionsList.innerHTML = "";

    inspectionsList.hidden = true;

    emptyState.hidden = true;

    loadMoreButton.hidden = true;

    inspectionsCount.textContent = "0 vistorias";

    return;
  }

  updateViewHeading();

  renderActiveFilters();

  renderInspections();

  if (scroll) {
    window.requestAnimationFrame(() => {
      inspectionsContent.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }
}

/* =========================================
   PESQUISA
========================================= */

function matchesSearch(inspection) {
  const search = normalizeText(inspectionsSearch.value);

  if (!search) {
    return true;
  }

  const typeName = inspectionTypeConfig[inspection.tipo]?.nome || "";

  const statusName = getStatusData(inspection).nome;

  const priorityName =
    inspectionPriorityConfig[inspection.prioridade]?.nome || "";

  const content = normalizeText(
    [
      inspection.codigo,
      inspection.titulo,
      inspection.nomePrincipal,
      inspection.cliente,
      inspection.condominio,
      inspection.endereco,
      inspection.responsavel,
      typeName,
      statusName,
      priorityName,
      inspection.observacao,
    ].join(" "),
  );

  return content.includes(search);
}

/* =========================================
   FILTRO DE PERÍODO
========================================= */

function matchesPeriod(inspection) {
  const period = appliedFilters.periodo;

  if (!period) {
    return true;
  }

  const inspectionDate = parseLocalDate(inspection.dataAgendada);

  if (!inspectionDate) {
    return false;
  }

  const today = getStartOfDay();

  const difference = Math.floor(
    (getStartOfDay(inspectionDate) - today) / (1000 * 60 * 60 * 24),
  );

  if (period === "today") {
    return difference === 0;
  }

  if (period === "next-7") {
    return difference >= 0 && difference <= 7;
  }

  if (period === "this-month") {
    return (
      inspectionDate.getMonth() === today.getMonth() &&
      inspectionDate.getFullYear() === today.getFullYear()
    );
  }

  if (period === "last-30") {
    return difference <= 0 && difference >= -30;
  }

  return true;
}

/* =========================================
   FILTROS
========================================= */

function matchesFilters(inspection) {
  const typeMatches =
    !appliedFilters.tipo || inspection.tipo === appliedFilters.tipo;

  const priorityMatches =
    !appliedFilters.prioridade ||
    inspection.prioridade === appliedFilters.prioridade;

  return typeMatches && priorityMatches && matchesPeriod(inspection);
}

function matchesCurrentView(inspection) {
  if (!currentView) {
    return false;
  }

  const statusGroup = getStatusData(inspection).grupo;

  if (currentView === "all") {
    return true;
  }

  if (currentView === "validation") {
    return statusGroup === "validation";
  }

  if (currentView === "pending") {
    if (currentSession.role === "funcionario") {
      return statusGroup === "returned";
    }

    const requiresOrder =
      inspection.origemRegistro === "vistoria" &&
      !inspection.ordemVinculada &&
      inspection.naoConformidades > 0;

    if (requiresOrder) {
      return true;
    }

    const isClosed = statusGroup === "completed" || statusGroup === "cancelled";

    if (isClosed) {
      return false;
    }

    return statusGroup === "overdue" || inspection.pendenciasCriticas > 0;
  }

  if (currentView === "completed-month") {
    return (
      statusGroup === "completed" && isCurrentMonth(inspection.concluidaEm)
    );
  }

  return statusGroup === currentView;
}

function getFilteredInspections() {
  return inspectionOrders
    .filter(matchesCurrentView)
    .filter(matchesSearch)
    .filter(matchesFilters)
    .sort(sortInspections);
}

/* =========================================
   ORDENAÇÃO
========================================= */

function sortInspections(first, second) {
  const statusOrder = {
    overdue: 1,
    progress: 2,
    validation: 3,
    scheduled: 4,
    completed: 5,
    cancelled: 6,
  };

  const firstStatus = getStatusData(first).grupo;

  const secondStatus = getStatusData(second).grupo;

  const statusDifference =
    (statusOrder[firstStatus] || 99) - (statusOrder[secondStatus] || 99);

  if (statusDifference !== 0) {
    return statusDifference;
  }

  const firstDate = parseLocalDate(first.dataAgendada)?.getTime() || 0;

  const secondDate = parseLocalDate(second.dataAgendada)?.getTime() || 0;

  if (firstStatus === "completed") {
    return secondDate - firstDate;
  }

  return firstDate - secondDate;
}

/* =========================================
   FILTROS VISUAIS
========================================= */

function countActiveFilters() {
  return Object.values(appliedFilters).filter(Boolean).length;
}

function updateFilterCount() {
  const quantity = countActiveFilters();

  activeFilterCount.textContent = String(quantity);

  activeFilterCount.hidden = quantity === 0;
}

function synchronizeFilterForm() {
  typeFilter.value = appliedFilters.tipo;

  priorityFilter.value = appliedFilters.prioridade;

  periodFilter.value = appliedFilters.periodo;
}

function createFilterChip(text, removeAction) {
  const chip = document.createElement("span");

  chip.className = "active-filter-chip";

  const label = document.createElement("span");

  label.textContent = text;

  const button = document.createElement("button");

  button.type = "button";
  button.textContent = "×";

  button.setAttribute("aria-label", `Remover filtro ${text}`);

  button.addEventListener("click", removeAction);

  chip.append(label, button);

  return chip;
}

function renderActiveFilters() {
  activeFiltersList.innerHTML = "";

  if (appliedFilters.tipo) {
    activeFiltersList.appendChild(
      createFilterChip(
        inspectionTypeConfig[appliedFilters.tipo]?.nome || appliedFilters.tipo,

        () => {
          appliedFilters.tipo = "";
          finishFilterRemoval();
        },
      ),
    );
  }

  if (appliedFilters.prioridade) {
    activeFiltersList.appendChild(
      createFilterChip(
        inspectionPriorityConfig[appliedFilters.prioridade]?.nome ||
          appliedFilters.prioridade,

        () => {
          appliedFilters.prioridade = "";
          finishFilterRemoval();
        },
      ),
    );
  }

  if (appliedFilters.periodo) {
    const periodNames = {
      today: "Hoje",
      "next-7": "Próximos 7 dias",
      "this-month": "Este mês",
      "last-30": "Últimos 30 dias",
    };

    activeFiltersList.appendChild(
      createFilterChip(
        periodNames[appliedFilters.periodo] || appliedFilters.periodo,

        () => {
          appliedFilters.periodo = "";
          finishFilterRemoval();
        },
      ),
    );
  }

  activeFiltersList.hidden = activeFiltersList.children.length === 0;
}

function finishFilterRemoval() {
  synchronizeFilterForm();
  updateFilterCount();
  renderActiveFilters();

  currentLimit = INSPECTIONS_PER_PAGE;

  renderInspections();
}

function openFilters() {
  filterPanel.hidden = false;

  openFilterButton.setAttribute("aria-expanded", "true");
}

function closeFilters() {
  filterPanel.hidden = true;

  openFilterButton.setAttribute("aria-expanded", "false");
}

function applyFilters() {
  appliedFilters = {
    tipo: typeFilter.value,

    prioridade: priorityFilter.value,

    periodo: periodFilter.value,
  };

  currentLimit = INSPECTIONS_PER_PAGE;

  updateFilterCount();
  renderActiveFilters();
  closeFilters();
  renderInspections();

  showFeedback("Filtros aplicados.");
}

function clearSearchAndFilters() {
  inspectionsSearch.value = "";

  appliedFilters = {
    tipo: "",
    prioridade: "",
    periodo: "",
  };

  currentLimit = INSPECTIONS_PER_PAGE;

  synchronizeFilterForm();
  updateFilterCount();
  renderActiveFilters();
  closeFilters();
  renderInspections();

  showFeedback("Pesquisa e filtros removidos.");
}

/* =========================================
   LINKS
========================================= */

function createInspectionDetailsURL(inspection) {
  const parameters = new URLSearchParams({
    perfil: currentSession.role,
    vistoria: inspection.id,
    modo: "consulta",
  });

  return `nova-vistoria.html?${parameters.toString()}`;
}

function createOrderDetailsURL(inspection) {
  const parameters = new URLSearchParams({
    perfil: currentSession.role,
    id: inspection.id,
    ordem: inspection.id,
  });

  return `detalhes-solicitacao.html?` + parameters.toString();
}

function createCorrectiveOrderURL(inspection) {
  const parameters = new URLSearchParams({
    perfil: "admin",
    origem: "vistoria",
    ordemOrigemId: inspection.id,
    tipo: "servico",
  });

  if (inspection.clienteId) {
    parameters.set("cliente", inspection.clienteId);
  }

  if (inspection.condominioId) {
    parameters.set("condominio", inspection.condominioId);
  }

  return `nova-ordem.html?` + parameters.toString();
}

/* =========================================
   ITEM DA LISTA
========================================= */

function createInspectionItem(inspection) {
  const fragment = inspectionItemTemplate.content.cloneNode(true);

  const item = fragment.querySelector(".inspection-item");

  const code = fragment.querySelector(".inspection-item__code");

  const type = fragment.querySelector(".inspection-item__type");

  const status = fragment.querySelector(".inspection-item__status");

  const condominium = fragment.querySelector(".inspection-item__condominium");

  const reference = fragment.querySelector(".inspection-item__reference");

  const progressValue = fragment.querySelector(
    ".inspection-item__progress-value",
  );

  const progressFill = fragment.querySelector(
    ".inspection-item__progress-fill",
  );

  const date = fragment.querySelector(".inspection-item__date");

  const priority = fragment.querySelector(".inspection-item__priority");

  const toggleButton = fragment.querySelector(".inspection-item__toggle");

  const details = fragment.querySelector(".inspection-item__details");

  const responsible = fragment.querySelector(".inspection-item__responsible");

  const client = fragment.querySelector(".inspection-item__client");

  const equipmentCount = fragment.querySelector(
    ".inspection-item__equipment-count",
  );

  const nonconformities = fragment.querySelector(
    ".inspection-item__nonconformities",
  );

  const criticalCount = fragment.querySelector(
    ".inspection-item__critical-count",
  );

  const photoCount = fragment.querySelector(".inspection-item__photo-count");

  const observation = fragment.querySelector(".inspection-item__observation");

  const observationText = observation.querySelector("p");

  const viewAction = fragment.querySelector('[data-inspection-action="view"]');

  const continueAction = fragment.querySelector(
    '[data-inspection-action="continue"]',
  );

  const orderAction = fragment.querySelector(
    '[data-inspection-action="order"]',
  );

  const statusData = getStatusData(inspection);

  const typeData = inspectionTypeConfig[inspection.tipo];

  const priorityData = inspectionPriorityConfig[inspection.prioridade];

  item.dataset.inspectionId = inspection.id;

  item.classList.add(statusData.classe);

  code.textContent = inspection.codigo;

  type.textContent = inspection.titulo || typeData?.nome || "Vistoria técnica";

  status.textContent = statusData.nome;

  status.classList.add(statusData.classe);

  condominium.textContent = inspection.nomePrincipal;

  const relationshipReference =
    inspection.origemRegistro === "vistoria"
      ? inspection.ordemVinculada
        ? inspection.codigoOS
          ? `Vinculada à ${inspection.codigoOS}`
          : "Vinculada a uma OS"
        : "Sem OS vinculada"
      : "";

  reference.textContent =
    [
      inspection.cliente !== inspection.nomePrincipal ? inspection.cliente : "",

      inspection.endereco,

      relationshipReference,
    ]
      .filter(Boolean)
      .join(" · ") || "Sem referência cadastrada";

  progressValue.textContent = `${inspection.progresso}%`;

  progressFill.style.width = `${inspection.progresso}%`;

  date.textContent = `Data: ${formatDate(inspection.dataAgendada)}`;

  priority.textContent = `Prioridade: ${priorityData?.nome || "Normal"}`;

  priority.classList.add(priorityData?.classe || "priority--normal");

  responsible.textContent = inspection.responsavel;

  client.textContent = inspection.cliente;

  equipmentCount.textContent = formatQuantity(
    inspection.equipamentosAvaliados,
    "equipamento",
    "equipamentos",
  );

  nonconformities.textContent = formatQuantity(
    inspection.naoConformidades,
    "não conformidade",
    "não conformidades",
  );

  if (inspection.naoConformidades > 0) {
    nonconformities.classList.add("has-alert");
  }

  criticalCount.textContent =
    inspection.pendenciasCriticas > 0
      ? formatQuantity(
          inspection.pendenciasCriticas,
          "pendência crítica",
          "pendências críticas",
        )
      : "Nenhuma";

  if (inspection.pendenciasCriticas > 0) {
    criticalCount.classList.add("has-alert");
  }

  photoCount.textContent = formatQuantity(inspection.fotos, "foto", "fotos");

  const hasObservation = cleanText(inspection.observacao).length > 0;

  observation.hidden = !hasObservation;

  if (hasObservation) {
    observationText.textContent = inspection.observacao;
  }

  toggleButton.addEventListener("click", () => {
    const willOpen = details.hidden;

    document
      .querySelectorAll(".inspection-item__details")
      .forEach((otherDetails) => {
        if (otherDetails !== details) {
          otherDetails.hidden = true;

          const otherItem = otherDetails.closest(".inspection-item");

          const otherButton = otherItem?.querySelector(
            ".inspection-item__toggle",
          );

          if (otherButton) {
            otherButton.textContent = "Ver mais";

            otherButton.setAttribute("aria-expanded", "false");
          }
        }
      });

    details.hidden = !willOpen;

    toggleButton.textContent = willOpen ? "Ver menos" : "Ver mais";

    toggleButton.setAttribute("aria-expanded", String(willOpen));
  });

  if (inspection.origemRegistro === "vistoria") {
    viewAction.href = createInspectionDetailsURL(inspection);

    viewAction.textContent = "Abrir vistoria";

    viewAction.hidden = false;

    continueAction.hidden = true;

    orderAction.hidden = true;
  } else {
    const isFuncionario = currentSession.role === "funcionario";

    const inspectionOrderStatus = normalizeText(inspection.statusOS);

    const inspectionStatus = normalizeText(inspection.statusOriginal);

    const isReturnedInspection =
      isFuncionario &&
      ["agendada", "agendado"].includes(inspectionOrderStatus) &&
      inspectionStatus === "devolvida" &&
      Boolean(inspection.vistoriaId);

    const canExecuteInspection =
      isFuncionario &&
      ["agendada", "agendado"].includes(inspectionOrderStatus) &&
      (!inspection.vistoriaId || isReturnedInspection);

    if (canExecuteInspection) {
      const parameters = new URLSearchParams({
        perfil: "funcionario",
        ordem: inspection.ordemId || inspection.id,
        modo: "execucao",
      });

      viewAction.href = `nova-vistoria.html?${parameters.toString()}`;

      viewAction.textContent = isReturnedInspection
        ? "Revisar vistoria"
        : "Executar vistoria";
    } else {
      viewAction.href = createOrderDetailsURL(inspection);

      viewAction.textContent = "Abrir OS";
    }

    continueAction.hidden = true;

    if (isFuncionario) {
      orderAction.hidden = true;
    } else {
      const canGenerateCorrectiveOrder =
        statusData.grupo === "completed" && inspection.naoConformidades > 0;

      orderAction.hidden = !canGenerateCorrectiveOrder;

      orderAction.textContent = "Gerar OS corretiva";

      orderAction.addEventListener("click", () => {
        window.location.href = createCorrectiveOrderURL(inspection);
      });
    }
  }

  return fragment;
}

/* =========================================
   RENDERIZAÇÃO
========================================= */

function renderInspections() {
  if (!currentView) {
    inspectionsList.innerHTML = "";

    inspectionsList.hidden = true;

    emptyState.hidden = true;

    loadMoreButton.hidden = true;

    return;
  }

  const filteredInspections = getFilteredInspections();

  inspectionsList.innerHTML = "";

  const visibleInspections = filteredInspections.slice(0, currentLimit);

  visibleInspections.forEach((inspection) => {
    inspectionsList.appendChild(createInspectionItem(inspection));
  });

  inspectionsCount.textContent = formatInspectionQuantity(
    filteredInspections.length,
  );

  const empty = filteredInspections.length === 0;

  inspectionsList.hidden = empty;

  emptyState.hidden = !empty;

  const remaining = filteredInspections.length - visibleInspections.length;

  loadMoreButton.hidden = empty || remaining <= 0;

  if (remaining > 0) {
    const quantity = Math.min(INSPECTIONS_PER_PAGE, remaining);

    loadMoreButton.textContent = `Mostrar mais ${formatInspectionQuantity(
      quantity,
    )}`;
  }
}

/* =========================================
   ABERTURA PELA URL
========================================= */

function openInspectionFromURL() {
  const parameters = new URLSearchParams(window.location.search);

  const inspectionId = parameters.get("ordem") || parameters.get("vistoria");

  if (!inspectionId) {
    return;
  }

  const selectedInspection = inspectionOrders.find(
    (inspection) => inspection.id === inspectionId,
  );

  if (!selectedInspection) {
    return;
  }

  const statusGroup = getStatusData(selectedInspection).grupo;

  let targetView = statusGroup;

  if (statusGroup === "overdue" || selectedInspection.pendenciasCriticas > 0) {
    targetView = "pending";
  } else if (
    statusGroup === "completed" &&
    isCurrentMonth(selectedInspection.concluidaEm)
  ) {
    targetView = "completed-month";
  } else if (statusGroup === "completed") {
    targetView = "all";
  }

  changeView(targetView, {
    forceOpen: true,
    scroll: false,
  });

  currentLimit = inspectionOrders.length;

  renderInspections();

  window.setTimeout(() => {
    const item = inspectionsList.querySelector(
      `[data-inspection-id="${inspectionId}"]`,
    );

    const toggle = item?.querySelector(".inspection-item__toggle");

    if (!item || !toggle) {
      return;
    }

    toggle.click();

    item.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, 80);
}

/* =========================================
   EVENTOS
========================================= */

viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    changeView(button.dataset.inspectionView);
  });
});

inspectionsSearch.addEventListener("input", () => {
  currentLimit = INSPECTIONS_PER_PAGE;

  renderInspections();
});

openFilterButton.addEventListener("click", openFilters);

closeFilterButton.addEventListener("click", closeFilters);

applyFiltersButton.addEventListener("click", applyFilters);

clearFiltersButton.addEventListener("click", clearSearchAndFilters);

clearEmptyFiltersButton.addEventListener("click", clearSearchAndFilters);

loadMoreButton.addEventListener("click", () => {
  currentLimit += INSPECTIONS_PER_PAGE;

  renderInspections();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }

  if (!filterPanel.hidden) {
    closeFilters();
    return;
  }

  const openDetails = document.querySelector(
    ".inspection-item__details:not([hidden])",
  );

  if (!openDetails) {
    return;
  }

  openDetails.hidden = true;

  const item = openDetails.closest(".inspection-item");

  const toggle = item?.querySelector(".inspection-item__toggle");

  if (toggle) {
    toggle.textContent = "Ver mais";

    toggle.setAttribute("aria-expanded", "false");
  }
});

/* =========================================
   INICIALIZAÇÃO
========================================= */

async function initializeInspectionsPage() {
  try {
    currentSession = await window.salvateckSessionReady;

    renderProfileExperience();

    await loadInspectionOrdersFromFirestore();
  } catch (error) {
    console.error("[Vistorias] Não foi possível carregar as vistorias:", error);

    inspectionOrders = [];

    showFeedback(
      error?.code === "permission-denied"
        ? "O Firebase bloqueou a leitura das vistorias."
        : "Não foi possível carregar as vistorias.",
    );
  }

  synchronizeFilterForm();

  updateFilterCount();

  renderActiveFilters();

  updateSummary();

  changeView(currentSession?.role === "funcionario" ? "all" : "", {
    forceOpen: true,
    scroll: false,
  });

  openInspectionFromURL();
}

initializeInspectionsPage();
