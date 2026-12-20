// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { refreshPluginUpdates } from "../admin/update-store.js";
import { setModules } from "../app-modules.js";
import { tr } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { Switch } from "../ui/switch.jsx";
import { availableFilters, filterPlugins, pluginTypes, sortPlugins, trustOf, updateEntry, withUpdates } from "./catalog-model.js";
import { ConfirmInstall, InstallFromSource } from "./install.jsx";
import { PluginDetail } from "./plugin-detail.jsx";
import { PluginIcon, TrustBadge, TypeChips, typeLabel } from "./plugin-parts.jsx";
import { refreshPluginContributions } from "./views.jsx";
import "./catalog.css";

// Admin plugin catalog: installed plugins and the signed Noyau registry as card grids, a detail drawer per plugin.
const TOAST_MS = 4_000;

function Toast({ toast, onDone }) {
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(onDone, TOAST_MS); return () => clearTimeout(timer); }, [toast, onDone]);
  // The live region stays mounted so screen readers announce the toast; role="status" only exists while one is shown.
  return <div className="nyplug-toast-slot" aria-live="polite">
    {toast && <div className="nyplug-toast" role="status" key={toast.at}><PluginIcon svg={toast.icon} name={toast.name} /><span><strong>{toast.title}</strong><small>{toast.body}</small></span></div>}
  </div>;
}

function InstalledCard({ plugin, onOpen, onToggle, onUpdate, busy }) {
  const off = !plugin.installed || !plugin.enabled;
  return <article className={`nyplug-card${off ? " off" : ""}`} data-plugin={plugin.id}>
    <div className="nyplug-card-top">
      <PluginIcon svg={plugin.icon} name={plugin.name} large />
      {plugin.installed
        ? <span className="nyplug-card-controls">{plugin.update && <button type="button" className="nyadm-primary nyplug-card-action" onClick={() => onUpdate(updateEntry(plugin))} aria-label={tr("plugins.updateName", tr(plugin.name))}>{tr("plugins.update")}</button>}
          <button type="button" role="switch" aria-checked={plugin.enabled} aria-label={tr("common.turn", tr(plugin.name))} disabled={busy || (!plugin.enabled && !plugin.compatible)} className={`ny-switch${plugin.enabled ? " on" : ""}`} onClick={() => onToggle(plugin)}><span aria-hidden="true" /></button></span>
        : <span className="nyplug-chip">{tr("plugins.uninstalled")}</span>}
    </div>
    <button type="button" className="nyplug-card-main" onClick={() => onOpen(plugin)} aria-label={tr("plugins.openDetails", tr(plugin.name))}>
      <strong>{tr(plugin.name)}</strong><code>{plugin.id}</code>
      <span className="nyplug-desc">{tr(plugin.description)}</span>
    </button>
    <div className="nyplug-chips">
      <TrustBadge trust={trustOf(plugin)} />
      {plugin.update ? <span className="nyplug-chip accent">{tr("plugins.updateToShort", plugin.update)}</span> : <span className="nyplug-chip">{plugin.version}</span>}
      {!plugin.compatible && <span className="nyplug-chip warn">{tr("plugins.incompatible")}</span>}
      <TypeChips types={plugin.types} />
    </div>
  </article>;
}

function CatalogCard({ entry, onOpen, onInstall }) {
  const installed = Boolean(entry.installed);
  return <article className="nyplug-card" data-plugin={entry.id}>
    <div className="nyplug-card-top">
      <PluginIcon svg={entry.icon} name={entry.name} large />
      {!installed ? <button type="button" className="nyadm-primary nyplug-card-action" disabled={!entry.compatible} onClick={() => onInstall(entry)} aria-label={tr("plugins.installName", entry.name)}><AppIcon name="download" size={14} />{tr("common.install")}</button>
        : entry.update ? <button type="button" className="nyadm-primary nyplug-card-action" onClick={() => onInstall(entry)} aria-label={tr("plugins.updateName", entry.name)}>{tr("plugins.update")}</button>
        : <span className="nyplug-chip accent"><AppIcon name="check" size={12} />{tr("plugins.installedBadge")}</span>}
    </div>
    <button type="button" className="nyplug-card-main" onClick={() => onOpen(entry)} aria-label={tr("plugins.openDetails", entry.name)}>
      <strong>{entry.name}</strong><code>{entry.id}</code>
      <span className="nyplug-desc">{entry.description}</span>
    </button>
    <div className="nyplug-chips">
      <TrustBadge trust="signed" />
      <span className="nyplug-chip">{entry.version}</span>
      {!entry.compatible && <span className="nyplug-chip warn">{tr("plugins.needsVersion", entry.noyau)}</span>}
      {entry.types.length ? <TypeChips types={entry.types} /> : entry.categories.map((category) => <span key={category} className="nyplug-chip category">{category}</span>)}
    </div>
  </article>;
}

