// SPDX-License-Identifier: AGPL-3.0-only
// Errors caught by an error boundary reach the server journal (POST /api/client-log), once per distinct error per page load.
const MAX_PER_PAGE = 10;
let send = null;
let sent = 0;
const seen = new Set();

export function configureClientErrors(sender) { send = sender; }

export function clientErrorPayload(error, { boundary = "", componentStack = "", view = "", version = "" } = {}) {
  return {
    boundary: String(boundary).slice(0, 40),
    message: String(error?.message || error || "").slice(0, 500),
    stack: String(error?.stack || "").slice(0, 4000),
    componentStack: String(componentStack || "").slice(0, 2000),
    view: String(view || "").slice(0, 80),
    version: String(version || "").slice(0, 40),
    userAgent: typeof navigator === "undefined" ? "" : String(navigator.userAgent || "").slice(0, 200),
  };
}

export function reportClientError(error, details = {}) {
  if (!send || sent >= MAX_PER_PAGE) return false;
  const payload = clientErrorPayload(error, details);
  const key = `${payload.boundary}|${payload.message}|${payload.stack.split("\n")[1] || ""}`;
  if (seen.has(key)) return false;
  seen.add(key);
  sent += 1;
  // Reporting must never raise a second error on top of the first.
  Promise.resolve().then(() => send(payload)).catch(() => {});
  return true;
}

export function resetClientErrorsForTest() { sent = 0; seen.clear(); send = null; }
