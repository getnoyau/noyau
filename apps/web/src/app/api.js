// SPDX-License-Identifier: AGPL-3.0-only
import { announceSignedOut } from "../signed-out.js";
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
import { allTexts, tr } from "../i18n.js";
import { configurePluginViews } from "../plugins/views.jsx";
import { cachedView, storeView } from "./view-cache.js";
import { activeProfileId } from "./profile.js";
import { boundedRequest } from "../server-link.js";
import { CHANGE_ID_HEADER } from "../../../../packages/shared/change-id.js";

const offlineQueueKey = () => `${isNative ? `${nativeServer()}:` : ""}noyau-offline-queue`;
export let nativeOffline = false;
export function setNativeOffline(isOffline) { nativeOffline = isOffline; }

// Old localStorage queue (before the offline engine): taken over once by the engine, then emptied.
const legacyOfflineQueue = {
  read() { try { const saved = JSON.parse(localStorage.getItem(offlineQueueKey()) || "[]"); return Array.isArray(saved) ? saved.filter((item) => item && canQueueOffline(item.path, item.method || "POST") && (!item.profileId || item.profileId === activeProfileId())) : []; } catch { return []; } },
  clear() { try { localStorage.removeItem(offlineQueueKey()); } catch { /* stockage optionnel */ } },
};

// A body that is not JSON reads as empty; a body cut by an abort must not pass for an empty answer.
const cutOrEmpty = (signal) => (error) => { if (signal?.aborted) throw error; return {}; };

// A page came in place of the server's answer: a network failure, except that the request may have been carried out.
const answerReplaced = () => Object.assign(new TypeError("Failed to fetch"), { isAnswerReplaced: true });

// Raw response for the offline engine: { ok, status, body }; an exception = server unreachable.
// A success that is not JSON comes from a proxy or a sign-in page: counting it would drop the change from the queue.
async function offlineTransport(path, { method = "GET", body, changeId } = {}) {
  const profileId = activeProfileId();
  const token = sessionToken(localStorage, isNative);
  // A replayed change that never answers would hold back the whole sync, and the return online with it.
  return boundedRequest(async (signal) => {
    const response = await fetch(path, { method, signal, headers: { "Content-Type": "application/json", ...(changeId ? { [CHANGE_ID_HEADER]: changeId } : {}), ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { "Authorization": `Bearer ${token}` } : {}) }, ...(body !== undefined ? { body } : {}) });
    const data = response.status === 204 ? null : await response.json().catch((error) => {
      if (response.ok && !signal.aborted) throw answerReplaced();
      return cutOrEmpty(signal)(error);
    });
    return { ok: response.ok, status: response.status, body: data };
  }, { isRead: method === "GET" });
}

// Notes, tasks, calendar and declared plugins: read and edited on the device when Noyau does not answer (docs/offline.md).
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
  // Replayed tasks (calendar included): open screens re-read the server's truth.
  window.addEventListener("noyau:offline-synced", (event) => { const touched = event.detail?.collections || []; if (touched.includes("todos")) window.dispatchEvent(new Event("noyau:todos-refresh")); });
}

configurePluginViews((path, options) => api(path, options), offline, { native: isNative, profileId: () => activeProfileId(), openUrl: openExternalPage, shareText: shareTextOut, setReminders: setPluginReminders, pruneReminders: prunePluginReminders });
configureClientErrors((payload) => apiOnline("/api/client-log", { method: "POST", body: JSON.stringify(payload) }));
export function api(path, options = {}) {
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (multipart) return apiOnline(path, options);
  // The offline layer gives its own path and options for the routes it covers, and only for them.
  return offline.call(path, options, (coveredPath, coveredOptions) => (coveredPath ? apiOnline(coveredPath, coveredOptions) : apiOnline(path, options)));
}

// Server-sent events over fetch: EventSource cannot carry the bearer token and profile headers the native app needs.
export async function apiEventStream(path, { onEvent, signal }) {
  const profileId = activeProfileId();
  const token = typeof localStorage !== "undefined" ? sessionToken(localStorage, isNative) : null;
  const response = await fetch(path, { signal, headers: { accept: "text/event-stream", ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { "Authorization": `Bearer ${token}` } : {}) } });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error ? tr(body.error) : tr("common.error2", response.status)), { status: response.status, code: body.code });
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let boundary;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1] || "message";
      const data = block.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
      if (!data) continue;
      try { onEvent(event, JSON.parse(data)); } catch { /* a malformed event is skipped */ }
    }
  }
}

// Reads are bounded: a connection lost in silence would otherwise keep its request, and a browser connection, for minutes.
export function apiOnline(path, options = {}) {
  const { timeoutMs, ...request } = options;
  if ((options.method || "GET").toUpperCase() !== "GET") return requestJson(path, request);
  return boundedRequest((signal) => requestJson(path, { ...request, signal }), { signal: options.signal, timeoutMs })
    .catch((error) => { throw isNetworkFailure(error) && !error.network ? friendlyNetworkError(error, tr) : error; });
}

// The only successes that are neither JSON nor a 204: a plugin route may send a text file, never a page.
const isPluginTextFile = (path, response) => /^\/api\/plugins\/[^/]+\/routes\//.test(path) && /^text\/(?:plain|calendar|csv|markdown)\b/.test(response.headers.get("content-type") || "");

async function requestJson(path, options) {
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
      // Read cut by a restart or a flaky mobile network: one more attempt before showing an error.
      if (method !== "GET" || !isNetworkFailure(error)) throw error;
      await wait(900);
      response = await send();
    }
    if (response.status === 204) return null;
    const body = await response.json().catch((error) => {
      // A page in place of the server's answer: nothing was saved or read as far as we know, so nothing may say so.
      if (response.ok && !options.signal?.aborted && !isPluginTextFile(path, response)) throw answerReplaced();
      return cutOrEmpty(options.signal)(error);
    });
    if (!response.ok) {
      // A refused password confirmation is a 401 too, and the session is fine.
      if (response.status === 401 && !path.startsWith("/api/auth") && path !== "/api/logout" && !body.confirmRequired) {
        announceSignedOut("request");
        if (isNative) window.dispatchEvent(new Event("noyau:biometric-reauth"));
      }
      // Server messages are not among the texts of the first bundle.
      if (body.error) await allTexts().catch(() => {});
      // 404 without a message: the server does not know this route (client newer than it).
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