// A yes or no kept by the server. Hidden where only a signed-in person may read it (machine key).
function PluginSetting({ api, path, field, label, hint }) {
  const [state, setState] = useState({ isOn: false, isLoading: true, isHidden: false, error: "" });
  useEffect(() => {
    let isCurrent = true;
    api(path).then((reply) => { if (isCurrent) setState({ isOn: reply[field] === true, isLoading: false, isHidden: false, error: "" }); }, () => { if (isCurrent) setState((now) => ({ ...now, isHidden: true })); });
    return () => { isCurrent = false; };
  }, [api, path, field]);
  const change = async (isOn) => {
    setState((now) => ({ ...now, isOn, isLoading: true, error: "" }));
    try {
      const reply = await api(path, { method: "PUT", body: JSON.stringify({ [field]: isOn }) });
      setState((now) => ({ ...now, isOn: reply[field], isLoading: false }));
    } catch (failure) { setState((now) => ({ ...now, isOn: !isOn, isLoading: false, error: failure.message })); }
  };
  if (state.isHidden) return null;
  return <>
    <SettingsRow className="nyplug-agent-access" label={label} hint={hint}>
      <Switch checked={state.isOn} disabled={state.isLoading} onChange={change} label={label} />
    </SettingsRow>
    {state.error && <p className="nyadm-error" role="alert">{state.error}</p>}
  </>;
}

function Empty({ title, body, action }) {
  return <div className="nyplug-empty"><AppIcon name="grid" size={22} /><strong>{title}</strong><small>{body}</small>{action}</div>;
}

