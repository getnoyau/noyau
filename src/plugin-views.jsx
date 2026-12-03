// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import "./plugin-views.css";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { coreBridge, downloadContent, downloadName, navigationTarget, openTarget, pluginRequestPath, reminderSet, shareMembers, shareRequest, shareTextRequest } from "./plugin-bridge.js";
import { noyauConfirm } from "./dialog-host.jsx";
import { assetPath, withFrameImages } from "../shared/plugin-manifest.js";
import { createPluginCache } from "./plugin-cache.js";
import { saveBlob } from "./project-file-utils.js";
import { sessionAuthHeaders } from "./session-token.js";

const ShareDialog = React.lazy(() => import("./share-dialog.jsx"));

// Vues des plugins tiers : blocs déclaratifs rendus par Noyau, ou page isolée en iframe (sans cookies ni réseau).
// Identifiant de vue côté client : « plugin:<id>/<vue> ».
let request = null;
let state = { plugins: [] };
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };

let offlineStore = null;
// native: the app shows frame pages from a srcdoc (no page CSP there); the web goes through the service worker cache.
// openUrl, shareText, setReminders, pruneReminders: device helpers (native-mobile.js), given by the app shell.
const webShareText = async ({ title, text }) => {
  if (navigator.share) { await navigator.share({ title, text }); return { shared: true }; }
  await navigator.clipboard.writeText(text);
  return { copied: true };
};
let host = {
  native: false, profileId: () => null,
  openUrl: async (url) => { window.open(url, "_blank", "noopener,noreferrer"); },
  shareText: webShareText,
  setReminders: async () => ({ native: false }),
  pruneReminders: async () => {},
};
export function configurePluginViews(api, offline = null, options = {}) {
  request = api;
  offlineStore = offline;
  host = { ...host, ...options };
}

// Pont « noyau:offline » des pages en iframe : uniquement les collections que le plugin a déclarées.
async function offlineBridge(pluginId, data) {
  if (!offlineStore) throw new Error(tr("Stockage hors ligne indisponible."));
  const op = String(data.op || "");
  if (op === "status") { const status = offlineStore.status(); return { state: status.state, online: status.online, pending: status.pending, conflicts: status.conflicts }; }
  const name = String(data.collection || "");
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name)) throw new Error(tr("Collection invalide."));
  const collection = offlineStore.pluginCollection(pluginId, name);
  const id = data.recordId === undefined ? undefined : String(data.recordId).slice(0, 120);
  if (op === "list") return collection.list();
  if (op === "get") return collection.get(id);
  if (op === "put") { if (!id) throw new Error(tr("Identifiant manquant.")); return collection.put(id, data.data ?? null); }
  if (op === "delete") { if (!id) throw new Error(tr("Identifiant manquant.")); return collection.remove(id); }
  if (op === "pull") return collection.pull();
  throw new Error(tr("Opération hors ligne inconnue."));
}

let deviceCache = null;
const pluginCache = () => { if (!deviceCache && typeof indexedDB !== "undefined") deviceCache = createPluginCache(); return deviceCache; };
// Sign-out: no plugin cache stays on the device.
export async function purgePluginCaches() { await pluginCache()?.purge(null).catch(() => {}); }

export async function refreshPluginContributions() {
  if (!request) return;
  try {
    const body = await request("/api/plugins/contributions");
    state = { plugins: body.plugins || [], reinstall: Array.isArray(body.reinstall) ? body.reinstall : [], loaded: true };
    // Reminders of a plugin gone (uninstalled, closed, notifications withdrawn) leave the device.
    const keep = new Set(state.plugins.filter((plugin) => plugin.permissions?.includes("notifications")).map((plugin) => plugin.id));
    const profile = host.profileId?.();
    if (profile) void Promise.resolve(host.pruneReminders(profile, keep)).catch(() => {});
    // Caches of a plugin uninstalled, closed to this account or without storage:device leave the device.
    const cached = new Set(state.plugins.filter((plugin) => plugin.permissions?.includes("storage:device")).map((plugin) => plugin.id));
    void pluginCache()?.purge(cached).catch(() => {});
  } catch { state = { plugins: [], reinstall: [], loaded: true }; }
  emit();
  if (typeof navigator === "undefined" || navigator.onLine !== false) void prefetchPluginOffline().catch(() => {});
}

