// SPDX-License-Identifier: AGPL-3.0-only
// Mobile app side of the Noyau Connect end-to-end channel: which servers must use it, pinned instance keys, the explicit
// plaintext consent for older instances, and the shared E2eClient per server. State changes are broadcast as "noyau:home-e2e".
import { CookieJar, E2eClient } from "../../../packages/shared/noyau-home-e2e-channel.js";
import { E2eError } from "../../../packages/shared/noyau-home-e2e.js";
import { PUBLIC_KEY_PATTERN, keyFingerprint } from "../../../packages/shared/noyau-home-protocol.js";

export const NOYAU_HOME_DOMAIN = String(import.meta.env?.VITE_NOYAU_HOME_DOMAIN || "home.getnoyau.com").toLowerCase();
const KEYS = "noyau:home-keys";
const MARKS = "noyau:home-servers";
const PLAIN = "noyau:home-plain";
const COOKIES = "noyau:home-cookies";
const EVENT = "noyau:home-e2e";
const FATAL = new Set(["key-mismatch", "bad-signature"]);

const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const readMap = (key) => { try { const value = JSON.parse(storage()?.getItem(key) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch { return {}; } };
const writeMap = (key, value) => { try { storage()?.setItem(key, JSON.stringify(value)); } catch { /* storage full or disabled */ } };
const update = (key, origin, value) => { const map = readMap(key); if (value === undefined) delete map[origin]; else map[origin] = value; writeMap(key, map); };
const originOf = (value) => { try { return new URL(String(value)).origin; } catch { return ""; } };

export function isRelayHost(origin) {
  try { const host = new URL(origin).hostname.toLowerCase(); return host.endsWith(`.${NOYAU_HOME_DOMAIN}`); } catch { return false; }
}
// A Noyau Connect server: on the relay's domain, picked from the Noyau Connect finder, scanned with its key, or already pinned.
export function isHomeServer(origin) {
  const key = originOf(origin);
  return Boolean(key) && (isRelayHost(key) || Boolean(readMap(MARKS)[key]) || Boolean(readMap(KEYS)[key]));
}
export function markHomeServer(origin) { const key = originOf(origin); if (key) update(MARKS, key, true); }

export const pinnedHomeKey = (origin) => readMap(KEYS)[originOf(origin)] || "";
export function pinHomeKey(origin, key) {
  const target = originOf(origin);
  if (!target || !PUBLIC_KEY_PATTERN.test(String(key || ""))) return;
  update(KEYS, target, key);
  forget(target);
}
export function forgetHomeKey(origin) { const target = originOf(origin); update(KEYS, target, undefined); forget(target); }
// "Trust the new key": pins exactly the key the machine presented, once the user typed the start of its fingerprint as shown
// on the machine's administration page. Never a blank pin, which would let the next handshake (any key) be trusted on first use.
export async function trustHomeKey(origin, key, typed) {
  const target = originOf(origin);
  if (!target || !PUBLIC_KEY_PATTERN.test(String(key || ""))) return false;
  if (!fingerprintMatches(await keyFingerprint(key), typed)) return false;
  pinHomeKey(target, key);
  return true;
}
export const FINGERPRINT_CHECK_LENGTH = 8;
export function fingerprintMatches(fingerprint, typed) {
  const want = String(fingerprint || "").replace(/\s/g, "").toUpperCase().slice(0, FINGERPRINT_CHECK_LENGTH);
  return want.length === FINGERPRINT_CHECK_LENGTH && String(typed || "").replace(/\s/g, "").toUpperCase() === want;
}

// Plaintext consent: per machine, for PLAIN_TTL only, so an old instance does not stay readable by the relay forever.
export const PLAIN_TTL = 24 * 60 * 60 * 1000;
export const plainAllowed = (origin, now = Date.now()) => { const until = readMap(PLAIN)[originOf(origin)]; return typeof until === "number" && until > now; };
export const plainUntil = (origin) => (plainAllowed(origin) ? readMap(PLAIN)[originOf(origin)] : 0);
export function allowPlain(origin, allowed, now = Date.now()) { const target = originOf(origin); update(PLAIN, target, allowed ? now + PLAIN_TTL : undefined); broadcast(target, { ...homeE2eState(target), plainAllowed: Boolean(allowed) }); }

// Key from the instance's QR code: https://<instance>/#nh-key=<base64url Ed25519 public key>.
export function homeKeyFromScan(text) {
  try {
    const url = new URL(String(text || "").trim());
    const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
    const key = hash.get("nh-key") || url.searchParams.get("nh-key") || "";
    return PUBLIC_KEY_PATTERN.test(key) ? key : "";
  } catch { return ""; }
}

const states = new Map();
const clients = new Map();
export function homeE2eState(origin) {
  const target = originOf(origin);
  return states.get(target) || { origin: target, status: "idle", code: "", fingerprint: "", plainAllowed: plainAllowed(target) };
}
function broadcast(origin, state) {
  states.set(origin, state);
  try { globalThis.dispatchEvent?.(new CustomEvent(EVENT, { detail: state })); } catch { /* no window */ }
}
export function onHomeE2e(listener) {
  const handler = (event) => listener(event.detail);
  globalThis.addEventListener?.(EVENT, handler);
  return () => globalThis.removeEventListener?.(EVENT, handler);
}
export async function pinnedFingerprint(origin) { const key = pinnedHomeKey(origin); return key ? keyFingerprint(key) : ""; }

function forget(origin) { clients.get(origin)?.close(); clients.delete(origin); states.delete(origin); }

function bearer(headers) {
  if (headers.some(([key]) => key === "authorization")) return headers;
  const token = storage()?.getItem("noyau:token") || storage()?.getItem("token");
  return token ? [...headers, ["authorization", `Bearer ${token}`]] : headers;
}

export function homeClient(origin, { WebSocketImpl = globalThis.WebSocket } = {}) {
  const target = originOf(origin);
  if (clients.has(target)) return clients.get(target);
  const jar = new CookieJar({ load: () => readMap(COOKIES)[target], save: (cookies) => update(COOKIES, target, cookies) });
  const client = new E2eClient({
    origin: target, WebSocketImpl, jar, decorate: bearer, appOrigin: globalThis.location?.origin || "",
    pins: { get: () => pinnedHomeKey(target), set: (key) => update(KEYS, target, key) },
    onState: (state) => {
      // E2E works again: the earlier plaintext consent no longer applies.
      if (state.status === "e2e" && plainAllowed(target)) update(PLAIN, target, undefined);
      broadcast(target, { origin: target, status: state.status, code: state.code || "", fingerprint: state.fingerprint || "", presentedKey: state.status === "error" ? state.presentedKey || "" : "", firstUse: Boolean(state.firstUse), plainAllowed: plainAllowed(target) });
    },
  });
  clients.set(target, client);
  return client;
}

// Route one request of the app: through the channel, or (old instance, explicit consent only) through plainFetch.
export async function homeFetch(origin, input, init, plainFetch) {
  const target = originOf(origin);
  if (plainAllowed(target) && homeE2eState(target).status !== "e2e") return plainFetch(input, init);
  try { return await homeClient(target).fetch(input, init); }
  catch (error) {
    if (!(error instanceof E2eError)) throw error;
    const reason = FATAL.has(error.code)
      ? "La clé de ce serveur Noyau Connect a changé : connexion bloquée. Vérifie l'empreinte dans Administration › Noyau Connect."
      : "Connexion chiffrée de bout en bout impossible avec ce serveur Noyau Connect.";
    throw Object.assign(new Error(reason), { code: error.code, e2e: true });
  }
}

// WebSocket of the app (terminal, voice) through the channel; plainSocket only after the explicit consent.
export function openHomeSocket(origin, url, plainSocket) {
  const target = originOf(origin);
  if (plainAllowed(target) && homeE2eState(target).status !== "e2e") return plainSocket(url);
  return homeClient(target).openSocket(url);
}