export default function PluginManager({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [registry, setRegistry] = useState(null);
  const [tab, setTab] = useState("installed");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("name");
  const [openId, setOpenId] = useState(null);
  const [installing, setInstalling] = useState(null);
  const [fromSource, setFromSource] = useState(false);
  const [toast, setToast] = useState(null);
  const [toggling, setToggling] = useState(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const load = useCallback(async () => {
    try { const next = await api("/api/plugins"); if (mounted.current) { setData(next); setError(""); } } catch (failure) { if (mounted.current) setError(failure.message); }
  }, [api]);
  const loadRegistry = useCallback(async () => {
    try { const reply = await api("/api/plugins/registry"); if (mounted.current) setRegistry({ plugins: reply.plugins || [] }); void refreshPluginUpdates(api); }
    catch (failure) { if (mounted.current) setRegistry({ plugins: [], error: failure.message }); }
  }, [api]);
  useEffect(() => { void load(); void loadRegistry(); }, [load, loadRegistry]);

  // Refresh sidebar navigation and legacy module flags immediately after any plugin state change: no reload.
  const changed = useCallback(async () => {
    await Promise.all([load(), registry ? loadRegistry() : null]);
    try { setModules((await api("/api/config")).modules); } catch {}
    refreshPluginContributions();
  }, [api, load, loadRegistry, registry]);

  const clearToast = useCallback(() => setToast(null), []);
  const say = useCallback((plugin, title, body) => setToast({ at: Date.now(), icon: plugin.icon, name: plugin.name, title, body }), []);
  const toggle = useCallback(async (plugin) => {
    const enabled = !plugin.enabled;
    setToggling(plugin.id);
    try {
      await api(`/api/plugins/${encodeURIComponent(plugin.id)}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
      await changed();
      say(plugin, tr(enabled ? "plugins.enabledToast" : "plugins.disabledToast", tr(plugin.name)), enabled ? tr("plugins.liveNoRestart") : tr("plugins.hiddenEverywhereDataStaysDisk"));
    } catch (failure) { setError(failure.message); } finally { setToggling(null); }
  }, [api, changed, say]);
  const installed = useCallback(async (plugin, update) => {
    setInstalling(null); setFromSource(false);
    await changed();
    say(plugin, tr(update ? "plugins.updatedToast" : "plugins.installedToast", tr(plugin.name)), tr("plugins.liveNoRestart"));
  }, [changed, say]);

  const installedPlugins = useMemo(() => withUpdates((data?.plugins || []).map((plugin) => ({ ...plugin, types: pluginTypes(plugin.contributes) })), registry?.plugins), [data, registry]);
  const catalog = useMemo(() => (registry?.plugins || []).map((entry) => ({ ...entry, catalog: true, types: pluginTypes(entry.contributes) })), [registry]);
  const list = tab === "installed" ? installedPlugins : catalog;
  // Catalog entries published before the registry carried contributions only have categories to filter on.
  const byType = tab === "installed" || list.some((plugin) => plugin.types.length);
  const filters = availableFilters(list, byType ? "types" : "categories");
  const shown = sortPlugins(filterPlugins(list, { query, type }), sort);
  const active = installedPlugins.filter((plugin) => plugin.installed && plugin.enabled).length;
  const updates = installedPlugins.filter((plugin) => plugin.update).length;
  const open = openId && (openId.catalog ? catalog : installedPlugins).find((plugin) => plugin.id === openId.id);
  const sorts = tab === "installed"
    ? [{ value: "name", label: tr("plugins.sortName") }, { value: "enabled", label: tr("plugins.sortEnabled") }, { value: "recent", label: tr("plugins.sortRecent") }]
    : [{ value: "name", label: tr("plugins.sortName") }, { value: "recent", label: tr("plugins.sortReleased") }];
  const switchTab = (next) => { setTab(next); setType("all"); setSort("name"); };
  const loading = tab === "installed" ? !data && !error : !registry;

  return <section className="panel nyadm-card nyplug-manager" id="plugins" data-testid="plugin-manager">
    <header className="nyadm-head">
      <div><strong>{tr("common.plugins")}</strong>{data ? <p>{tr("plugins.activeSummary", active, installedPlugins.filter((plugin) => plugin.installed).length)}{updates ? ` · ${tr("plugins.updatesSummary", updates)}` : ""}</p> : <Skeleton kind="line" />}</div>
      <button type="button" className="nyadm-ghost" onClick={() => setFromSource(true)}>{tr("plugins.installFromSource")}</button>
    </header>
    <PluginSetting api={api} path="/api/plugins/updates" field="automatic" label={tr("plugins.autoUpdate")} hint={tr("plugins.autoUpdateHint")} />
    <PluginSetting api={api} path="/api/plugins/agent-access" field="enabled" label={tr("plugins.agentAccess")} hint={tr("plugins.agentAccessHint")} />
    <div className="nyplug-toolbar">
      <div className="nyplug-tabs" role="tablist" aria-label={tr("common.plugins")}>
        {[["installed", tr("plugins.installedTab"), installedPlugins.filter((plugin) => plugin.installed).length], ["catalog", tr("plugins.catalogTab"), registry ? catalog.length : null]].map(([id, label, count]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "is-active" : ""} onClick={() => switchTab(id)}>{label}{count !== null && <span className="nyplug-count">{count}</span>}</button>
        ))}
      </div>
      <label className="nyplug-search"><AppIcon name="search" size={15} /><input type="search" className="nyplug-search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("plugins.searchPlugins")} aria-label={tr("plugins.searchPlugins")} /></label>
      <MenuSelect className="setting-select nyplug-sort" value={sort} onChange={setSort} label={tr("plugins.sortBy")} options={sorts} />
    </div>
    {filters.length > 1 && <div className="nyplug-filters" role="group" aria-label={tr("plugins.filterByType")}>
      {["all", ...filters].map((id) => <button key={id} type="button" aria-pressed={type === id} className={`nyadm-filter-pill${type === id ? " is-active" : ""}`} onClick={() => setType(id)}>{id === "all" ? tr("common.all") : byType ? typeLabel(id) : id.charAt(0).toUpperCase() + id.slice(1)}</button>)}
    </div>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {tab === "installed" && (data?.problems || []).map((problem) => <p key={problem.dir} className="nyadm-error" role="alert">{tr("plugins.pluginSkipped", problem.dir, problem.error)}</p>)}
    {tab === "catalog" && registry?.error && <div className="nyplug-empty" role="alert"><strong>{tr("plugins.catalogUnavailable")}</strong><small>{registry.error}</small><button type="button" className="nyadm-ghost" onClick={() => { setRegistry(null); void loadRegistry(); }}>{tr("common.retry")}</button></div>}
    {loading ? <div className="nyplug-grid" aria-busy="true">{[0, 1, 2].map((index) => <div key={index} className="nyplug-card nyplug-card-skeleton"><Skeleton kind="cards" count={1} /></div>)}</div>
      : shown.length ? <div className="nyplug-grid">{shown.map((plugin) => tab === "installed"
        ? <InstalledCard key={plugin.id} plugin={plugin} busy={toggling === plugin.id} onToggle={toggle} onUpdate={setInstalling} onOpen={() => setOpenId({ id: plugin.id })} />
        : <CatalogCard key={plugin.id} entry={plugin} onInstall={setInstalling} onOpen={() => setOpenId({ id: plugin.id, catalog: true })} />)}</div>
      : !(tab === "catalog" && registry?.error) && (list.length
        ? <Empty title={tr("plugins.noMatch")} body={tr("plugins.noMatchHint")} action={<button type="button" className="nyadm-ghost" onClick={() => { setQuery(""); setType("all"); }}>{tr("plugins.clearFilters")}</button>} />
        : tab === "installed"
          ? <Empty title={tr("plugins.noneInstalled")} body={tr("plugins.noneInstalledHint")} action={<button type="button" className="nyadm-primary" onClick={() => switchTab("catalog")}>{tr("plugins.browseCatalog")}</button>} />
          : <Empty title={tr("plugins.catalogueEmptyNow")} body={tr("plugins.catalogEmptyHint")} />)}
    {open && <PluginDetail plugin={open} api={api} onClose={() => setOpenId(null)} onChanged={changed} onToggle={toggle} onInstall={(plugin) => { setOpenId(null); setInstalling(plugin); }} />}
    {installing && <ConfirmInstall api={api} entry={installing} onClose={() => setInstalling(null)} onInstalled={installed} />}
    {fromSource && <InstallFromSource api={api} onClose={() => setFromSource(false)} onInstalled={installed} />}
    <Toast toast={toast} onDone={clearToast} />
  </section>;
}
