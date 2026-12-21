// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { scrubPrivate } from "./observability.js";

/** Error a route answers with this HTTP status. */
export function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// Only explicitly public error codes may cross the API boundary.
export function publicError(publicCode, message, statusCode = 400) {
  return Object.assign(new Error(message), { publicCode, statusCode });
}

// HTTP status of a route error and log line: an expected error (explicit 4xx) fits on one line, without stack.
// Routes set either statusCode or status (the Express/http-errors spelling): both are honoured.
const declaredStatus = (error) => [error?.statusCode, error?.status].find((value) => Number.isInteger(value) && value >= 400 && value < 600);

export function httpErrorStatus(error) {
  const declared = declaredStatus(error);
  if (declared) return declared;
  // A resource outside the profile's scope reports as not found: 404, without revealing it exists.
  return /not found\.?$/i.test(String(error?.message || "")) ? 404 : 400;
}

export function logHttpError(error, request, log = console) {
  const status = declaredStatus(error);
  const unexpected = !(status < 500);
  const message = String(error?.message || "Server error.");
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

// Message returned to the client: a system error (ENOENT, EACCES…) would leak machine paths; known secrets are masked.
export function publicErrorMessage(error, { secrets = [] } = {}) {
  let message = String(error?.message || "Server error.");
  if (error?.syscall || (typeof error?.code === "string" && /^E[A-Z0-9_]{2,}$/.test(error.code) && error.path)) message = `System error (${error.code || "unknown"}).`;
  for (const secret of secrets) if (secret && secret.length >= 12) message = message.split(secret).join("[hidden]");
  return message;
}
