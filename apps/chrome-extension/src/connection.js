// SPDX-License-Identifier: AGPL-3.0-only
// Reading what the user pastes: a connection link from Noyau Settings, or a server address plus a code.
const CODE_RE = /^[A-Z2-9]{10}$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const normalizeCode = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// HTTPS for every server; plain HTTP only on this computer, where nothing crosses the network.
export function serverOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return { error: "Enter your Noyau server address." };
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { error: "This is not a valid address." };
  }
  if (url.username || url.password) return { error: "Remove the user name and password from the address." };
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return { error: "Use the https:// address of your Noyau server." };
  if (!["https:", "http:"].includes(url.protocol)) return { error: "Use the https:// address of your Noyau server." };
  return { origin: url.origin };
}

export function parseConnection(input, typedCode = "") {
  const raw = String(input || "").trim();
  const fragment = /#extension-pair=([A-Za-z0-9-]+)/.exec(raw);
  const code = normalizeCode(fragment ? fragment[1] : typedCode);
  const { origin, error } = serverOrigin(fragment ? raw.slice(0, fragment.index) : raw);
  if (error) return { error };
  if (!CODE_RE.test(code)) return { origin, error: "Enter the 10-character code shown in Noyau Settings › Chrome extension." };
  return { origin, code };
}

// Host permission pattern for one server: the port is not part of a match pattern.
export const originPattern = (origin) => `${new URL(origin).protocol}//${new URL(origin).hostname}/*`;

export function browserLabel(userAgent = "", platform = "") {
  const os = /Mac/i.test(platform || userAgent) ? "macOS" : /Win/i.test(platform || userAgent) ? "Windows" : /CrOS/i.test(userAgent) ? "ChromeOS" : /Linux/i.test(platform || userAgent) ? "Linux" : "";
  const brand = /Edg\//.test(userAgent) ? "Edge" : /OPR\//.test(userAgent) ? "Opera" : /Brave/i.test(userAgent) ? "Brave" : "Chrome";
  return os ? `${brand} on ${os}` : brand;
}
