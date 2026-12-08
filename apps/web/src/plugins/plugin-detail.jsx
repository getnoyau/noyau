// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { relativeDate } from "../relative-date.js";
import { tr } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Modal } from "../ui/modal.jsx";
import { trustOf } from "./catalog-model.js";
import { Features, Permissions, PluginIcon, Requests, Runtime, Settings, TrustBadge, TypeChips, UnverifiedNotice, VerifiedNotice } from "./plugin-parts.jsx";

// Detail of one plugin: a drawer on the right on desktop, a bottom sheet on the phone.
const availabilityOptions = () => [{ value: "admins", label: tr("plugins.administrators") }, { value: "members", label: tr("plugins.allMembers") }];
const sourceLabel = (plugin) => {
  const source = plugin.source;
  if (plugin.repository && !source) return plugin.repository;
  if (!source || source.kind === "bundled") return tr("plugins.built");
  return source.kind === "registry" ? tr("plugins.noyauCatalogue") : source.kind === "git" ? source.url : source.kind === "folder" ? source.path : source.name;
};

function Row({ title, hint, children }) {
  return <div className="nyplug-row"><span><strong>{title}</strong>{hint && <small>{hint}</small>}</span>{children}</div>;
}

export function PluginDetail({ plugin, api, onClose, onChanged, onToggle, onInstall }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [purge, setPurge] = useState(false);
  const url = `/api/plugins/${encodeURIComponent(plugin.id)}`;
  const run = async (work) => {
    setBusy(true); setError("");
    try { await work(); await onChanged(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const patch = (changes) => run(() => api(url, { method: "PATCH", body: JSON.stringify(changes) }));
  const remove = () => { if (!confirmRemove) { setConfirmRemove(true); return; } run(() => api(`${url}${purge ? "?purge=1" : ""}`, { method: "DELETE" })); };
  const listed = plugin.catalog === true;
  const installed = listed ? Boolean(plugin.installed) : plugin.installed;
  const community = !listed && plugin.kind !== "bundled";
  const trust = trustOf(plugin);
  const details = [
    [tr("plugins.author"), plugin.author?.name || plugin.maintainers?.join(", ")],
    [tr("plugins.license"), plugin.license],
    [tr("plugins.source"), sourceLabel(plugin)],
    [tr("plugins.needsNoyau"), plugin.noyau],
    [tr("plugins.installedOn"), plugin.installedAt && relativeDate(plugin.installedAt)],
  ].filter(([, value]) => value);
  const action = listed
    ? !installed ? { label: tr("common.install"), variant: "primary", disabled: !plugin.compatible, onClick: () => onInstall(plugin) }
      : plugin.update ? { label: tr("plugins.updateTo", plugin.version), variant: "primary", onClick: () => onInstall(plugin) } : null
    : plugin.update ? { label: tr("plugins.updateTo", plugin.update), variant: "primary", onClick: () => onInstall({ ...plugin, installed: plugin.version, version: plugin.update }) } : null;
  return <Modal variant="drawer" size="md" onClose={onClose} className="nyplug-detail" label={tr(plugin.name)}
    icon={<PluginIcon svg={plugin.icon} name={plugin.name} />} title={tr(plugin.name)} description={<code>{plugin.id}</code>}
    actions={action ? [{ label: tr("common.close"), dismiss: true }, action] : undefined}>
    <div className="nyplug-detail-body" data-plugin-detail={plugin.id}>
      <p className="nyplug-lead">{tr(plugin.description)}</p>
      <div className="nyplug-chips"><TrustBadge trust={trust} /><span className="nyplug-chip">{plugin.version}</span>
        {plugin.update && <span className="nyplug-chip accent">{tr("plugins.updateAvailable")}</span>}<TypeChips types={plugin.types || []} />
        {(plugin.categories || []).map((category) => <span key={category} className="nyplug-chip category">{category}</span>)}</div>
      {trust === "signed" ? <VerifiedNotice /> : trust === "unverified" ? <UnverifiedNotice /> : null}
      {!listed && installed && <section className="nyplug-section">
        <Row title={tr("common.enabled")} hint={!plugin.compatible ? tr("plugins.requiresNoyau", plugin.noyau) : plugin.enabled ? tr("plugins.shownNavigationRoutesToolsRespond") : tr("plugins.hiddenEverywhereDataStaysDisk")}>
          <button type="button" role="switch" aria-checked={plugin.enabled} aria-label={tr("common.turn", tr(plugin.name))} disabled={busy || (!plugin.enabled && !plugin.compatible)} className={`ny-switch${plugin.enabled ? " on" : ""}`} onClick={() => onToggle(plugin)}><span aria-hidden="true" /></button>
        </Row>
        <Row title={tr("plugins.available")} hint={plugin.availability === "members" ? tr("plugins.eachMemberUsesTheirOwn") : tr("plugins.onlyAdministratorsSee")}>
          <MenuSelect className="setting-select" value={plugin.availability} onChange={(availability) => patch({ availability })} label={tr("plugins.availability", tr(plugin.name))} options={availabilityOptions()} />
        </Row>
        {plugin.ai && <Row title={tr("plugins.noyauAi")} hint={plugin.ai.enabled ? tr("plugins.pluginCanSendTextModel") : tr("plugins.offPluginStaysInstalledAi")}>
          <button type="button" role="switch" aria-checked={plugin.ai.enabled} aria-label={tr("plugins.ai", tr(plugin.name))} disabled={busy} className={`ny-switch${plugin.ai.enabled ? " on" : ""}`} onClick={() => patch({ ai: !plugin.ai.enabled })}><span aria-hidden="true" /></button>
        </Row>}
      </section>}
      {!listed && <section className="nyplug-section"><h3>{tr("plugins.whatItAdds")}</h3><Features features={plugin.features} /></section>}
      <section className="nyplug-section"><h3>{installed && !listed ? tr("plugins.grantedPermissions") : tr("plugins.requestedPermissions")}</h3><Permissions permissions={plugin.permissions || []} /></section>
      {!listed && plugin.requests?.length > 0 && <Requests plugin={plugin} url={url} run={run} api={api} />}
      {community && installed && plugin.settings?.length > 0 && <Settings plugin={plugin} url={url} api={api} onSaved={onChanged} />}
      {community && installed && plugin.runtime && <Runtime runtime={plugin.runtime} />}
      <section className="nyplug-section"><h3>{tr("plugins.details")}</h3>
        <dl className="nyplug-facts">{details.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl></section>
      {plugin.versions?.length > 0 && <section className="nyplug-section"><h3>{tr("plugins.versionHistory")}</h3>
        <ol className="nyplug-versions">{plugin.versions.map((release) => <li key={release.version}><b>{release.version}</b><small>{release.publishedAt ? relativeDate(release.publishedAt) : ""}</small></li>)}</ol></section>}
      {!listed && installed && <section className="nyplug-section nyplug-danger-zone">
        <Row title={tr("plugins.uninstall")} hint={plugin.kind === "bundled" ? tr("plugins.removesPluginInterfaceDataStays") : tr("plugins.removesPluginFiles")}>
          <button type="button" className={`nyadm-danger${confirmRemove ? " confirm" : ""}`} disabled={busy} onClick={remove} onBlur={() => setConfirmRemove(false)}>{confirmRemove ? tr("plugins.confirmUninstall") : tr("plugins.uninstall")}</button>
        </Row>
        {community && <label className="checkbox-option nyplug-accept"><input type="checkbox" checked={purge} onChange={(event) => setPurge(event.target.checked)} />{tr("plugins.alsoDeleteDataKept30")}</label>}
      </section>}
      {!listed && !installed && plugin.kind === "bundled" && <section className="nyplug-section">
        <Row title={tr("plugins.uninstalled")} hint={tr("plugins.reinstallHint")}><button type="button" className="nyadm-primary" disabled={busy || !plugin.compatible} onClick={() => onInstall(plugin)}>{tr("plugins.reinstall")}</button></Row>
      </section>}
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}
