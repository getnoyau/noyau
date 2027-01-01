// SPDX-License-Identifier: AGPL-3.0-only
// Sandboxed iframe view host, postMessage bridge handlers, offline frame cache and package asset loader.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { LoadProblem, useIsStuck } from "../load-problem.jsx";
import { assetPath, withFrameImages } from "../../../../packages/shared/plugin-manifest.js";
import { NoyauLoading } from "../noyau-loader.jsx";
import { noyauConfirm } from "../dialog-host.jsx";
import { LANGUAGE, tr } from "../i18n.js";
import { saveBlob } from "../project-file-utils.js";
import { sessionAuthHeaders } from "../session-token.js";
import { cachedProjectImage } from "../project-image-cache.js";
import { profileCacheKey } from "../app/profile.js";
import { BROWSER_STORAGE_MS, withTimeout } from "../with-timeout.js";
import {
  commentsBridge, connectBridge, coreBridge, dialogGate, downloadContent, downloadName, navigationTarget, openTarget,
  playbookNavigation, projectTabNavigation, pluginRequestBody, pluginRequestPath, reminderSet, shareMembers, shareRequest, shareTextRequest, uploadFile,
} from "./bridge.js";
import { projectVideoStill } from "./video-still.js";
import { FRAME_ITEM_EVENT, frameOpening, takeFrameItem } from "./frame-item.js";

const ShareDialog = lazyPart(() => import("../share-dialog.jsx"));
const AccessCreateDialog = lazyPart(() => import("../access-create.jsx"));
const CommentRequestDialog = lazyPart(() => import("../views/comments/comment-request-dialog.jsx"));

const ASSET_CACHE = "plugin-assets";
const ASSET_MEMORY_MAX = 64;
const AVATAR_MAX_BYTES = 256 * 1024;
const LOGO_SIZE = 64;
const FRAME_CACHE = "plugin-frames";
const FRAME_POLICY = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'";

// A project's logo as a PNG data URL of 64 px at most, the only kind of image a frame page can show; null without a logo.
const projectLogos = new Map();
function projectLogo(src) {
  if (!projectLogos.has(src)) {
    const logo = cachedProjectImage(src, profileCacheKey("images")).then(smallImage, () => null);
    // A missing logo is asked again next time: it may be added to the project's folder.
    logo.then((value) => { if (!value) projectLogos.delete(src); });
    projectLogos.set(src, logo);
  }
  return projectLogos.get(src);
}
// Through <img>, which also draws SVG logos, where createImageBitmap refuses them.
async function smallImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, LOGO_SIZE / Math.max(image.naturalWidth || LOGO_SIZE, image.naturalHeight || LOGO_SIZE));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round((image.naturalWidth || LOGO_SIZE) * ratio)), height: Math.max(1, Math.round((image.naturalHeight || LOGO_SIZE) * ratio)) });
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

// Design tokens passed to frame pages via noyau:context so plugins match Noyau's active theme.
const THEME_TOKENS = [
  "--ny-canvas", "--ny-surface", "--ny-surface-raised", "--ny-surface-hover", "--ny-surface-active", "--ny-sidebar",
  "--ny-border", "--ny-border-subtle", "--ny-input-border", "--ny-text", "--ny-text-muted", "--ny-text-faint",
  "--ny-accent", "--ny-accent-contrast", "--ny-accent-soft", "--ny-focus", "--ny-tint", "--ny-overlay", "--ny-shadow-pop",
  "--ny-error-surface", "--ny-warning-surface", "--ny-info-surface", "--ny-state-error", "--ny-state-waiting", "--ny-state-working", "--ny-state-available",
  "--ny-font-sans", "--ny-font-mono", "--ny-radius-sm", "--ny-radius-md", "--ny-radius", "--ny-radius-lg", "--ny-radius-xl", "--ny-radius-pill",
  "--ny-space-1", "--ny-space-2", "--ny-space-3", "--ny-space-4", "--ny-space-5", "--ny-space-6", "--ny-space-8",
  "--ny-text-2xs", "--ny-text-xs", "--ny-text-sm", "--ny-text-md", "--ny-text-lg", "--ny-text-xl", "--ny-text-2xl",
  "--ny-weight-regular", "--ny-weight-medium", "--ny-weight-strong", "--ny-row-height", "--ny-touch-target", "--ny-duration", "--ny-ease",
];

