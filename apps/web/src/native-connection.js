// SPDX-License-Identifier: AGPL-3.0-only
import { tr, trKey } from "./i18n.js";

export function validateNativeServer(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { throw new Error(tr("misc.invalidHttpsServerAddress")); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error(tr("misc.httpsServerAddressRequiredWithout"));
  return url.origin;
}

const WIREGUARD_SERVER_KEY = "noyau:wireguard-server";

export function wireGuardConfigured(server, storage = globalThis.localStorage) {
  try { return storage?.getItem(WIREGUARD_SERVER_KEY) === validateNativeServer(server); }
  catch { return false; }
}

export function saveWireGuardConfiguration(server, enabled, storage = globalThis.localStorage) {
  const origin = validateNativeServer(server);
  if (enabled) storage.setItem(WIREGUARD_SERVER_KEY, origin);
  else if (wireGuardConfigured(origin, storage)) storage.removeItem(WIREGUARD_SERVER_KEY);
}

export function networkLabel(status) {
  if (!status?.connected) return trKey("misc.noNetworkDetected");
  if (status.connectionType === "wifi") return trKey("misc.wiFiConnected");
  if (status.connectionType === "cellular") return trKey("misc.mobileNetworkConnected");
  return trKey("misc.networkConnected");
}

export async function probeNoyau(server, { fetcher = fetch, timeoutMs = 5000 } = {}) {
  const origin = validateNativeServer(server);
  const response = await fetcher(`${origin}/api/auth/session`, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 401) return { reachable: true, authenticated: false };
  if (!response.ok) throw new Error(tr("native.noyauServerError", response.status));
  const data = await response.json();
  if (typeof data?.authenticated !== "boolean") throw new Error(tr("native.serverNotNoyau"));
  return { reachable: true, authenticated: data.authenticated, profile: data.profile || null };
}

export async function loadBundledHome(fetcher = fetch) {
  try {
    const response = await fetcher('/native-home.json', { cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    const caFingerprint = typeof data.caFingerprint === "string" && /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(data.caFingerprint) ? data.caFingerprint.toUpperCase() : null;
    return { homeUrl: validateNativeServer(data.homeUrl), hasCertificate: data.hasCertificate === true, caFingerprint };
  } catch { return null; }
}
