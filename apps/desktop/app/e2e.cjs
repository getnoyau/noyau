// SPDX-License-Identifier: AGPL-3.0-only
// Noyau Connect end-to-end channel for the desktop app. The relay terminates TLS, so for a Noyau Connect server every https
// request of the window is answered by the main process through the encrypted channel (protocol handler), and the
// page's WebSockets use an IPC bridge to the same channel. Electron modules are injected so the logic stays testable.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// End of the host name of every Noyau Connect server, separator included.
const HOME_SUFFIX = String(process.env.NOYAU_HOME_SUFFIX || "-home.getnoyau.com").toLowerCase();
const FATAL = new Set(["key-mismatch", "bad-signature"]);
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const originOf = (value) => { try { const url = new URL(String(value)); return url.protocol === "https:" ? url.origin : ""; } catch { return ""; } };

// Packaged app: copies made by scripts/build.mjs; development: the repository's shared folder.
function sharedDir(base = __dirname) {
  const bundled = path.join(base, "shared");
  return fs.existsSync(path.join(bundled, "noyau-home-e2e-channel.js")) ? bundled : path.join(base, "..", "..", "..", "packages", "shared");
}
let modules = null;
async function loadModules(dir = sharedDir()) {
  if (modules) return modules;
  const load = (name) => import(pathToFileURL(path.join(dir, name)).href);
  const [channel, core, protocol] = await Promise.all([load("noyau-home-e2e-channel.js"), load("noyau-home-e2e.js"), load("noyau-home-protocol.js")]);
  modules = { ...channel, ...core, keyFingerprint: protocol.keyFingerprint };
  return modules;
}

function cleanHomeSettings(value) {
  const keys = value?.homeKeys && typeof value.homeKeys === "object" ? Object.fromEntries(Object.entries(value.homeKeys).filter(([origin, key]) => originOf(origin) === origin && KEY_PATTERN.test(String(key))).slice(0, 50)) : {};
  const plain = Array.isArray(value?.homePlain) ? [...new Set(value.homePlain.map(originOf).filter(Boolean))].slice(0, 50) : [];
  return { homeKeys: keys, homePlain: plain };
}

function isRelayHost(server, suffix = HOME_SUFFIX) {
  try { return new URL(server).hostname.toLowerCase().endsWith(suffix); } catch { return false; }
}

