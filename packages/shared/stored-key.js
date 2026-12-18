// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
const parse = (value) => { try { return new URL(String(value || "").trim()); } catch { return null; } };

// A key saved for one server is not offered to another: changing the host, or dropping TLS, asks for the key again.
export function keepsStoredKey(previousUrl, nextUrl) {
  if (String(previousUrl || "").trim() === String(nextUrl || "").trim()) return true;
  const previous = parse(previousUrl); const next = parse(nextUrl);
  if (!previous?.host || !next?.host) return false;
  if (previous.protocol === "https:" && next.protocol !== "https:") return false;
  return previous.host === next.host;
}
