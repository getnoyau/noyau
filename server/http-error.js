// SPDX-License-Identifier: AGPL-3.0-only
// Statut HTTP d'une erreur de route et ligne de journal : une erreur attendue (4xx explicite) tient en une ligne, sans pile.
export function httpErrorStatus(error) {
  if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600) return error.statusCode;
  // Une ressource hors de portée du profil se dit introuvable : 404, sans révéler qu'elle existe.
  return /introuvable\.?$/i.test(String(error?.message || "")) ? 404 : 400;
}

export function logHttpError(error, request, log = console) {
  const status = error?.statusCode;
  if (!(Number.isInteger(status) && status >= 400 && status < 500)) return log.error(error);
  log.warn(`[http] ${status} ${request?.method || "?"} ${String(request?.originalUrl || request?.url || "").split("?")[0]} : ${error.message}`);
}

// Message renvoyé au client : une erreur système (ENOENT, EACCES…) donnerait des chemins de la machine ; les secrets connus sont masqués.
export function publicErrorMessage(error, { secrets = [] } = {}) {
  let message = String(error?.message || "Erreur serveur.");
  if (error?.syscall || (typeof error?.code === "string" && /^E[A-Z0-9_]{2,}$/.test(error.code) && error.path)) message = `Erreur système (${error.code || "inconnue"}).`;
  for (const secret of secrets) if (secret && secret.length >= 12) message = message.split(secret).join("[masqué]");
  return message;
}
