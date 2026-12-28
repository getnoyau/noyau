// SPDX-License-Identifier: AGPL-3.0-only
// The phone side of group-servers.js: asks another computer of the group over its pinned certificate.
import { CapacitorHttp } from "@capacitor/core";
import { followGroup } from "./group-servers.js";
import { isNative, nativeServer, saveNativeServer } from "./native-mobile.js";
import { rememberSessionToken, sessionToken } from "./session-token.js";
import { isPrivateAddress, nativePairing } from "./wifi-pairing-native.js";

const TIMEOUT_MS = 5_000;

// The WebView only trusts the computer in use: another one is asked through the native HTTP stack.
async function ask(origin, token) {
  const answer = await CapacitorHttp.request({ url: `${origin}/api/peers/members`, method: "GET", headers: { authorization: `Bearer ${token}` }, connectTimeout: TIMEOUT_MS, readTimeout: TIMEOUT_MS });
  return answer.status === 200 ? (typeof answer.data === "string" ? JSON.parse(answer.data) : answer.data) : null;
}

// A local address has a certificate of its own: pinned only if it is the one the group's list announces.
async function trust(origin, pin) {
  const pairing = nativePairing();
  if (pairing && pin && isPrivateAddress(origin)) await pairing.pinScanned(origin, pin);
}

async function read() {
  try {
    const response = await fetch("/api/peers/members", { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

let running = null;

// Learns where the group's computers are and, when the one in use is away or replaced, moves to the active one.
export function followServerGroup({ lost = false } = {}) {
  if (!isNative) return Promise.resolve(false);
  running ||= (async () => {
    const server = nativeServer(); const token = sessionToken();
    const next = await followGroup({ server, lost, read, ask, trust, token });
    if (!next || nativeServer() !== server) return false;
    saveNativeServer(next);
    rememberSessionToken(token);
    location.reload();
    return true;
  })().catch(() => false).finally(() => { running = null; });
  return running;
}