// settings(): live settings object (homeKeys, homePlain); save(): persists it; cookieFile: per-origin cookie jar on disk.
function createDesktopE2e({ protocol, net, settings, save, cookieFile, WebSocketImpl = globalThis.WebSocket, suffix = HOME_SUFFIX, onState = () => {}, load = loadModules }) {
  let active = null; let handling = false;
  const sockets = new Map();

  const readCookies = () => { try { return JSON.parse(fs.readFileSync(cookieFile, "utf8")) || {}; } catch { return {}; } };
  const writeCookies = (all) => { try { fs.mkdirSync(path.dirname(cookieFile), { recursive: true }); fs.writeFileSync(cookieFile, JSON.stringify(all), { mode: 0o600 }); } catch { /* best effort */ } };

  const isHome = (server) => { const origin = originOf(server); return Boolean(origin) && (isRelayHost(origin, suffix) || Boolean(settings().homeKeys?.[origin])); };
  const plainAllowed = (server) => settings().homePlain.includes(originOf(server));

  function install() {
    if (handling) return;
    handling = true;
    protocol.handle("https", (request) => {
      if (active && originOf(request.url) === active.origin) return active.client.fetch(request);
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    });
  }
  function deactivate() {
    for (const socket of sockets.values()) { try { socket.close(); } catch { /* closed */ } }
    sockets.clear();
    active?.client.close();
    active = null;
    if (handling) { protocol.unhandle("https"); handling = false; }
  }

  // Returns { mode: "direct" | "e2e" | "plain" | "unavailable" | "blocked", code, fingerprint }.
  async function prepare(server) {
    deactivate();
    const origin = originOf(server);
    if (!isHome(origin)) return { mode: "direct" };
    let lib;
    try { lib = await load(); } catch { return plainAllowed(origin) ? { mode: "plain" } : { mode: "unavailable", code: "unsupported" }; }
    const jar = new lib.CookieJar({ load: () => readCookies()[origin], save: (cookies) => writeCookies({ ...readCookies(), [origin]: cookies }) });
    const client = new lib.E2eClient({
      origin, WebSocketImpl, jar, appOrigin: origin,
      pins: { get: () => settings().homeKeys[origin] || "", set: (key) => { settings().homeKeys = { ...settings().homeKeys, [origin]: key }; save(); } },
      onState: (state) => onState({ origin, ...state }),
    });
    try {
      await client.channel();
    } catch (error) {
      client.close();
      if (FATAL.has(error?.code)) return { mode: "blocked", code: error.code };
      return plainAllowed(origin) ? { mode: "plain", code: error?.code || "unavailable" } : { mode: "unavailable", code: error?.code || "unavailable" };
    }
    if (plainAllowed(origin)) { settings().homePlain = settings().homePlain.filter((item) => item !== origin); save(); }
    active = { origin, client, fingerprint: client.state.fingerprint || "" };
    install();
    return { mode: "e2e", fingerprint: active.fingerprint };
  }

  function allowPlain(server) { const origin = originOf(server); if (origin && !plainAllowed(origin)) { settings().homePlain = [...settings().homePlain, origin]; save(); } }
  function forget(server) {
    const origin = originOf(server); if (!origin) return;
    const { [origin]: _key, ...keys } = settings().homeKeys;
    settings().homeKeys = keys; settings().homePlain = settings().homePlain.filter((item) => item !== origin);
    const { [origin]: _cookies, ...cookies } = readCookies(); writeCookies(cookies);
    if (active?.origin === origin) deactivate();
  }
  const state = () => (active ? { active: true, origin: active.origin, fingerprint: active.fingerprint } : { active: false, origin: "", fingerprint: "" });

  // Page WebSockets: { op: "open" | "send" | "close", id, url, protocols, data, code, reason }; events go back through emit(event).
  function socket(message, emit) {
    const id = String(message?.id || "");
    if (!id || id.length > 64) return;
    if (message.op === "open") {
      if (!active || sockets.has(id) || sockets.size >= 32) { emit({ id, type: "error" }); return; }
      let target;
      try { target = new URL(String(message.url).replace(/^ws/, "http")); } catch { emit({ id, type: "error" }); return; }
      if (target.origin !== active.origin) { emit({ id, type: "error" }); return; }
      const ws = active.client.openSocket(target.href, Array.isArray(message.protocols) ? message.protocols.map(String).slice(0, 8) : []);
      ws.binaryType = "arraybuffer";
      sockets.set(id, ws);
      ws.addEventListener("open", () => emit({ id, type: "open", protocol: ws.protocol }));
      ws.addEventListener("message", (event) => emit(typeof event.data === "string" ? { id, type: "message", data: event.data, binary: false } : { id, type: "message", data: new Uint8Array(event.data), binary: true }));
      ws.addEventListener("close", (event) => { sockets.delete(id); emit({ id, type: "close", code: event.code, reason: event.reason }); });
      return;
    }
    const ws = sockets.get(id);
    if (!ws) return;
    if (message.op === "send") { try { ws.send(typeof message.data === "string" ? message.data : new Uint8Array(message.data)); } catch { /* not open yet */ } }
    else if (message.op === "close") ws.close(Number(message.code) || 1000, String(message.reason || ""));
  }

  return { isHome, prepare, allowPlain, forget, state, socket, deactivate };
}

module.exports = { createDesktopE2e, cleanHomeSettings, isRelayHost, loadModules, sharedDir, HOME_SUFFIX };