export function resetPluginContributions() { state = { plugins: [] }; emit(); }

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const usePluginContributions = () => useSyncExternalStore(subscribe, () => state, () => state);

export const pluginViewId = (pluginId, viewId) => `plugin:${pluginId}/${viewId}`;
export const isPluginView = (view) => typeof view === "string" && /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(view);

// Admins only: former built-in modules whose catalogue reinstall failed (network, catalogue down). One click retries.
const MODULE_NAMES = { calendar: "Calendrier", groceries: "Courses", budget: "Budget" };
export function ReinstallBanner({ api }) {
  const { reinstall = [] } = usePluginContributions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const failed = reinstall.filter((item) => item.error);
  if (!failed.length) return null;
  const names = failed.map((item) => tr(MODULE_NAMES[item.module] || item.id)).join(", ");
  async function retry() {
    setBusy(true); setError("");
    try {
      const result = await api("/api/plugins/reinstall", { method: "POST" });
      const still = (result?.results || []).find((item) => !item.reinstalled);
      if (still) setError(still.error || tr("La réinstallation a échoué."));
      await refreshPluginContributions();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <aside className="nyplug-reinstall" role="status">
    <AppIcon name="refresh" size={16} />
    <span><strong>{tr("À réinstaller : {0}", names)}</strong><small>{error || tr("Ces modules sont devenus des plugins du catalogue. Vos données sont gardées.")}</small></span>
    <button type="button" className="nyplug-reinstall-button" onClick={retry} disabled={busy}>{busy ? tr("Réinstallation…") : tr("Réinstaller")}</button>
  </aside>;
}

// A former built-in page id (view "aliases" in the manifest) opens the plugin page that replaced it: saved views, deep links, notifications.
export function pluginViewForAlias(view, plugins = state.plugins) {
  if (typeof view !== "string" || !view || isPluginView(view)) return null;
  for (const plugin of plugins || []) {
    const entry = (plugin.views || []).find((item) => item.kind !== "builtin" && item.aliases?.includes(view));
    if (entry) return pluginViewId(plugin.id, entry.id);
  }
  return null;
}

// Plugin pages that open without network (contributes.offline.views), for the offline home and the offline view guard.
export function offlinePluginViews(plugins = state.plugins) {
  const out = [];
  for (const plugin of plugins || []) {
    if (plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) if (view.kind !== "builtin" && plugin.offline?.views?.includes(view.id)) out.push({ view: pluginViewId(plugin.id, view.id), title: view.title, plugin });
  }
  return out;
}

// Entrées de navigation des plugins tiers ; les plugins intégrés ont déjà leurs entrées historiques.
export function usePluginNav(place) {
  const { plugins } = usePluginContributions();
  const out = [];
  for (const plugin of plugins) {
    if (plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) {
      if (view.kind === "builtin" || (place && view.nav !== place && !(place === "more" && view.nav === "sidebar"))) continue;
      out.push({ id: pluginViewId(plugin.id, view.id), title: view.title, plugin });
    }
  }
  return out;
}

export function PluginGlyph({ plugin, size = 16 }) {
  if (!plugin?.icon) return <AppIcon name="grid" size={size} />;
  const image = `url("data:image/svg+xml;utf8,${encodeURIComponent(plugin.icon)}")`;
  return <i className="nyplug-glyph" style={{ width: size, height: size, WebkitMaskImage: image, maskImage: image }} aria-hidden="true" />;
}

function Field({ field, value, onChange }) {
  const id = `nyplug-field-${field.key}`;
  if (field.type === "boolean") return <label className="checkbox-option"><input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />{field.label}</label>;
  return <label className="nyplug-field" htmlFor={id}><span>{field.label}</span>
    {field.type === "textarea"
      ? <textarea id={id} value={value ?? ""} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} rows={4} />
      : <input id={id} type={field.type === "number" ? "number" : "text"} value={value ?? ""} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} />}
  </label>;
}

