// SPDX-License-Identifier: AGPL-3.0-only
import { scrubPrivate } from "./observability.js";

// Statut HTTP d'une erreur de route et ligne de journal : une erreur attendue (4xx explicite) tient en une ligne, sans pile.
// Routes set either statusCode or status (the Express/http-errors spelling): both are honoured.
const declaredStatus = (error) => [error?.statusCode, error?.status].find((value) => Number.isInteger(value) && value >= 400 && value < 600);

export function httpErrorStatus(error) {
  const declared = declaredStatus(error);
  if (declared) return declared;
  // Une ressource hors de portée du profil se dit introuvable : 404, sans révéler qu'elle existe.
  return /introuvable\.?$/i.test(String(error?.message || "")) ? 404 : 400;
}

export function logHttpError(error, request, log = console) {
  const status = declaredStatus(error);
  const unexpected = !(status < 500);
  const message = String(error?.message || "Erreur serveur.");
  const entry = scrubPrivate({
    level: unexpected ? "error" : "warn", event: "http_error", at: new Date().toISOString(),
    status: status || 500, method: request?.method || "?",
    path: String(request?.originalUrl || request?.url || "").split("?")[0],
    ...(request?.id ? { requestId: request.id } : {}),
    message: message.length > 200 ? `${message.slice(0, 200)}…` : message,
    ...(unexpected && error?.stack ? { stack: String(error.stack).slice(0, 8000) } : {}),
  });
  return log[unexpected ? "error" : "warn"](JSON.stringify(entry));
}

// Message renvoyé au client : une erreur système (ENOENT, EACCES…) donnerait des chemins de la machine ; les secrets connus sont masqués.
export function publicErrorMessage(error, { secrets = [] } = {}) {
  let message = String(error?.message || "Erreur serveur.");
  if (error?.syscall || (typeof error?.code === "string" && /^E[A-Z0-9_]{2,}$/.test(error.code) && error.path)) message = `Erreur système (${error.code || "inconnue"}).`;
  for (const secret of secrets) if (secret && secret.length >= 12) message = message.split(secret).join("[masqué]");
  return message;
}
