// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trCount } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";

// Shared pieces of the plugin catalog: icon tile, chips, trust badge, permissions, settings, requests, runtime.
const RISK_LABEL = { low: "api.lowLevel", medium: "Moderate", high: "api.highLevel", critical: "Critical" };
export const TYPE_LABEL = { view: "plugins.typeView", widget: "plugins.typeWidget", command: "plugins.typeCommand", tool: "plugins.typeTool", agent: "plugins.typeAgent", background: "plugins.typeBackground", offline: "plugins.typeOffline", theme: "plugins.typeTheme", panel: "plugins.typePanel", schedule: "plugins.typeBackground" };
export const typeLabel = (type) => (TYPE_LABEL[type] ? tr(TYPE_LABEL[type]) : type);

export function PluginIcon({ svg, name = "", large = false }) {
  // CSS mask tints the plugin SVG using currentColor without injecting plugin markup into the DOM.
  const url = svg ? `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")` : null;
  return <span className={`nyplug-icon${large ? " large" : ""}`} aria-hidden="true">
    {url ? <i style={{ WebkitMaskImage: url, maskImage: url }} /> : <b>{String(tr(name) || "?").trim().charAt(0).toUpperCase()}</b>}
  </span>;
}

export function TrustBadge({ trust }) {
  if (trust === "signed") return <span className="nyplug-chip trust" title={tr("plugins.signedHint")}><AppIcon name="check" size={12} />{tr("plugins.signed")}</span>;
  if (trust === "builtin") return <span className="nyplug-chip">{tr("plugins.built")}</span>;
  return <span className="nyplug-chip warn" title={tr("plugins.nobodyHasReviewedPluginRuns")}>{tr("plugins.unverified")}</span>;
}

export function TypeChips({ types }) {
  return types.map((type) => <span key={type} className="nyplug-chip">{typeLabel(type)}</span>);
}

export function Permissions({ permissions }) {
  if (!permissions.length) return <small className="nyplug-muted">{tr("plugins.noSpecialPermissionPluginOnly")}</small>;
  return <ul className="nyplug-perms">{permissions.map((permission) => <li key={permission.id}><span>{tr(permission.label)}{permission.added && <em className="nyplug-new"> · {tr("plugins.new")}</em>}</span><b className={`nyplug-risk ${permission.risk}`}>{tr(RISK_LABEL[permission.risk] || "api.highLevel")}</b></li>)}</ul>;
}

export function Features({ features }) {
  if (!features?.length) return <small className="nyplug-muted">{tr("plugins.addsNothingVisible")}</small>;
  return <ul className="nyplug-features">{features.map((feature, index) => <li key={`${feature.kind}-${index}`}><span className="nyplug-chip">{typeLabel(feature.kind)}</span><span>{feature.label}</span></li>)}</ul>;
}

export function VerifiedNotice() {
  return <p className="nyplug-verified" role="note"><strong>{tr("plugins.noyauCatalogue")}</strong> {tr("plugins.versionWasReviewedBeforeEntering")}</p>;
}

export function UnverifiedNotice() {
  return <p className="nyplug-unverified" role="note"><strong>{tr("plugins.unverified")}</strong> {tr("plugins.nobodyHasReviewedPluginRuns")}</p>;
}

export function Requests({ plugin, url, run, api }) {
  return <section className="nyplug-section"><h3>{tr("plugins.memberRequests")}</h3>
    <ul className="nyplug-requests">{plugin.requests.map((request) => <li key={request.profileId}><span><b>{request.name || request.profileId}</b>{request.message ? ` · ${request.message}` : ""}</span>
      <button type="button" className="nyadm-ghost" onClick={() => run(() => api(`${url}/requests/${encodeURIComponent(request.profileId)}`, { method: "DELETE" }))}>{tr("common.dismiss")}</button></li>)}</ul>
    <small className="nyplug-muted">{tr("plugins.acceptSetAvailableAllMembers")}</small></section>;
}

export function Settings({ plugin, url, api, onSaved }) {
  const [values, setValues] = useState({});
  const [state, setState] = useState("");
  const save = async (event) => {
    event.preventDefault();
    setState("saving");
    try { await api(`${url}/settings`, { method: "PUT", body: JSON.stringify({ values }) }); setValues({}); setState("saved"); await onSaved(); }
    catch (failure) { setState(failure.message); }
  };
  const field = (setting) => {
    const id = `nyplug-${plugin.id}-${setting.key}`;
    const value = setting.key in values ? values[setting.key] : setting.value;
    const set = (next) => setValues((current) => ({ ...current, [setting.key]: next }));
    if (setting.type === "boolean") return <label key={setting.key} className="checkbox-option"><input type="checkbox" checked={Boolean(value)} onChange={(event) => set(event.target.checked)} />{setting.label}</label>;
    if (setting.type === "select") return <label key={setting.key} className="nyplug-field"><span>{setting.label}</span><MenuSelect className="setting-select" value={String(value ?? "")} onChange={set} label={setting.label} options={setting.options.map((option) => ({ value: option, label: option }))} /></label>;
    if (setting.type === "secret") return <label key={setting.key} className="nyplug-field" htmlFor={id}><span>{setting.label}</span><input id={id} type="password" autoComplete="off" placeholder={setting.set ? tr("plugins.savedLeaveEmptyKeep") : ""} value={values[setting.key] || ""} onChange={(event) => set(event.target.value)} /></label>;
    return <label key={setting.key} className="nyplug-field" htmlFor={id}><span>{setting.label}</span><input id={id} type={setting.type === "number" ? "number" : "text"} value={value ?? ""} onChange={(event) => set(event.target.value)} /></label>;
  };
  return <section className="nyplug-section nyplug-settings"><form onSubmit={save}><h3>{tr("common.settings")}</h3>
    {plugin.settings.map(field)}
    <span className="nyadm-row-actions"><small role="status">{state === "saved" ? tr("common.saved2") : state === "saving" ? tr("common.saving") : state}</small>
      <button type="submit" className="nyadm-primary" disabled={!Object.keys(values).length || state === "saving"}>{tr("common.save")}</button></span>
  </form></section>;
}

export function Runtime({ runtime }) {
  const state = runtime.disabledReason === "crashes" ? tr("plugins.turnedOffAfter5Crashes") : runtime.running ? tr("common.running") : tr("plugins.stoppedStartsFirstCall");
  return <section className="nyplug-section"><h3>{tr("plugins.isolatedProcess")}</h3><small className="nyplug-muted">{state}{runtime.crashes ? ` · ${trCount(runtime.crashes, "plugins.recentCrash", "plugins.recentCrashes")}` : ""}</small>
    {runtime.logs?.length > 0 && <details className="nyplug-logs"><summary>{tr("plugins.logLines", runtime.logs.length)}</summary><pre>{runtime.logs.join("\n")}</pre></details>}</section>;
}
