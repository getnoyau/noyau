// SPDX-License-Identifier: AGPL-3.0-only
// Parsed before authentication on every request and WebSocket upgrade: a malformed pair is skipped, never thrown.
export function parseCookies(header = "") {
  const cookies = Object.create(null);
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key || !value) continue;
    try { cookies[decodeURIComponent(key)] = decodeURIComponent(value); } catch { /* malformed escape */ }
  }
  return cookies;
}