function BlockForm({ block, act, busy }) {
  const initial = () => Object.fromEntries(block.fields.map((field) => [field.key, field.value]));
  const [values, setValues] = useState(initial);
  const submit = async (event) => {
    event.preventDefault();
    if (await act(block.action, values)) setValues(initial());
  };
  return <form className="nyplug-form" onSubmit={submit}>
    {block.fields.map((field) => <Field key={field.key} field={field} value={values[field.key]} onChange={(next) => setValues((current) => ({ ...current, [field.key]: next }))} />)}
    <button type="submit" className="nyadm-primary" disabled={busy}>{block.submit}</button>
  </form>;
}

function Block({ block, act, busy }) {
  switch (block.type) {
    case "heading": { const Tag = `h${Math.min(block.level + 1, 4)}`; return <Tag className="nyplug-heading">{block.text}</Tag>; }
    case "text": return <p className={`nyplug-text tone-${block.tone}`}>{block.text}</p>;
    case "notice": return <p className={`nyplug-notice tone-${block.tone}`} role="note">{block.text}</p>;
    case "stat": return <div className="nyplug-stat"><small>{block.label}</small><strong>{block.value}</strong>{block.hint && <small>{block.hint}</small>}</div>;
    case "divider": return <hr className="nyplug-divider" />;
    case "link": return <a className="nyplug-link" href={block.href} target="_blank" rel="noopener noreferrer">{block.label}</a>;
    case "list": return <ul className="nyplug-list">{block.items.map((item, index) => <li key={index}><span><b>{item.title}</b>{item.subtitle && <small>{item.subtitle}</small>}</span>{item.meta && <em>{item.meta}</em>}</li>)}</ul>;
    case "button": return <button type="button" className={block.style === "primary" ? "nyadm-primary" : "nyadm-ghost"} disabled={busy} onClick={() => act(block.action, block.payload)}>{block.label}</button>;
    case "form": return <BlockForm block={block} act={act} busy={busy} />;
    case "row": return <div className="nyplug-row">{block.children.map((child, index) => <Block key={index} block={child} act={act} busy={busy} />)}</div>;
    default: return null;
  }
}

// Rendu de blocs : chaque bouton ou formulaire appelle une action du plugin, puis la vue se recharge.
export function PluginBlocks({ pluginId, source, api, compact = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    const synced = (event) => { if ((event.detail?.collections || []).includes("plugins")) { setQueued(false); void loadRef.current?.(); } };
    window.addEventListener("noyau:offline-synced", synced);
    return () => window.removeEventListener("noyau:offline-synced", synced);
  }, []);
  const loadRef = useRef(null);
  const load = useCallback(async () => {
    try { setData(await api(source)); setError(""); } catch (failure) { setError(failure.message); }
  }, [api, source]);
  loadRef.current = load;
  useEffect(() => { setData(null); void load(); }, [load]);
  const act = useCallback(async (action, payload) => {
    setBusy(true); setError("");
    try {
      const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: payload ?? null }) });
      // Hors ligne, l'action part au retour du réseau : on le dit au lieu de relire une vue qui ne bougera pas.
      if (response?.offlineQueued) { setQueued(true); return true; }
      await load();
      return true;
    } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  }, [api, pluginId, load]);
  return <div className={`nyplug-blocks${compact ? " compact" : ""}`} data-plugin-blocks={pluginId}>
    {!data && !error && <p className="nyplug-text tone-muted">{tr("Chargement…")}</p>}
    {data?.blocks.map((block, index) => <Block key={index} block={block} act={act} busy={busy} />)}
    {queued && <p className="nyplug-notice tone-muted" role="status">{tr("Enregistré sur cet appareil, envoyé au retour du réseau.")}</p>}
    {error && <p className="nyplug-notice tone-danger" role="alert">{error}</p>}
  </div>;
}

