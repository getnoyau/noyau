// SPDX-License-Identifier: AGPL-3.0-only
// Logique de l'app de bureau sans Electron : testable avec node --test.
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

function isConnectPage(url, page) {
  return typeof url === "string" && url === pathToFileURL(page).href;
}

/** Même serveur : même origine. Tout le reste s'ouvre dans le navigateur du système. */
function sameOrigin(server, target) {
  try { return new URL(target).origin === new URL(server).origin; } catch { return false; }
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
  // Lu sur le texte brut : URL() résoudrait « .. » avant la vérification.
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

/** Répond comme un serveur Noyau ? (route publique de la page de connexion) */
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

module.exports = { isConnectPage, DEFAULT_PORT, normalizeServer, isLocalHost, sameOrigin, certificateDecision, parseDeepLink, candidates, probe, discover, cleanSettings, parseSettings, rememberServer };