const assetMemory = new Map();
const assetKey = (pluginId, version, name) => `/plugin-asset/local/${pluginId}/${encodeURIComponent(version || "0")}/${name}`;
export const clearAssetMemory = () => assetMemory.clear();

const userGesture = () => typeof navigator === "undefined" || !navigator.userActivation || navigator.userActivation.isActive;

function authHeaders(host) {
  const headers = sessionAuthHeaders(undefined, host.native);
  const profile = host.profileId?.();
  if (profile) headers["x-noyau-profile"] = profile;
  return headers;
}

export function frameContext({ host, offlineStore } = {}) {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  const style = root ? getComputedStyle(root) : null;
  const tokens = style ? Object.fromEntries(THEME_TOKENS.map((name) => [name, style.getPropertyValue(name).trim()]).filter(([, value]) => value)) : {};
  const status = offlineStore?.status?.() || { online: true };
  return {
    theme: root?.dataset.theme === "light" ? "light" : "dark",
    language: LANGUAGE,
    tokens,
    profileId: host?.profileId?.() || null,
    online: status.online !== false,
    native: host?.native === true,
  };
}

async function offlineBridge(offlineStore, pluginId, data) {
  if (!offlineStore) throw new Error(tr("plugins.offlineStorageUnavailable"));
  const op = String(data.op || "");
  if (op === "status") {
    const status = offlineStore.status();
    return { state: status.state, online: status.online, pending: status.pending, conflicts: status.conflicts };
  }
  const name = String(data.collection || "");
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name)) throw new Error(tr("plugins.invalidCollection"));
  const collection = offlineStore.pluginCollection(pluginId, name);
  const id = data.recordId === undefined ? undefined : String(data.recordId).slice(0, 120);
  if (op === "list") return collection.list();
  if (op === "get") return collection.get(id);
  if (op === "put") { if (!id) throw new Error(tr("plugins.missingIdentifier")); return collection.put(id, data.data ?? null); }
  if (op === "delete") { if (!id) throw new Error(tr("plugins.missingIdentifier")); return collection.remove(id); }
  if (op === "pull") return collection.pull();
  throw new Error(tr("plugins.unknownOfflineOperation"));
}

// XMLHttpRequest: fetch gives no progress for uploads, and a video from a phone takes a while.
function sendDeviceFile(host, { path, file }, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", path);
    request.withCredentials = true;
    for (const [name, value] of Object.entries({ ...authHeaders(host), "Content-Type": "application/octet-stream" })) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
    request.onload = () => {
      let body = {};
      try { body = JSON.parse(request.responseText || "{}"); } catch { /* not JSON: the status says enough */ }
      if (request.status >= 200 && request.status < 300 && body.file) resolve(body.file);
      else reject(Object.assign(new Error(body.error ? tr(body.error) : tr("common.error2", request.status)), { status: request.status }));
    };
    request.onerror = () => reject(new Error(tr("plugins.uploadInterrupted")));
    request.send(file);
  });
}

async function downloadPluginFile(host, routePath, filename) {
  const response = await fetch(routePath, { credentials: "include", headers: authHeaders(host) });
  if (!response.ok) throw new Error(tr("common.downloadFailed", response.status));
  await saveBlob(await response.blob(), filename);
  return true;
}

