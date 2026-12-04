// SPDX-License-Identifier: AGPL-3.0-only
import { trEnglish } from "../i18n.js";
// Technical errors (system codes, library network messages, 5xx) replaced by a clear sentence in the user's language.
const RULES = [
  [/ECONNREFUSED|connection refused|connect ECONN/i, "admin.errServiceDown"],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, "admin.errAddressNotFound"],
  [/ETIMEDOUT|timed? ?out|AbortError|aborted/i, "admin.errTimeout"],
  [/ECONNRESET|socket hang up|EPIPE/i, "admin.errConnectionCut"],
  [/EACCES|EPERM|permission denied/i, "admin.errAccessDenied"],
  [/ENOSPC|no space left/i, "admin.errDiskFull"],
  [/ENOENT|no such file/i, "admin.errFileNotFound"],
  [/certificate|CERT_|SSL|TLS/i, "admin.errCertificate"],
  [/Failed to fetch|fetch failed|NetworkError|Load failed|network/i, "admin.errUnreachable"],
  [/Unexpected token|JSON|not valid JSON/i, "admin.errUnreadable"],
  [/^(?:Erreur|Error) 5\d\d$|Internal Server Error|Bad Gateway|Service Unavailable/i, "admin.serverRanIntoProblemTry"],
];

// Raw English message from a library: not shown as is.
const looksEnglish = (text) => /^[\x20-\x7e]+$/.test(text) && /\b(the|is|not|failed|error|cannot|unable|invalid|undefined|null)\b/i.test(text) && !/[éèàçù]/.test(text);

// t: the interface translator, passed in to stay testable.
export function friendlyError(failure, t = trEnglish, fallback = "admin.errGeneric") {
  const tr = t;
  const message = String(failure?.message ?? failure ?? "").trim();
  if (!message) return tr(fallback);
  for (const [pattern, text] of RULES) if (pattern.test(message)) return tr(text);
  // A catalog message from Noyau (already translated by api()) is shown as is.
  if (failure?.body?.messageKey) return message;
  if (Number(failure?.status) >= 500 && looksEnglish(message)) return tr("admin.serverRanIntoProblemTry");
  if (looksEnglish(message)) return tr(fallback);
  return message;
}

// Wraps api(): each error comes out with a readable message; status and body are kept.
export function withFriendlyErrors(api, t) {
  return async (...args) => {
    try { return await api(...args); } catch (failure) {
      if (failure && typeof failure === "object") { try { failure.message = friendlyError(failure, t); } catch { /* read-only */ } throw failure; }
      throw new Error(friendlyError(failure, t));
    }
  };
}
