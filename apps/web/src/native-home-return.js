// SPDX-License-Identifier: AGPL-3.0-only
// Instance apps load the server's UI; when it is unreachable, iOS falls back to the UI bundled in the app binary
// (capacitor://localhost), frozen at build time. Once the server answers again the app must go back to the server's UI.

// Bundled origin: capacitor:// (iOS), file://, or the WebView's own https://localhost (Android).
export function runningBundledShell({ native, location: where = globalThis.location } = {}) {
  if (!native || !where) return false;
  if (where.protocol === "capacitor:" || where.protocol === "file:") return true;
  return where.protocol === "https:" && where.hostname === "localhost";
}

// Keeps the open screen (view, conversation) and drops everything else.
export function homeReturnUrl(homeUrl, search = "") {
  const current = new URLSearchParams(search);
  const keep = new URLSearchParams();
  for (const key of ["view", "session", "profile", "touch"]) if (current.get(key)) keep.set(key, current.get(key));
  const query = keep.toString();
  return `${String(homeUrl).replace(/\/$/, "")}/${query ? `?${query}` : ""}`;
}

export const HOME_RETURN_RETRY_MS = 30_000;

// Offline changes live in this origin's storage: they must reach the server before the app leaves it.
export function shouldReturnHome({ bundled, homeUrl, offlineMode, authenticated, pending = 0, editing = false, lastAttemptAt = 0, now = Date.now() }) {
  if (!bundled || !homeUrl || offlineMode || !authenticated) return false;
  if (pending > 0 || editing) return false;
  return !lastAttemptAt || now - lastAttemptAt >= HOME_RETURN_RETRY_MS;
}
