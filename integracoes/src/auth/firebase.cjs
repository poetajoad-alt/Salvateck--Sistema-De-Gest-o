"use strict";

class ErroAutorizacao extends Error {
  constructor(statusCode) {
    super("Autorização não concedida");
    this.statusCode = statusCode;
  }
}
const invalidos = new Set([
  "auth/id-token-expired", "auth/id-token-revoked", "auth/invalid-id-token",
  "auth/user-disabled", "auth/user-not-found", "auth/argument-error",
]);
function criarAutorizador({ verificarToken, buscarPerfil }) {
  if (typeof verificarToken !== "function" || typeof buscarPerfil !== "function")
    throw new TypeError("Adaptadores de autenticação obrigatórios");
  return async function autorizarAdministrador(header) {
    const match = typeof header === "string" && header.length <= 7500
      ? /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header)
      : null;
    if (!match) throw new ErroAutorizacao(401);
    let token;
    try {
      token = await verificarToken(match[1]);
    } catch (error) {
      throw new ErroAutorizacao(invalidos.has(error?.code) ? 401 : 503);
    }
    if (!token || typeof token.uid !== "string" || !token.uid ||
        token.uid.length > 128 || /[/\u0000-\u001f\u007f]/.test(token.uid) ||
        token.uid === "." || token.uid === "..")
      throw new ErroAutorizacao(401);
    let perfil;
    try { perfil = await buscarPerfil(token.uid); }
    catch { throw new ErroAutorizacao(503); }
    // Mesmo padrão de functions/index.js: não confiar em role do front/token.
    if (!perfil || perfil.role !== "admin" || perfil.ativo !== true)
      throw new ErroAutorizacao(403);
    return { uid: token.uid, role: "admin" };
  };
}

// Lazy require: ambiente local sem ADC continua funcional, mas nenhuma rota
// protegida autoriza usuários até configuração explícita.
function configurarFirebaseServicos(env = process.env) {
  const habilitado = env.FIREBASE_AUTH_ENABLED ?? "false";
  if (habilitado === "false") return null;
  if (habilitado !== "true") throw new Error("FIREBASE_AUTH_ENABLED inválido");
  if (env.FIREBASE_PROJECT_ID !== "salvateck-app")
    throw new Error("Projeto Firebase não autorizado");
  if (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST)
    throw new Error("Emuladores não permitidos neste modo");
  const { initializeApp, getApps, applicationDefault } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const { getFirestore } = require("firebase-admin/firestore");
  const nomeApp = "salvateck-integracoes";
  const app = getApps().find(item => item.name === nomeApp) || initializeApp({
    projectId: env.FIREBASE_PROJECT_ID,
    credential: applicationDefault(),
  }, nomeApp);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const autorizarAdministrador = criarAutorizador({
    verificarToken: token => auth.verifyIdToken(token, true),
    buscarPerfil: async uid => {
      const doc = await db.collection("usuarios").doc(uid).get();
      return doc.exists ? doc.data() : null;
    },
  });
  return { autorizarAdministrador, firestore: db };
}
function configurarFirebase(env = process.env) {
  return configurarFirebaseServicos(env)?.autorizarAdministrador ?? null;
}
module.exports = { criarAutorizador, configurarFirebase, configurarFirebaseServicos };
