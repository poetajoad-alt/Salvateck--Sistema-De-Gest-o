/* eslint-disable max-len */

"use strict";

const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {getStorage} = require("firebase-admin/storage");
const {podeEmitir, hash, texto, id, hoje, validarEntrada} = require("./recibos-dados");
const {criarPdf} = require("./recibos-pdf");

function criarFuncoesRecibos(validarAdministrador) {
  const db = getFirestore();
  const opts = {region: "southamerica-east1", maxInstances: 10};
  async function autorizar(req) {
    if (!req.auth) throw new HttpsError("unauthenticated", "Entre novamente no aplicativo.");
    await validarAdministrador(req.auth.uid);
  }
  function entrada(fn) {
    try {
      return fn();
    } catch (e) {
      throw new HttpsError("invalid-argument", e.message);
    }
  }
  function refRecibo(reciboId) {
    return db.collection("recibos").doc(reciboId);
  }
  function refVinculo(vinculoId) {
    return db.collection("recibosVinculos").doc(vinculoId);
  }

  async function finalizar(reciboId) {
    const ref = refRecibo(reciboId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError("not-found", "Recibo não encontrado.");
    const r = snap.data();
    if (r.status === "emitido") return {reciboId, numero: r.numero};
    if (r.status !== "processando") throw new HttpsError("failed-precondition", "Este recibo não está pendente de geração.");
    try {
      const file = getStorage().bucket().file(r.pdfPath);
      const pdf = criarPdf(r);
      try {
        await file.save(pdf, {
          resumable: false, preconditionOpts: {ifGenerationMatch: 0},
          metadata: {contentType: "application/pdf", cacheControl: "private, no-store"},
        });
      } catch (err) {
        if (Number(err.code) !== 412) throw err;
      }
      await db.runTransaction(async (tx) => {
        const atual = await tx.get(ref);
        if (atual.data()?.status === "emitido") return;
        if (atual.data()?.status !== "processando") {
          throw new HttpsError("failed-precondition", "O recibo foi cancelado durante a geração.");
        }
        tx.update(ref, {status: "emitido", emitidoEm: FieldValue.serverTimestamp()});
      });
      return {reciboId, numero: r.numero};
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      // Sem registrar dados pessoais em logs. A reserva permanece recuperável.
      throw new HttpsError("unavailable", "Recibo reservado. Retome a geração no histórico sem criar outra emissão.");
    }
  }

  const emitirRecibo = onCall(opts, async (req) => {
    await autorizar(req);
    const d = entrada(() => validarEntrada(req.data || {}));
    const {chave, ...dados} = d;
    const reciboId = hash(req.auth.uid + "|" + chave);
    const ref = refRecibo(reciboId);
    const counter = db.collection("contadores").doc("recibos");
    const ordem = db.collection("ordens").doc(d.ordemId);
    const fref = d.financeiroId ? db.collection("financeiro").doc(d.financeiroId) : null;
    // Para recebimentos manuais idênticos, exigir referência distinta para parcelas legítimas.
    const conteudoId = hash("recebimento|" + JSON.stringify([d.ordemId, d.pagador.documento, d.valorCentavos,
      d.dataPagamento, d.formaPagamento, d.detalhePagamento.toLowerCase(), d.referenteA.toLowerCase()]));
    const vinculoId = d.financeiroId ? hash("financeiro|" + d.financeiroId) : conteudoId;
    const vinculos = [...new Set([vinculoId, conteudoId])];
    const locks = vinculos.map(refVinculo);
    const fingerprint = hash(JSON.stringify(dados));
    await db.runTransaction(async (tx) => {
      const anterior = await tx.get(ref);
      if (anterior.exists) {
        if (anterior.data().fingerprint !== fingerprint) {
          throw new HttpsError("already-exists", "Esta tentativa já foi registrada com outros dados. Consulte o histórico.");
        }
        if (anterior.data().status === "cancelado") throw new HttpsError("failed-precondition", "Este recibo foi cancelado.");
        return;
      }
      const [o, c, f, ...reservas] = await Promise.all([tx.get(ordem), tx.get(counter), fref ? tx.get(fref) : Promise.resolve(null), ...locks.map((lock) => tx.get(lock))]);
      if (!o.exists) throw new HttpsError("not-found", "Ordem de serviço não encontrada.");
      const os = o.data();
      if (!podeEmitir(os.status)) throw new HttpsError("failed-precondition", "Somente ordens agendadas ou concluídas podem emitir recibo.");
      if (!c.exists || !Number.isSafeInteger(c.data().ultimoNumero) || c.data().ultimoNumero < 0 || c.data().ultimoNumero >= 999999999) {
        throw new HttpsError("failed-precondition", "A sequência de recibos ainda não foi configurada pela administração.");
      }
      if (reservas.some((l) => l.exists)) throw new HttpsError("already-exists", "Já existe recibo para este recebimento. Consulte o histórico.");
      if (fref) {
        const p = f?.data();
        if (!f?.exists || p.tipo !== "income" || p.status !== "paid" ||
            String(p.ordemId || p.ordem?.id || "") !== d.ordemId ||
            Math.round(Number(p.valor) * 100) !== d.valorCentavos ||
            (p.pagamentoEm && p.pagamentoEm !== d.dataPagamento) ||
            (p.formaPagamento && p.formaPagamento !== d.formaPagamento)) {
          throw new HttpsError("failed-precondition", "O recebimento financeiro foi alterado ou não pertence à OS. Atualize a tela.");
        }
      }
      const numero = c.data().ultimoNumero + 1;
      tx.create(ref, {...dados, numero, codigo: "REC-" + String(numero).padStart(3, "0"),
        codigoOS: String(os.codigo || d.ordemId),
        orcamentoId: String(os.origem?.orcamentoId || ""),
        clienteUid: String(os.clienteUid || os.cliente?.id || ""),
        condominioId: String(os.condominioId || os.condominio?.id || ""),
        status: "processando", dataEmissao: hoje(), criadoEm: FieldValue.serverTimestamp(),
        emitidoPorUid: req.auth.uid, pdfPath: "recibos/" + reciboId + "/recibo.pdf",
        fingerprint, vinculoId, vinculos, versaoModelo: 1});
      for (const lock of locks) tx.create(lock, {reciboId, ordemId: d.ordemId, criadoEm: FieldValue.serverTimestamp()});
      tx.update(counter, {ultimoNumero: numero, ultimoDocumentoId: reciboId, atualizadoEm: FieldValue.serverTimestamp()});
    });
    return finalizar(reciboId);
  });

  const finalizarRecibo = onCall(opts, async (req) => {
    await autorizar(req);
    return finalizar(entrada(() => id(req.data?.reciboId, "Recibo")));
  });

  const obterPdfRecibo = onCall(opts, async (req) => {
    await autorizar(req);
    const reciboId = entrada(() => id(req.data?.reciboId, "Recibo"));
    const snap = await refRecibo(reciboId).get();
    if (!snap.exists) throw new HttpsError("not-found", "Recibo não encontrado.");
    const r = snap.data();
    if (r.status !== "emitido") throw new HttpsError("failed-precondition", "Somente recibos válidos podem ser compartilhados.");
    const [bytes] = await getStorage().bucket().file(r.pdfPath).download();
    return {base64: bytes.toString("base64"), nome: "Salvateck-Recibo-" + String(r.numero).padStart(3, "0") + ".pdf"};
  });

  const cancelarRecibo = onCall(opts, async (req) => {
    await autorizar(req);
    const reciboId = entrada(() => id(req.data?.reciboId, "Recibo"));
    const motivo = entrada(() => texto(req.data?.motivo, 180, "Motivo"));
    const ref = refRecibo(reciboId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError("not-found", "Recibo não encontrado.");
      const r = snap.data();
      if (r.status === "cancelado") return;
      if (!["emitido", "processando"].includes(r.status)) throw new HttpsError("failed-precondition", "Recibo inválido.");
      const locks = (r.vinculos || [r.vinculoId]).map(refVinculo);
      const reservas = await Promise.all(locks.map((lock) => tx.get(lock)));
      tx.update(ref, {status: "cancelado", motivoCancelamento: motivo,
        canceladoPorUid: req.auth.uid, canceladoEm: FieldValue.serverTimestamp()});
      reservas.forEach((l, i) => {
        if (l.exists && l.data().reciboId === reciboId) tx.delete(locks[i]);
      });
    });
    return {reciboId};
  });
  return {emitirRecibo, finalizarRecibo, obterPdfRecibo, cancelarRecibo};
}
module.exports = {criarFuncoesRecibos};
