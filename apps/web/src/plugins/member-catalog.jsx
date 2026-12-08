// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { availableFilters, filterPlugins, pluginTypes, sortPlugins, trustOf } from "./catalog-model.js";
import { PluginIcon, TrustBadge, TypeChips, typeLabel } from "./plugin-parts.jsx";
import "./catalog.css";

// Member side of the catalog: the plugins installed on this instance, in the same cards as Administration > Plugins.
// A member cannot install anything; they open what is available or ask an administrator for the rest.
const SEARCH_FROM = 5;

function MemberCard({ plugin, busy, onAsk }) {
  return <article className={`nyplug-card${plugin.available ? "" : " off"}`} data-plugin={plugin.id}>
    <div className="nyplug-card-top">
      <PluginIcon svg={plugin.icon} name={plugin.name} large />
      {plugin.available ? <span className="nyplug-chip accent"><AppIcon name="check" size={12} />{tr("common.available")}</span>
        : plugin.requested ? <span className="nyplug-chip">{tr("plugins.requested")}</span>
        : <button type="button" className="nyadm-ghost nyplug-card-action" disabled={busy} onClick={() => onAsk(plugin)} aria-label={tr("plugins.request", plugin.name)}>{tr("common.ask")}</button>}
    </div>
    <div className="nyplug-card-main is-static"><strong>{plugin.name}</strong><span className="nyplug-desc">{plugin.description}</span></div>
    <div className="nyplug-chips">
      <TrustBadge trust={plugin.trust} />
      {plugin.version && <span className="nyplug-chip">{plugin.version}</span>}
      <TypeChips types={plugin.types} />
    </div>
  </article>;
}

export function PluginCatalog({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const load = useCallback(async () => {
    try { setData(await api("/api/plugins/catalog")); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  const ask = async (plugin) => {
    setBusy(plugin.id); setError("");
    try { await api(`/api/plugins/${encodeURIComponent(plugin.id)}/request`, { method: "POST", body: JSON.stringify({}) }); await load(); }
    catch (failure) { setError(failure.message); } finally { setBusy(""); }
  };
  const plugins = useMemo(() => (data?.plugins || []).map((plugin) => ({ ...plugin, types: pluginTypes(plugin.contributes), trust: trustOf(plugin) })), [data]);
  const filters = availableFilters(plugins);
  // Available plugins first, then the ones already asked for, then the rest.
  const rank = (plugin) => (plugin.available ? 0 : plugin.requested ? 1 : 2);
  const shown = sortPlugins(filterPlugins(plugins, { query, type }), "name").sort((a, b) => rank(a) - rank(b));
  const available = plugins.filter((plugin) => plugin.available).length;

  return <section className="panel nyadm-card nyplug-manager nyplug-member" data-testid="plugin-catalog">
    <header className="nyadm-head">
      <div><strong>{tr("common.plugins")}</strong>{data ? <p>{tr("plugins.memberSummary", available, plugins.length - available)}</p> : <p>{tr("plugins.installedAdministratorEachPluginOnly")}</p>}</div>
    </header>
    {plugins.length >= SEARCH_FROM && <div className="nyplug-toolbar">
      <label className="nyplug-search"><AppIcon name="search" size={15} /><input type="search" className="nyplug-search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("plugins.searchPlugins")} aria-label={tr("plugins.searchPlugins")} /></label>
    </div>}
    {filters.length > 1 && <div className="nyplug-filters" role="group" aria-label={tr("plugins.filterByType")}>
      {["all", ...filters].map((id) => <button key={id} type="button" aria-pressed={type === id} className={`nyadm-filter-pill${type === id ? " is-active" : ""}`} onClick={() => setType(id)}>{id === "all" ? tr("common.all") : typeLabel(id)}</button>)}
    </div>}
    {error && <div className="nyplug-empty" role="alert"><strong>{tr("plugins.catalogUnavailable")}</strong><small>{error}</small>{!data && <button type="button" className="nyadm-ghost" onClick={() => void load()}>{tr("common.retry")}</button>}</div>}
    {!data && !error ? <div className="nyplug-grid" aria-busy="true">{[0, 1].map((index) => <div key={index} className="nyplug-card nyplug-card-skeleton"><Skeleton kind="cards" count={1} /></div>)}</div>
      : shown.length ? <div className="nyplug-grid">{shown.map((plugin) => <MemberCard key={plugin.id} plugin={plugin} busy={busy === plugin.id} onAsk={ask} />)}</div>
      : data && (plugins.length
        ? <div className="nyplug-empty"><AppIcon name="grid" size={22} /><strong>{tr("plugins.noMatch")}</strong><button type="button" className="nyadm-ghost" onClick={() => { setQuery(""); setType("all"); }}>{tr("plugins.clearFilters")}</button></div>
        : <div className="nyplug-empty"><AppIcon name="grid" size={22} /><strong>{tr("plugins.noPluginsInstalledInstance")}</strong><small>{tr("plugins.memberEmptyHint")}</small></div>)}
  </section>;
}
