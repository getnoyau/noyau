// SPDX-License-Identifier: AGPL-3.0-only
// Client plugin views: contributions store, navigation entries, declarative block renderer, and member catalogue.
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { createPluginCache } from "./cache.js";
import { PluginFrame, clearAssetMemory, frameContext as buildFrameContext, prefetchPluginOffline as prefetchOffline } from "./frame.jsx";
import "./views.css";

let request = null;
let state = { plugins: [] };
let refreshSequence = 0;
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };

let offlineStore = null;
const webShareText = async ({ title, text }) => {
  if (navigator.share) { await navigator.share({ title, text }); return { shared: true }; }
  await navigator.clipboard.writeText(text);
  return { copied: true };
};
let host = {
  native: false,
  profileId: () => null,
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

let deviceCache = null;
const pluginCache = () => { if (!deviceCache && typeof indexedDB !== "undefined") deviceCache = createPluginCache(); return deviceCache; };

export const frameContext = () => buildFrameContext({ host, offlineStore });
export const prefetchPluginOffline = (api = request) => prefetchOffline(api, host, state.plugins);

// Sign-out: remove all cached plugin navigation, assets, and IndexedDB data from this device.
export async function purgePluginCaches() {
  refreshSequence += 1;
  state = { plugins: [] };
  forgetPluginNav();
  emit();
  clearAssetMemory();
  await pluginCache()?.purge(null).catch(() => {});
}

// Cached navigation entries per profile so the sidebar renders immediately before /api/plugins/contributions returns.
const NAV_KEY = "noyau:plugin-nav";
const navKey = () => `${NAV_KEY}:${host.profileId?.() || "default"}`;
let navMemo = { key: null, plugins: null };

function cachedPluginNav() {
  const key = navKey();
  if (navMemo.key === key) return navMemo.plugins;
  let plugins = null;
  try { const value = JSON.parse(localStorage.getItem(key) || "null"); plugins = Array.isArray(value) ? value : null; } catch {}
  navMemo = { key, plugins };
  return plugins;
}

function rememberPluginNav(plugins) {
  const slim = plugins
    .filter((plugin) => plugin.kind !== "bundled" && plugin.views?.length)
    .map((plugin) => ({ id: plugin.id, kind: plugin.kind, icon: plugin.icon, views: plugin.views.map(({ id, title, kind, nav }) => ({ id, title, kind, nav })) }));
  navMemo = { key: navKey(), plugins: slim };
  try { localStorage.setItem(navMemo.key, JSON.stringify(slim)); } catch {}
}

function forgetPluginNav() {
  navMemo = { key: null, plugins: null };
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(`${NAV_KEY}:`)) localStorage.removeItem(key); } catch {}
}

export async function refreshPluginContributions() {
  if (!request) return;
  const sequence = ++refreshSequence;
  try {
    const body = await request("/api/plugins/contributions");
    if (sequence !== refreshSequence) return;
    const next = { plugins: body.plugins || [], reinstall: Array.isArray(body.reinstall) ? body.reinstall : [], loaded: true };
    if (JSON.stringify(state) === JSON.stringify(next)) return;
    state = next;
    rememberPluginNav(state.plugins);
    const keepReminders = new Set(state.plugins.filter((plugin) => plugin.permissions?.includes("notifications")).map((plugin) => plugin.id));
    const profile = host.profileId?.();
    if (profile) void Promise.resolve(host.pruneReminders(profile, keepReminders)).catch(() => {});
    const keepCaches = new Set(state.plugins.filter((plugin) => plugin.permissions?.includes("storage:device")).map((plugin) => plugin.id));
    void pluginCache()?.purge(keepCaches).catch(() => {});
  } catch {
    if (sequence !== refreshSequence || state.loaded) return;
    state = { plugins: [], reinstall: [], loaded: true };
  }
  emit();
  if (typeof navigator === "undefined" || navigator.onLine !== false) void prefetchPluginOffline().catch(() => {});
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const usePluginContributions = () => useSyncExternalStore(subscribe, () => state, () => state);
export function usePluginNavKnown() {
  const { loaded } = usePluginContributions();
  return Boolean(loaded) || cachedPluginNav() !== null;
}

export const pluginViewId = (pluginId, viewId) => `plugin:${pluginId}/${viewId}`;
export const isPluginView = (view) => typeof view === "string" && /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(view);

const MODULE_NAMES = { calendar: "Calendar", groceries: "Groceries", budget: "Budget" };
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
      if (still) setError(still.error || tr("plugins.reinstallFailed"));
      await refreshPluginContributions();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <aside className="nyplug-reinstall" role="status">
    <AppIcon name="refresh" size={16} />
    <span><strong>{tr("plugins.reinstall2", names)}</strong><small>{error || tr("plugins.theseModulesNowCataloguePlugins")}</small></span>
    <button type="button" className="nyplug-reinstall-button" onClick={retry} disabled={busy}>{busy ? tr("plugins.reinstalling") : tr("plugins.reinstall")}</button>
  </aside>;
}