// Design tokens handed to frame pages (noyau:context), so a plugin page looks like the rest of Noyau.
const THEME_TOKENS = ["--ny-canvas", "--ny-surface", "--ny-surface-raised", "--ny-surface-hover", "--ny-surface-active", "--ny-sidebar", "--ny-border", "--ny-border-subtle", "--ny-input-border",
  "--ny-text", "--ny-text-muted", "--ny-text-faint", "--ny-accent", "--ny-accent-contrast", "--ny-accent-soft", "--ny-focus", "--ny-tint", "--ny-overlay", "--ny-shadow-pop",
  "--ny-error-surface", "--ny-warning-surface", "--ny-info-surface", "--ny-state-error", "--ny-state-waiting", "--ny-state-working", "--ny-state-available",
  "--ny-font-sans", "--ny-font-mono", "--ny-radius-sm", "--ny-radius-md", "--ny-radius", "--ny-radius-lg", "--ny-radius-xl", "--ny-radius-pill",
  "--ny-space-1", "--ny-space-2", "--ny-space-3", "--ny-space-4", "--ny-space-5", "--ny-space-6", "--ny-space-8",
  "--ny-text-2xs", "--ny-text-xs", "--ny-text-sm", "--ny-text-md", "--ny-text-lg", "--ny-text-xl", "--ny-text-2xl",
  "--ny-weight-regular", "--ny-weight-medium", "--ny-weight-strong", "--ny-row-height", "--ny-touch-target", "--ny-duration", "--ny-ease"];

export function frameContext() {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  const style = root ? getComputedStyle(root) : null;
  const tokens = style ? Object.fromEntries(THEME_TOKENS.map((name) => [name, style.getPropertyValue(name).trim()]).filter(([, value]) => value)) : {};
  const status = offlineStore?.status?.() || { online: true };
  return { theme: root?.dataset.theme === "light" ? "light" : "dark", language: LANGUAGE, tokens, profileId: host.profileId?.() || null, online: status.online !== false, native: host.native === true };
}

// noyau:download : a file served by one of the plugin's own GET routes, saved through the usual download path.
async function downloadPluginFile(path, filename) {
  const headers = sessionAuthHeaders(undefined, host.native);
  const profile = host.profileId?.();
  if (profile) headers["x-noyau-profile"] = profile;
  const response = await fetch(path, { credentials: "include", headers });
  if (!response.ok) throw new Error(tr("Téléchargement impossible : {0}", response.status));
  await saveBlob(await response.blob(), filename);
  return true;
}

// shareText and open ask for a gesture in the frame: user activation reaches the parent page from its frames.
const userGesture = () => typeof navigator === "undefined" || !navigator.userActivation || navigator.userActivation.isActive;

