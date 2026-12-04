// SPDX-License-Identifier: AGPL-3.0-only
import { friendlyNetworkError, isNetworkFailure, wait } from "../network-error.js";
import { configureClientErrors } from "../client-errors.js";
import { SETTINGS_SAVED_EVENT } from "../shell/settings-sections.jsx";
import { sessionToken } from "../session-token.js";
import { isNative, nativeServer, openExternalPage, shareTextOut, setPluginReminders, prunePluginReminders } from "../native-mobile.js";
import { demoRequested } from "../demo/demo-flags.js";
import { canQueueOffline } from "../offline-policy.js";
import { createOfflineClient } from "../offline/offline-client.js";
import { setSyncClient } from "../offline/sync-status.jsx";
import { notesSnapshot } from "../offline/offline-data.js";
import { tr } from "../i18n.js";
import { configurePluginViews } from "../plugins/views.jsx";
import { cachedView, storeView } from "./view-cache.js";
import { activeProfileId } from "./profile.js";

const offlineQueueKey = () => `${isNative ? `${nativeServer()}:` : ""}noyau-offline-queue`;
export let nativeOffline = false;
export function setNativeOffline(isOffline) { nativeOffline = isOffline; }

// Ancienne file localStorage (avant le moteur hors ligne) : reprise une fois par le moteur, puis vidée.
const legacyOfflineQueue = {
  read() { try { const saved = JSON.parse(localStorage.getItem(offlineQueueKey()) || "[]"); return Array.isArray(saved) ? saved.filter((item) => item && canQueueOffline(item.path, item.method || "POST") && (!item.profileId || item.profileId === activeProfileId())) : []; } catch { return []; } },
  clear() { try { localStorage.removeItem(offlineQueueKey()); } catch { /* stockage optionnel */ } },
};

// Réponse brute pour le moteur hors ligne : { ok, status, body } ; une exception = serveur injoignable.
async function offlineTransport(path, { method = "GET", body } = {}) {
  const profileId = activeProfileId();
  const token = sessionToken(localStorage, isNative);
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { "Authorization": `Bearer ${token}` } : {}) }, ...(body !== undefined ? { body } : {}) });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body: data };
}

// Notes, tâches, calendrier et plugins déclarés : lus et modifiés sur l'appareil quand Noyau ne répond pas (docs/offline.md).
export const offline = createOfflineClient({
  transport: offlineTransport,
  scope: () => `${isNative ? `${nativeServer() || "unpaired"}:` : ""}${activeProfileId() || "primary"}`,
  forcedOffline: () => isNative && nativeOffline,
  legacyQueue: legacyOfflineQueue,
  legacyTodos: () => cachedView("todos"),
  tr,
});
if (typeof window !== "undefined") {
  offline.start();
  // The demo has no server to sync with: a slow mocked reply must not show "Offline".
  const demoStatus = () => { const status = offline.status(); return status.state === "offline" ? { ...status, online: true, state: "synced" } : status; };
  setSyncClient(demoRequested() ? { ...offline, status: demoStatus } : offline);
  // Tâches rejouées (calendrier compris) : les écrans ouverts relisent la vérité du serveur.
  window.addEventListener("noyau:offline-synced", (event) => { const touched = event.detail?.collections || []; if (touched.includes("todos")) window.dispatchEvent(new Event("noyau:todos-refresh")); });
}

configurePluginViews((path, options) => api(path, options), offline, { native: isNative, profileId: () => activeProfileId(), openUrl: openExternalPage, shareText: shareTextOut, setReminders: setPluginReminders, pruneReminders: prunePluginReminders });
configureClientErrors((payload) => apiOnline("/api/client-log", { method: "POST", body: JSON.stringify(payload) }));
export function api(path, options = {}) {
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (multipart) return apiOnline(path, options);
  return offline.call(path, options, (nextPath = path, nextOptions = options) => apiOnline(nextPath, nextOptions));
}

export async function apiOnline(path, options = {}) {
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  const profileId = activeProfileId();
  const token = typeof localStorage !== "undefined" ? sessionToken(localStorage, isNative) : null;
  const method = (options.method || "GET").toUpperCase();
  // Background writes (presence, activity) pass quiet: they must not show « Enregistré ».
  const isMutation = ["POST", "PATCH", "PUT", "DELETE"].includes(method) && !options.quiet;
  try {
    const send = () => fetch(path, {
      ...options,
      headers: {
        ...(multipart ? {} : { "Content-Type": "application/json" }),
        ...(profileId ? { "X-Noyau-Profile": profileId } : {}),
        ...(token ? { "Authorization": `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
    let response;
    try { response = await send(); } catch (error) {
      // Lecture coupée par un redémarrage ou un réseau mobile instable : une seconde tentative avant d'afficher une erreur.
      if (method !== "GET" || !isNetworkFailure(error)) throw error;
      await wait(900);
      response = await send();
    }
    if (response.status === 204) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (isNative && response.status === 401 && !path.startsWith("/api/auth") && path !== "/api/logout") window.dispatchEvent(new Event("noyau:biometric-reauth"));
      // 404 sans message : le serveur ne connaît pas cette route (client plus récent que lui).
      const error = new Error(body.error ? (body.messageKey ? tr(body.messageKey, body.params || {}) : tr(body.error)) : response.status === 404 ? tr("app.featureDoesNotExistServer") : tr("common.error2", response.status));
      error.status = response.status;
      error.body = body;
      error.retryAfter = Number(body.retryAfter || response.headers.get("retry-after")) || 0;
      throw error;
    }
    if (isMutation) window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
    else if (isNative && path === "/api/notes") { const recent = notesSnapshot(body); if (recent) storeView("notes-recent", recent); }
    return body;
  } catch (error) {
    throw isNetworkFailure(error) ? friendlyNetworkError(error, tr) : error;
  }
}