// Maps former built-in view ids via manifest aliases so saved views and deep links keep working.
export function pluginViewForAlias(view, plugins = state.plugins) {
  if (typeof view !== "string" || !view || isPluginView(view)) return null;
  for (const plugin of plugins || []) {
    const entry = (plugin.views || []).find((item) => item.kind !== "builtin" && item.aliases?.includes(view));
    if (entry) return pluginViewId(plugin.id, entry.id);
  }
  return null;
}

export function offlinePluginViews(plugins = state.plugins) {
  const out = [];
  for (const plugin of plugins || []) {
    if (plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) {
      if (view.kind !== "builtin" && plugin.offline?.views?.includes(view.id)) out.push({ view: pluginViewId(plugin.id, view.id), title: view.title, plugin });
    }
  }
  return out;
}

export function usePluginNav(place) {
  const { plugins: live, loaded } = usePluginContributions();
  const plugins = loaded ? live : cachedPluginNav() || live;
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

export function PluginBlocks({ pluginId, source, api, compact = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const loadRef = useRef(null);
  const load = useCallback(async () => {
    try { setData(await api(source)); setError(""); } catch (failure) { setError(failure.message); }
  }, [api, source]);
  loadRef.current = load;

  useEffect(() => {
    const synced = (event) => { if ((event.detail?.collections || []).includes("plugins")) { setQueued(false); void loadRef.current?.(); } };
    window.addEventListener("noyau:offline-synced", synced);
    return () => window.removeEventListener("noyau:offline-synced", synced);
  }, []);

  useEffect(() => { setData(null); void load(); }, [load]);

  const act = useCallback(async (action, payload) => {
    setBusy(true); setError("");
    try {
      const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: payload ?? null }) });
      // When queued offline, inform the user instead of re-fetching stale server state.
      if (response?.offlineQueued) { setQueued(true); return true; }
      await load();
      return true;
    } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  }, [api, pluginId, load]);

  return <div className={`nyplug-blocks${compact ? " compact" : ""}`} data-plugin-blocks={pluginId}>
    {!data && !error && <p className="nyplug-text tone-muted">{tr("common.loading")}</p>}
    {data?.blocks.map((block, index) => <Block key={index} block={block} act={act} busy={busy} />)}
    {queued && <p className="nyplug-notice tone-muted" role="status">{tr("plugins.savedDeviceSentWhenNetwork")}</p>}
    {error && <p className="nyplug-notice tone-danger" role="alert">{error}</p>}
  </div>;
}

export function PluginView({ view, api, onView }) {
  const { plugins } = usePluginContributions();
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  const entry = plugin?.views?.find((item) => item.id === viewId);
  if (!plugin || !entry) return <section className="nyplug-page"><p className="nyplug-notice">{tr("plugins.pluginNotAvailableAccount")}</p></section>;
  return <section className="nyplug-page" data-plugin-view={view}>
    {!plugin.verified && <p className="nyplug-badge">{tr("plugins.unverifiedPlugin", plugin.name)}</p>}
    {entry.kind === "frame"
      ? <PluginFrame plugin={plugin} viewId={viewId} title={entry.title} api={api} onView={onView} host={host} offlineStore={offlineStore} pluginCache={pluginCache} />
      : <PluginBlocks pluginId={pluginId} source={`/api/plugins/${encodeURIComponent(pluginId)}/views/${encodeURIComponent(viewId)}`} api={api} />}
  </section>;
}

export function pluginViewTitle(view, plugins) {
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  return { title: plugin?.views?.find((item) => item.id === viewId)?.title || tr("plugins.plugin"), subtitle: plugin?.name || "" };
}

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
    <header className="nyadm-head"><div><strong>{tr("common.plugins")}</strong><p>{tr("plugins.installedAdministratorEachPluginOnly")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data && !plugins.length && <p className="nyplug-text tone-muted">{tr("plugins.noPluginsInstalledInstance")}</p>}
    <ul className="nyplug-catalog">{plugins.map((plugin) => <li key={plugin.id} data-plugin={plugin.id}>
      <span className="nyplug-catalog-icon"><PluginGlyph plugin={plugin} size={18} /></span>
      <span className="nyplug-catalog-main"><b>{plugin.name}</b><small>{plugin.description}</small></span>
      {plugin.available ? <span className="nyadm-chip accent">{tr("common.available")}</span>
        : plugin.requested ? <span className="nyadm-chip">{tr("plugins.requested")}</span>
        : <button type="button" className="nyadm-ghost" disabled={busy === plugin.id} onClick={() => ask(plugin.id)} aria-label={tr("plugins.request", plugin.name)}>{tr("common.ask")}</button>}
    </li>)}</ul>
  </section>;
}