// Loads a package image as a Blob (frames lack network access) using a bounded memory cache + CacheStorage.
export async function pluginAsset(host, pluginId, version, value) {
  const name = assetPath(value);
  if (!name) throw new Error(tr("plugins.invalidImage"));
  const key = assetKey(pluginId, version, name);
  if (assetMemory.has(key)) return assetMemory.get(key);
  const cache = typeof caches !== "undefined" ? await caches.open(ASSET_CACHE).catch(() => null) : null;
  let response = await cache?.match(key).catch(() => null);
  if (!response) {
    const fetched = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/assets/${name}`, { credentials: "include", headers: authHeaders(host) });
    if (!fetched.ok) throw Object.assign(new Error(tr("plugins.imageUnavailable", fetched.status)), { status: fetched.status });
    response = fetched;
    if (cache) {
      for (const old of await cache.keys()) {
        const pathname = new URL(old.url).pathname;
        if (pathname.startsWith(`/plugin-asset/local/${pluginId}/`) && pathname.endsWith(`/${name}`) && pathname !== key) {
          await cache.delete(old);
        }
      }
      await cache.put(key, response.clone()).catch(() => {});
    }
  }
  const blob = await response.blob();
  if (assetMemory.size >= ASSET_MEMORY_MAX) assetMemory.delete(assetMemory.keys().next().value);
  assetMemory.set(key, blob);
  return blob;
}

async function memberCards(api, host, sharing) {
  const reply = await api("/api/profiles").catch(() => null);
  const members = shareMembers(sharing, reply?.profiles || [], host.profileId?.() || reply?.activeProfileId || null);
  return Promise.all(members.map(async ({ name, avatarUrl }) => {
    let avatar = null;
    if (avatarUrl) {
      const response = await fetch(avatarUrl, { credentials: "include", headers: authHeaders(host) }).catch(() => null);
      const blob = response?.ok ? await response.blob().catch(() => null) : null;
      avatar = blob && blob.size <= AVATAR_MAX_BYTES && blob.type.startsWith("image/") ? new Blob([blob], { type: blob.type }) : null;
    }
    return { name, avatar };
  }));
}

// Resolves frame HTML source: srcdoc in native app, service worker cache on web (offline-ready), else signed link.
async function frameSource(api, host, pluginId, viewId, permissions = []) {
  const doc = await api(`/api/plugins/${encodeURIComponent(pluginId)}/frame/${encodeURIComponent(viewId)}/document`)
    .catch((error) => { if (host.native || (typeof navigator !== "undefined" && navigator.serviceWorker?.controller)) throw error; return null; });
  if (doc?.html && host.native) return { srcdoc: doc.html };
  if (doc?.html && typeof caches !== "undefined" && typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    const prefix = `/plugin-frame/local/${pluginId}/${viewId}/`;
    const url = `${prefix}${doc.hash || "page"}`;
    // A stuck Cache Storage (after an unclean shutdown) falls back to the signed link instead of loading forever.
    const cached = await withTimeout((async () => {
      const cache = await caches.open(FRAME_CACHE);
      for (const old of await cache.keys()) if (new URL(old.url).pathname.startsWith(prefix)) await cache.delete(old);
      await cache.put(url, new Response(doc.html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": withFrameImages(FRAME_POLICY, permissions),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      }));
      return true;
    })(), BROWSER_STORAGE_MS).catch(() => false);
    // Omit sandbox attribute here because the service worker will not intercept sandboxed navigations; CSP enforces sandbox.
    if (cached) return { src: url, sandboxedByPolicy: true };
  }
  const reply = await api(`/api/plugins/${encodeURIComponent(pluginId)}/frame/${encodeURIComponent(viewId)}`);
  return { src: reply.url };
}

export async function prefetchPluginOffline(api, host, plugins) {
  if (!api) return;
  for (const plugin of plugins) {
    const offline = plugin.offline;
    if (!offline || plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) {
      if (view.kind === "frame" && offline.views?.includes(view.id)) {
        await api(`/api/plugins/${encodeURIComponent(plugin.id)}/frame/${encodeURIComponent(view.id)}/document`).catch(() => {});
      }
    }
    for (const route of offline.routes || []) await api(`/api/plugins/${encodeURIComponent(plugin.id)}/routes${route}`).catch(() => {});
    if (offline.views?.length) {
      const list = await api(`/api/plugins/${encodeURIComponent(plugin.id)}/assets`).catch(() => null);
      for (const asset of list?.assets || []) await pluginAsset(host, plugin.id, plugin.version, asset.path).catch(() => {});
    }
  }
}

export function PluginFrame({ plugin, viewId, title, api, onView, host, offlineStore, pluginCache, active }) {
  const pluginId = plugin.id;
  const [source, setSource] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [isUnreachable, setIsUnreachable] = useState(false);
  const isStuck = useIsStuck(!source && !error);
  const loading = useRef(null);
  const [sharing, setSharing] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [commentRequest, setCommentRequest] = useState(null);
  const frame = useRef(null);
  const commentGate = useRef(null);
  commentGate.current ||= dialogGate({ gesture: userGesture });

  const load = useCallback(() => {
    if (loading.current) return loading.current;
    const run = frameSource(api, host, pluginId, viewId, plugin.permissions || []).then((next) => {
      if (loading.current === run) { setIsUnreachable(false); setSource(next); }
    }, (failure) => {
      if (loading.current !== run) return;
      if (failure.status) setError(failure.message); else setIsUnreachable(true);
    }).finally(() => { if (loading.current === run) loading.current = null; });
    loading.current = run;
    return run;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compare permissions by value so re-renders do not reload the iframe
  }, [api, host, pluginId, viewId, plugin.version, (plugin.permissions || []).join(" ")]);
  useEffect(() => {
    setSource(null);
    setLoaded(false);
    setError("");
    setIsUnreachable(false);
    void load();
    return () => { loading.current = null; };
  }, [load]);

  const post = useCallback((message) => { frame.current?.contentWindow?.postMessage(message, "*"); }, []);

  useEffect(() => {
    const push = () => post({ type: "noyau:context", context: frameContext({ host, offlineStore }) });
    const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(push) : null;
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-density", "data-font", "lang", "style"] });
    const synced = (event) => post({ type: "noyau:synced", collections: event.detail?.collections || [] });
    window.addEventListener("online", push);
    window.addEventListener("offline", push);
    window.addEventListener("noyau:offline-synced", synced);
    return () => {
      observer?.disconnect();
      window.removeEventListener("online", push);
      window.removeEventListener("offline", push);
      window.removeEventListener("noyau:offline-synced", synced);
    };
  }, [host, offlineStore, post]);

  // Only a nudge: the page asks for the item when it is ready (noyau:item).
  useEffect(() => {
    const nudge = (event) => { if (event.detail?.view === `plugin:${pluginId}/${viewId}`) post({ type: "noyau:item" }); };
    window.addEventListener(FRAME_ITEM_EVENT, nudge);
    return () => window.removeEventListener(FRAME_ITEM_EVENT, nudge);
  }, [pluginId, viewId, post]);

  useEffect(() => {
    if (!active && sharing) { sharing.resolve(null); setSharing(null); }
    if (!active && connecting) { connecting.resolve(null); setConnecting(null); }
    if (!active && commentRequest) { commentRequest.resolve(false); setCommentRequest(null); }
  }, [active, sharing, connecting, commentRequest]);

  useEffect(() => {
    const onMessage = async (event) => {
      const data = event.data;
      if (!frame.current || event.source !== frame.current.contentWindow || typeof data?.type !== "string" || !data.type.startsWith("noyau:")) return;
      if (data.type === "noyau:result" || data.type === "noyau:synced") return;
      const reply = { type: "noyau:result", id: data.id };
      try {
        if (!active && ["noyau:open", "noyau:shareText", "noyau:share", "noyau:navigate", "noyau:download", "noyau:reminders"].includes(data.type)) throw new Error(tr("plugins.invalidAction"));
        if (data.type === "noyau:context") reply.result = frameContext({ host, offlineStore });
        else if (data.type === "noyau:item") {
          reply.result = takeFrameItem(`plugin:${pluginId}/${viewId}`);
          const opening = reply.result?.link ? frameOpening(`plugin:${pluginId}/${viewId}`) : null;
          if (opening) void api("/api/voice/opened", { method: "POST", body: JSON.stringify({ opening }) }).catch(() => {});
        } else if (data.type === "noyau:opened") {
          // The page says which link it followed and what it shows now: the assistant's answer waits for it.
          const opening = frameOpening(`plugin:${pluginId}/${viewId}`, { done: true });
          if (opening) await api("/api/voice/opened", { method: "POST", body: JSON.stringify({ opening, link: String(data.link || ""), showing: String(data.showing || "").slice(0, 80) }) });
          reply.result = Boolean(opening);
        }
        else if (data.type === "noyau:offline") reply.result = await offlineBridge(offlineStore, pluginId, data);
        else if (data.type === "noyau:core") reply.result = await coreBridge(plugin, data, api, tr, { logoOf: projectLogo, stillOf: (projectId, name) => projectVideoStill(api, projectId, name) });
        else if (data.type === "noyau:request") {
          const { path, method } = pluginRequestPath(pluginId, data, tr);
          reply.result = await api(path, { method, ...pluginRequestBody(method, data) });
        } else if (data.type === "noyau:upload") {
          const source = event.source;
          reply.result = await sendDeviceFile(host, uploadFile(plugin, data, tr), (progress) => source.postMessage({ type: "noyau:progress", id: data.id, progress }, "*"));
        } else if (data.type === "noyau:download") {
          if (data.content !== undefined) {
            const file = downloadContent(pluginId, data, tr);
            await saveBlob(file.blob, file.filename);
            reply.result = true;
          } else {
            const { path } = pluginRequestPath(pluginId, { path: data.path }, tr);
            reply.result = await downloadPluginFile(host, path, downloadName(data.filename, pluginId));
          }
        } else if (data.type === "noyau:open") {
          const target = openTarget(plugin, data, tr);
          if (!userGesture()) throw new Error(tr("plugins.openingRefusedUserGestureExpected"));
          if (target.confirm && !(await noyauConfirm(tr("plugins.wantsOpenPage", plugin.name || pluginId, target.host), { title: tr("plugins.open", target.host), confirmLabel: tr("common.open") }))) {
            reply.result = { opened: false };
          } else {
            await host.openUrl(target.url);
            reply.result = { opened: true };
          }
        } else if (data.type === "noyau:shareText") {
          const share = shareTextRequest(plugin, data, tr);
          if (!userGesture()) throw new Error(tr("plugins.sharingRefusedUserGestureExpected"));
          reply.result = await host.shareText(share);
        } else if (data.type === "noyau:reminders") {
          const reminders = reminderSet(plugin, data, Date.now(), tr);
          const profile = host.profileId?.();
          reply.result = profile ? await host.setReminders(pluginId, profile, reminders, { requestPermission: data.ask !== false }) : { native: false };
        } else if (data.type === "noyau:cache") {
          if (!plugin.permissions?.includes("storage:device")) throw new Error(tr("plugins.permissionNotGranted", "storage:device"));
          const cache = pluginCache();
          if (!cache) throw new Error(tr("plugins.cacheUnavailableDevice"));
          reply.result = await cache.call(pluginId, host.profileId?.(), data, tr);
        } else if (data.type === "noyau:asset") {
          reply.result = await pluginAsset(host, pluginId, plugin.version, data.path);
        } else if (data.type === "noyau:navigate") {
          const target = navigationTarget(pluginId, data, tr);
          const pb = target === "playbooks" ? playbookNavigation(data) : null;
          const url = projectTabNavigation(data);
          if (pb) window.dispatchEvent(new CustomEvent("noyau:open-playbook", { detail: pb }));
          else if (url) window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url } }));
          else onView?.(target);
          reply.result = true;
        } else if (data.type === "noyau:share") {
          const ask = shareRequest(plugin, data, tr);
          const chosen = await new Promise((resolve) => setSharing({ ...ask, resolve }));
          reply.result = data.members === true ? { sharing: chosen, members: chosen ? await memberCards(api, host, chosen) : [] } : chosen;
        } else if (data.type === "noyau:connect") {
          reply.result = await connectBridge(plugin, data, api, (ask) => {
            if (!active) throw new Error(tr("plugins.invalidAction"));
            if (!userGesture()) throw new Error(tr("plugins.openingRefusedUserGestureExpected"));
            return new Promise((resolve) => setConnecting({ ...ask, resolve }));
          }, tr);
        } else if (data.type === "noyau:comments") {
          if (!active) throw new Error(tr("plugins.invalidAction"));
          reply.result = await commentGate.current((show) => commentsBridge(plugin, data, api, (ask) => show(() => new Promise((resolve) => setCommentRequest({ ...ask, resolve }))), tr, (url) => window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url } }))), tr);
        } else if (data.type === "noyau:action") {
          const action = String(data.action || "");
          if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(action)) throw new Error(tr("plugins.invalidAction"));
          const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: data.payload ?? null }) });
          reply.result = response.result;
          if (response.offlineQueued) reply.queued = true;
        } else {
          throw new Error(tr("plugins.unknownMessage"));
        }
      } catch (failure) {
        reply.error = failure.message;
        if (failure.status) reply.status = failure.status;
        if (failure.code || failure.body?.code) reply.code = failure.code || failure.body.code;
        if (failure.retryAfter > 0) reply.retryAfter = Math.ceil(failure.retryAfter);
      }
      // Opaque sandboxed origin requires "*" targetOrigin; event.source limits delivery to this iframe.
      event.source.postMessage(reply, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [active, api, host, offlineStore, onView, plugin, pluginCache, pluginId, viewId]);

  if (error) return <p className="nyplug-notice tone-danger" role="alert">{error}</p>;
  if (!source && (isUnreachable || isStuck)) return <LoadProblem onRetry={load} />;
  const closeShare = (value) => { sharing?.resolve(value); setSharing(null); };
  return <>
    {!loaded && <NoyauLoading deferred size={36} className="nyplug-frame-loading" />}
    {source && <iframe
      hidden={!loaded}
      ref={frame}
      className="nyplug-frame"
      title={title}
      referrerPolicy="no-referrer"
      data-plugin-frame={pluginId}
      {...(source.srcdoc !== undefined ? { srcDoc: source.srcdoc } : { src: source.src })}
      {...(source.sandboxedByPolicy ? {} : { sandbox: "allow-scripts allow-forms" })}
      onLoad={() => { setLoaded(true); post({ type: "noyau:context", context: frameContext({ host, offlineStore }) }); }}
    />}
    {active && connecting && (
      <React.Suspense fallback={null}>
        <AccessCreateDialog api={api} plugin={plugin} project={connecting.project} serviceId={connecting.service} serviceName={connecting.title} connection={connecting.connection} onClose={(setup) => { connecting.resolve(setup); setConnecting(null); }} />
      </React.Suspense>
    )}
    {active && commentRequest && (
      <React.Suspense fallback={null}>
        <CommentRequestDialog api={api} request={commentRequest} onClose={(isConfirmed) => { commentRequest.resolve(isConfirmed === true); setCommentRequest(null); }} />
      </React.Suspense>
    )}
    {active && sharing && (
      <React.Suspense fallback={null}>
        <ShareDialog
          api={api}
          title={sharing.title}
          kindLabel={sharing.kindLabel}
          sharing={sharing.sharing}
          ownerId={host.profileId?.() || null}
          onSave={async (value) => closeShare(value)}
          onClose={() => closeShare(null)}
        />
      </React.Suspense>
    )}
  </>;
}