// noyau:asset : an image of the installed package, as a Blob (the frame has no network). Kept per version, so offline works.
const ASSET_CACHE = "plugin-assets";
const assetMemory = new Map();
const assetKey = (pluginId, version, name) => `/plugin-asset/local/${pluginId}/${encodeURIComponent(version || "0")}/${name}`;
async function pluginAsset(pluginId, version, value) {
  const name = assetPath(value);
  if (!name) throw new Error(tr("Image invalide."));
  const key = assetKey(pluginId, version, name);
  if (assetMemory.has(key)) return assetMemory.get(key);
  const cache = typeof caches !== "undefined" ? await caches.open(ASSET_CACHE).catch(() => null) : null;
  let response = await cache?.match(key).catch(() => null);
  if (!response) {
    const headers = sessionAuthHeaders(undefined, host.native);
    const profile = host.profileId?.();
    if (profile) headers["x-noyau-profile"] = profile;
    const fetched = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/assets/${name}`, { credentials: "include", headers });
    if (!fetched.ok) throw Object.assign(new Error(tr("Image indisponible : {0}", fetched.status)), { status: fetched.status });
    response = fetched;
    if (cache) {
      for (const old of await cache.keys()) { const path = new URL(old.url).pathname; if (path.startsWith(`/plugin-asset/local/${pluginId}/`) && path.endsWith(`/${name}`) && path !== key) await cache.delete(old); }
      await cache.put(key, response.clone()).catch(() => {});
    }
  }
  const blob = await response.blob();
  assetMemory.set(key, blob);
  return blob;
}

// noyau:share with members: names and avatars of the accounts chosen; avatars go as Blobs (the frame has no network).
const AVATAR_MAX = 256 * 1024;
async function memberCards(api, sharing) {
  const reply = await api("/api/profiles").catch(() => null);
  const members = shareMembers(sharing, reply?.profiles || [], host.profileId?.() || reply?.activeProfileId || null);
  return Promise.all(members.map(async ({ name, avatarUrl }) => {
    let avatar = null;
    if (avatarUrl) {
      const headers = sessionAuthHeaders(undefined, host.native);
      const profile = host.profileId?.();
      if (profile) headers["x-noyau-profile"] = profile;
      const response = await fetch(avatarUrl, { credentials: "include", headers }).catch(() => null);
      const blob = response?.ok ? await response.blob().catch(() => null) : null;
      avatar = blob && blob.size <= AVATAR_MAX && blob.type.startsWith("image/") ? new Blob([blob], { type: blob.type }) : null;
    }
    return { name, avatar };
  }));
}

const FRAME_CACHE = "plugin-frames";
const FRAME_POLICY = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'";

// Where the page is shown from: a srcdoc in the app, a service worker cache entry on the web (works offline), else the signed server link.
async function frameSource(api, pluginId, viewId, permissions = []) {
  const doc = await api(`/api/plugins/${encodeURIComponent(pluginId)}/frame/${encodeURIComponent(viewId)}/document`).catch((error) => { if (host.native || (typeof navigator !== "undefined" && navigator.serviceWorker?.controller)) throw error; return null; });
  if (doc?.html && host.native) return { srcdoc: doc.html };
  if (doc?.html && typeof caches !== "undefined" && typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    const prefix = `/plugin-frame/local/${pluginId}/${viewId}/`;
    const cache = await caches.open(FRAME_CACHE);
    for (const old of await cache.keys()) if (new URL(old.url).pathname.startsWith(prefix)) await cache.delete(old);
    const url = `${prefix}${doc.hash || "page"}`;
    await cache.put(url, new Response(doc.html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": withFrameImages(FRAME_POLICY, permissions), "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } }));
    // No sandbox attribute here: the service worker would not answer a sandboxed navigation; the cached CSP sandboxes the page.
    return { src: url, sandboxedByPolicy: true };
  }
  const reply = await api(`/api/plugins/${encodeURIComponent(pluginId)}/frame/${encodeURIComponent(viewId)}`);
  return { src: reply.url };
}

// Page du plugin en iframe : origine opaque, pont postMessage limité au plugin (actions, routes, collections, données accordées).
function PluginFrame({ plugin, viewId, title, api, onView }) {
  const pluginId = plugin.id;
  const [source, setSource] = useState(null);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(null);
  const frame = useRef(null);
  useEffect(() => {
    let alive = true;
    setSource(null); setError("");
    frameSource(api, pluginId, viewId, plugin.permissions || []).then((next) => { if (alive) setSource(next); }, (failure) => { if (alive) setError(failure.message); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- permissions compared by value: a new list object must not reload the page
  }, [api, pluginId, viewId, plugin.version, (plugin.permissions || []).join(" ")]);
  const post = useCallback((message) => { frame.current?.contentWindow?.postMessage(message, "*"); }, []);
  // Theme, language or network changes reach the open page.
  useEffect(() => {
    const push = () => post({ type: "noyau:context", context: frameContext() });
    const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(push) : null;
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-density", "data-font", "lang", "style"] });
    window.addEventListener("online", push); window.addEventListener("offline", push);
    const synced = (event) => post({ type: "noyau:synced", collections: event.detail?.collections || [] });
    window.addEventListener("noyau:offline-synced", synced);
    return () => { observer?.disconnect(); window.removeEventListener("online", push); window.removeEventListener("offline", push); window.removeEventListener("noyau:offline-synced", synced); };
  }, [post]);
  useEffect(() => {
    const onMessage = async (event) => {
      const data = event.data;
      if (!frame.current || event.source !== frame.current.contentWindow || typeof data?.type !== "string" || !data.type.startsWith("noyau:")) return;
      if (data.type === "noyau:result" || data.type === "noyau:synced") return;
      const reply = { type: "noyau:result", id: data.id };
      try {
        if (data.type === "noyau:context") reply.result = frameContext();
        else if (data.type === "noyau:offline") reply.result = await offlineBridge(pluginId, data);
        else if (data.type === "noyau:core") reply.result = await coreBridge(plugin, data, api, tr);
        else if (data.type === "noyau:request") {
          const { path, method } = pluginRequestPath(pluginId, data, tr);
          reply.result = await api(path, { method, ...(method === "GET" ? {} : { body: JSON.stringify(data.body ?? null) }) });
        } else if (data.type === "noyau:download") {
          if (data.content !== undefined) {
            const file = downloadContent(pluginId, data, tr);
            await saveBlob(file.blob, file.filename);
            reply.result = true;
          } else {
            const { path } = pluginRequestPath(pluginId, { path: data.path }, tr);
            reply.result = await downloadPluginFile(path, downloadName(data.filename, pluginId));
          }
        } else if (data.type === "noyau:open") {
          const target = openTarget(plugin, data, tr);
          if (!userGesture()) throw new Error(tr("Ouverture refusée : un geste de l'utilisateur est attendu."));
          if (target.confirm && !(await noyauConfirm(tr("{0} veut ouvrir une page sur {1}.", plugin.name || pluginId, target.host), { title: tr("Ouvrir {0} ?", target.host), confirmLabel: tr("Ouvrir") }))) reply.result = { opened: false };
          else { await host.openUrl(target.url); reply.result = { opened: true }; }
        } else if (data.type === "noyau:shareText") {
          const share = shareTextRequest(plugin, data, tr);
          if (!userGesture()) throw new Error(tr("Partage refusé : un geste de l'utilisateur est attendu."));
          reply.result = await host.shareText(share);
        } else if (data.type === "noyau:reminders") {
          const reminders = reminderSet(plugin, data, Date.now(), tr);
          const profile = host.profileId?.();
          reply.result = profile ? await host.setReminders(pluginId, profile, reminders, { requestPermission: data.ask !== false }) : { native: false };
        } else if (data.type === "noyau:cache") {
          if (!plugin.permissions?.includes("storage:device")) throw new Error(tr("Permission {0} non accordée.", "storage:device"));
          const cache = pluginCache();
          if (!cache) throw new Error(tr("Cache indisponible sur cet appareil."));
          reply.result = await cache.call(pluginId, host.profileId?.(), data, tr);
        } else if (data.type === "noyau:asset") {
          reply.result = await pluginAsset(pluginId, plugin.version, data.path);
        } else if (data.type === "noyau:navigate") {
          onView?.(navigationTarget(pluginId, data, tr));
          reply.result = true;
        } else if (data.type === "noyau:share") {
          const ask = shareRequest(plugin, data, tr);
          const chosen = await new Promise((resolve) => setSharing({ ...ask, resolve }));
          reply.result = data.members === true ? { sharing: chosen, members: chosen ? await memberCards(api, chosen) : [] } : chosen;
        } else if (data.type === "noyau:action") {
          const action = String(data.action || "");
          if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(action)) throw new Error(tr("Action invalide."));
          const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: data.payload ?? null }) });
          reply.result = response.result;
          // Action déclarée hors ligne et mise en file : la page le sait et peut l'afficher.
          if (response.offlineQueued) reply.queued = true;
        } else throw new Error(tr("Message inconnu."));
      } catch (failure) {
        reply.error = failure.message;
        if (failure.status) reply.status = failure.status;
        if (failure.retryAfter > 0) reply.retryAfter = Math.ceil(failure.retryAfter);
      }
      // Origine opaque (sandbox sans allow-same-origin) : « * », mais seulement vers cette iframe.
      event.source.postMessage(reply, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [api, plugin, pluginId, onView]);
  if (error) return <p className="nyplug-notice tone-danger" role="alert">{error}</p>;
  if (!source) return <p className="nyplug-text tone-muted">{tr("Chargement…")}</p>;
  const closeShare = (value) => { sharing?.resolve(value); setSharing(null); };
  return <>
    <iframe ref={frame} className="nyplug-frame" title={title} referrerPolicy="no-referrer" data-plugin-frame={pluginId}
      {...(source.srcdoc !== undefined ? { srcDoc: source.srcdoc } : { src: source.src })}
      {...(source.sandboxedByPolicy ? {} : { sandbox: "allow-scripts allow-forms" })}
      onLoad={() => post({ type: "noyau:context", context: frameContext() })} />
    {sharing && <React.Suspense fallback={null}><ShareDialog api={api} title={sharing.title} kindLabel={sharing.kindLabel} sharing={sharing.sharing} ownerId={host.profileId?.() || null} onSave={async (value) => closeShare(value)} onClose={() => closeShare(null)} /></React.Suspense>}
  </>;
}

// Online: keeps the device copy of declared offline frame pages and GET routes fresh, so they open without network later.
export async function prefetchPluginOffline(api = request) {
  if (!api) return;
  for (const plugin of state.plugins) {
    const offline = plugin.offline;
    if (!offline || plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) if (view.kind === "frame" && offline.views?.includes(view.id)) await api(`/api/plugins/${encodeURIComponent(plugin.id)}/frame/${encodeURIComponent(view.id)}/document`).catch(() => {});
    for (const route of offline.routes || []) await api(`/api/plugins/${encodeURIComponent(plugin.id)}/routes${route}`).catch(() => {});
    if (offline.views?.length) {
      const list = await api(`/api/plugins/${encodeURIComponent(plugin.id)}/assets`).catch(() => null);
      for (const asset of list?.assets || []) await pluginAsset(plugin.id, plugin.version, asset.path).catch(() => {});
    }
  }
}

export function PluginView({ view, api, onView }) {
  const { plugins } = usePluginContributions();
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  const entry = plugin?.views?.find((item) => item.id === viewId);
  if (!plugin || !entry) return <section className="nyplug-page"><p className="nyplug-notice">{tr("Ce plugin n'est pas disponible pour votre compte.")}</p></section>;
  return <section className="nyplug-page" data-plugin-view={view}>
    {!plugin.verified && <p className="nyplug-badge">{tr("Plugin non vérifié · {0}", plugin.name)}</p>}
    {entry.kind === "frame"
      ? <PluginFrame plugin={plugin} viewId={viewId} title={entry.title} api={api} onView={onView} />
      : <PluginBlocks pluginId={pluginId} source={`/api/plugins/${encodeURIComponent(pluginId)}/views/${encodeURIComponent(viewId)}`} api={api} />}
  </section>;
}

export function pluginViewTitle(view, plugins) {
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  return { title: plugin?.views?.find((item) => item.id === viewId)?.title || tr("Plugin"), subtitle: plugin?.name || "" };
}

// Réglages > Plugins, pour un membre : ce qui est installé sur l'instance, avec « Demander » quand ce n'est pas ouvert.
export function PluginCatalog({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { setData(await api("/api/plugins/catalog")); } catch (failure) { setError(failure.message); } }, [api]);
  useEffect(() => { void load(); }, [load]);
  const ask = async (id) => {
    setBusy(id); setError("");
    try { await api(`/api/plugins/${encodeURIComponent(id)}/request`, { method: "POST", body: JSON.stringify({}) }); await load(); }
    catch (failure) { setError(failure.message); } finally { setBusy(""); }
  };
  const plugins = data?.plugins || [];
  return <section className="panel nyadm-card" data-testid="plugin-catalog">
    <header className="nyadm-head"><div><strong>{tr("Plugins")}</strong><p>{tr("Installés par un administrateur. Chaque plugin ne voit que vos propres données.")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data && !plugins.length && <p className="nyplug-text tone-muted">{tr("Aucun plugin installé sur cette instance.")}</p>}
    <ul className="nyplug-catalog">{plugins.map((plugin) => <li key={plugin.id} data-plugin={plugin.id}>
      <span className="nyplug-catalog-icon"><PluginGlyph plugin={plugin} size={18} /></span>
      <span className="nyplug-catalog-main"><b>{plugin.name}</b><small>{plugin.description}</small></span>
      {plugin.available ? <span className="nyadm-chip accent">{tr("Disponible")}</span>
        : plugin.requested ? <span className="nyadm-chip">{tr("Demandé")}</span>
        : <button type="button" className="nyadm-ghost" disabled={busy === plugin.id} onClick={() => ask(plugin.id)} aria-label={tr("Demander {0}", plugin.name)}>{tr("Demander")}</button>}
    </li>)}</ul>
  </section>;
}
