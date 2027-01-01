// SPDX-License-Identifier: AGPL-3.0-only
// The Noyau servers this phone has connected to: name, address and certificate pin, to switch between them.
// Each server keeps its own session: a token is only ever sent to the server that issued it.
import { validateNativeServer } from "./native-connection.js";

const SERVERS_KEY = "noyau:known-servers";
// In the secure store (secure-storage.js): the sessions of the servers not in use.
export const SERVER_SESSIONS_KEY = "noyau:server-tokens";
const TOKEN_KEYS = ["noyau:token", "token"];
const PROFILE_KEY = "noyau:profile";
const MAX_SERVERS = 10;

function readJson(storage, key, fallback) {
  try { return JSON.parse(storage.getItem(key)) ?? fallback; } catch { return fallback; }
}

export function knownServers(storage = globalThis.localStorage) {
  const list = readJson(storage, SERVERS_KEY, []);
  return Array.isArray(list) ? list.filter((item) => typeof item?.origin === "string") : [];
}

export const knownServer = (origin, storage = globalThis.localStorage) => knownServers(storage).find((item) => item.origin === origin) || null;

// A name or pin already known survives a later visit that brings none.
export function rememberServer(value, { name, pin } = {}, storage = globalThis.localStorage) {
  const origin = validateNativeServer(value);
  const before = knownServer(origin, storage);
  const entry = { origin, name: name || before?.name || new URL(origin).hostname, pin: pin || before?.pin || null };
  const list = [entry, ...knownServers(storage).filter((item) => item.origin !== origin)].slice(0, MAX_SERVERS);
  storage.setItem(SERVERS_KEY, JSON.stringify(list));
  return entry;
}

// Android apps up to 0.3xx kept a paired computer's pin natively only. Unless it is copied back, the live link of an
// updated app takes the WebView's socket, which refuses that certificate.
export async function recoverPin(origin, pairing, storage = globalThis.localStorage) {
  if (!origin || !pairing?.pinned || knownServer(origin, storage)?.pin) return false;
  try {
    const pin = await pairing.pinned(origin);
    if (pin) rememberServer(origin, { pin }, storage);
    return Boolean(pin);
  } catch { return false; } // an app without that method, or an address that cannot be kept
}

export function forgetServer(origin, storage = globalThis.localStorage) {
  storage.setItem(SERVERS_KEY, JSON.stringify(knownServers(storage).filter((item) => item.origin !== origin)));
  const sessions = readJson(storage, SERVER_SESSIONS_KEY, {});
  delete sessions[origin];
  storage.setItem(SERVER_SESSIONS_KEY, JSON.stringify(sessions));
}

// The session of a server: in the live keys for the one in use (`current`), put aside for the others.
export function serverSession(origin, current, storage = globalThis.localStorage) {
  if (origin !== current) return readJson(storage, SERVER_SESSIONS_KEY, {})[origin] || null;
  const token = storage.getItem(TOKEN_KEYS[0]) || storage.getItem(TOKEN_KEYS[1]);
  return token ? { token, profile: storage.getItem(PROFILE_KEY) } : null;
}

// Only for two origins proven to be the same computer (same-computer.js): a copy, each keeps working.
export function shareServerSession(from, to, current, storage = globalThis.localStorage) {
  const session = serverSession(from, current, storage);
  if (!session?.token) return;
  if (to === current) {
    for (const key of TOKEN_KEYS) storage.setItem(key, session.token);
    if (session.profile) storage.setItem(PROFILE_KEY, session.profile);
  } else {
    storage.setItem(SERVER_SESSIONS_KEY, JSON.stringify({ ...readJson(storage, SERVER_SESSIONS_KEY, {}), [to]: session }));
  }
}

// Puts the previous server's session aside and takes back the one of the next server, if any.
export function switchServerSession(previous, next, storage = globalThis.localStorage) {
  if (!previous || previous === next) return;
  const sessions = readJson(storage, SERVER_SESSIONS_KEY, {});
  const token = storage.getItem(TOKEN_KEYS[0]) || storage.getItem(TOKEN_KEYS[1]);
  const profile = storage.getItem(PROFILE_KEY);
  if (token || profile) sessions[previous] = { token, profile };
  for (const key of [...TOKEN_KEYS, PROFILE_KEY]) storage.removeItem(key);
  const restored = sessions[next];
  delete sessions[next];
  if (restored?.token) for (const key of TOKEN_KEYS) storage.setItem(key, restored.token);
  if (restored?.profile) storage.setItem(PROFILE_KEY, restored.profile);
  storage.setItem(SERVER_SESSIONS_KEY, JSON.stringify(sessions));
}
