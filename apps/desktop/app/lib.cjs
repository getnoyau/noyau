// SPDX-License-Identifier: AGPL-3.0-only
// Desktop app logic without Electron: testable with node --test.
const http = require("node:http");
const https = require("node:https");
const { pathToFileURL } = require("node:url");

const DEFAULT_PORT = 4242;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Adresse saisie → origine http(s) propre, ou null. « mon-pc:4242 » devient https://mon-pc:4242. */
function normalizeServer(input) {
  if (typeof input !== "string") return null;
  let raw = input.trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
  return url.origin;
}

function isLocalHost(hostname) {
  return LOCAL_HOSTS.has(String(hostname || "").toLowerCase());
}

// macOS 15+ blocks an app from its local network until the user allows it: Chromium then reports ERR_ADDRESS_UNREACHABLE (-109).
function localNetworkBlocked({ platform, code, url }) {
  if (platform !== "darwin" || code !== -109) return false;
  try { return !isLocalHost(new URL(url).hostname); } catch { return false; }
}

function isConnectPage(url, page) {
  return typeof url === "string" && url === pathToFileURL(page).href;
}

/** Same server means same origin. Everything else opens in the system browser. */
function sameOrigin(server, target) {
  try { return new URL(target).origin === new URL(server).origin; } catch { return false; }
}

/** What a Noyau window may open itself: the server it is connected to (and the blank tab a page fills in later). */
function staysInApp(server, url) {
  return url === "about:blank" || (Boolean(server) && sameOrigin(server, url));
}

const PERMISSIONS = new Set(["notifications", "media", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "pointerLock"]);

/** The frame that asks must be the server's own page: one embedded from elsewhere never borrows its rights. */
function permissionAllowed({ server, permission, topUrl, frameUrl }) {
  return PERMISSIONS.has(permission) && Boolean(server) && sameOrigin(server, topUrl) && sameOrigin(server, frameUrl);
}

/**
 * An untrusted certificate is accepted only when its fingerprint is pinned, including locally.
 */
function certificateDecision({ url, fingerprint, pins = {} }) {
  let parsed;
  try { parsed = new URL(url); } catch { return "refuse"; }
  if (!fingerprint) return "refuse";
  const pinned = pins[parsed.host];
  if (!pinned) return "ask";
  return pinned === fingerprint ? "accept" : "mismatch";
}

/** noyau://session/<id>, noyau://view/<vue>, noyau://open?url=… */
function parseDeepLink(link) {
  // Checked on the raw text: URL() would resolve ".." before the check.
  const match = /^noyau:\/\/([^?#]*)(\?[^#]*)?/i.exec(String(link || ""));
  if (!match) return null;
  const parts = match[1].split("/").filter(Boolean);
  const url = { searchParams: new URLSearchParams(match[2] || "") };
  if (parts[0] === "session" && parts.length === 2 && /^[A-Za-z0-9_:-][A-Za-z0-9_.:-]{0,119}$/.test(parts[1])) return { session: parts[1] };
  if (parts[0] === "view" && /^[a-z-]{1,40}$/.test(parts[1] || "")) return { view: parts[1] };
  if (parts[0] === "connect") { const server = normalizeServer(url.searchParams.get("server")); return server ? { server } : null; }
  return null;
}

function candidates(port = DEFAULT_PORT) {
  return [`https://localhost:${port}`, `http://localhost:${port}`];
}

/** Does it answer like a Noyau server? (public route of the sign-in page) */
function probe(origin, { timeout = 2500 } = {}) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL("/api/auth/profiles", origin); } catch { resolve(false); return; }
    const client = url.protocol === "https:" ? https : http;
    const request = client.get(url, { timeout, rejectUnauthorized: !isLocalHost(url.hostname) }, (response) => {
      response.resume();
      resolve(response.statusCode > 0 && response.statusCode < 500);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

async function discover({ port = DEFAULT_PORT, probeFn = probe } = {}) {
  for (const origin of candidates(port)) if (await probeFn(origin)) return origin;
  return null;
}

const { cleanHomeSettings } = require("./e2e.cjs");

function cleanSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const pins = value.pins && typeof value.pins === "object" ? Object.fromEntries(Object.entries(value.pins).filter(([host, pin]) => typeof host === "string" && typeof pin === "string").slice(0, 50)) : {};
  const bounds = value.bounds && ["x", "y", "width", "height"].every((key) => Number.isFinite(value.bounds[key])) ? value.bounds : null;
  const recent = Array.isArray(value.recent) ? [...new Set(value.recent.map(normalizeServer).filter(Boolean))].slice(0, 6) : [];
  return {
    server: normalizeServer(value.server),
    recent,
    pins,
    bounds,
    maximized: value.maximized === true,
    closeToTray: value.closeToTray !== false,
    shortcut: value.shortcut !== false,
    ...cleanHomeSettings(value),
  };
}

// Notepad and Windows PowerShell 5 save UTF-8 with a BOM, which JSON.parse rejects.
function parseSettings(text) {
  return cleanSettings(JSON.parse(String(text).replace(/^\uFEFF/, "")));
}

function rememberServer(settings, server) {
  return { ...settings, server, recent: [server, ...settings.recent.filter((item) => item !== server)].slice(0, 6) };
}

// The one link of another app Noyau opens: a RustDesk connection, with no password or other parameter.
const isRemoteControlLink = (url) => /^rustdesk:\/\/connection\/new\/[A-Za-z0-9._-]{3,63}(:[0-9]{1,5})?$/.test(url);

module.exports = { isRemoteControlLink, isConnectPage, localNetworkBlocked, DEFAULT_PORT, normalizeServer, isLocalHost, sameOrigin, staysInApp, permissionAllowed, certificateDecision, parseDeepLink, candidates, probe, discover, cleanSettings, parseSettings, rememberServer };
