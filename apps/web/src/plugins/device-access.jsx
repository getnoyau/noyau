// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AdminSkeleton } from "../admin/admin-skeleton.jsx";
import { LOCALE, tr, trCount } from "../i18n.js";

// Device access of plugins (permission devices): each account pairs and revokes its own devices. The token is shown
// once here, never kept by the page nor given to the plugin.
function PluginDevices({ plugin, api }) {
  const url = `/api/plugins/${encodeURIComponent(plugin.id)}/devices`;
  const [devices, setDevices] = useState(null);
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState(null);
  const [armed, setArmed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    try { setDevices((await api(url))?.devices || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api, url]);
  useEffect(() => { void load(); }, [load]);
  const run = async (work) => {
    setBusy(true); setError("");
    try { await work(); await load(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const add = (event) => {
    event.preventDefault();
    void run(async () => {
      const reply = await api(url, { method: "POST", body: JSON.stringify({ label: label.trim() }) });
      setCreated({ ...reply, endpoint: `${window.location.origin}/api/plugins/${encodeURIComponent(plugin.id)}/device` });
      setLabel(""); setAdding(false); setCopied(false);
    });
  };
  const revoke = (id) => {
    if (armed !== id) { setArmed(id); return; }
    setArmed("");
    void run(() => api(`${url}/${encodeURIComponent(id)}`, { method: "DELETE" }));
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(created.token); setCopied(true); } catch { setError(tr("plugins.couldntCopySelectTokenHand")); }
  };
  return <section className="nyplugdev" data-plugin-devices={plugin.id}>
    <header className="nyplugdev-head">
      <span><strong>{tr(plugin.name)}</strong>{devices === null ? <AdminSkeleton kind="line" /> : <small>{devices.length ? trCount(devices.length, "plugins.activeAccessValid90Days", "plugins.activeAccessesEachValid90") : tr("plugins.noPairedDevice")}</small>}</span>
      {!adding && <button type="button" className="ghost" disabled={busy} onClick={() => { setAdding(true); setCreated(null); }}>{tr("plugins.pairDevice")}</button>}
    </header>
    {adding && <form className="nyplugdev-form" onSubmit={add}>
      <label htmlFor={`nyplugdev-${plugin.id}`}>{tr("plugins.deviceName")}</label>
      <input id={`nyplugdev-${plugin.id}`} value={label} maxLength={80} placeholder={tr("plugins.kitchenPhone")} onChange={(event) => setLabel(event.target.value)} autoComplete="off" />
      <span className="nyplugdev-actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => { setAdding(false); setLabel(""); }}>{tr("common.cancel")}</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? tr("common.creating") : tr("plugins.createAccess")}</button>
      </span>
    </form>}
    {created && <div className="nyplugdev-token" role="status">
      <strong>{tr("plugins.tokenEnterDevice")}</strong>
      <small>{tr("plugins.wontShownAgainOnlyOpens")}</small>
      <code aria-label={tr("plugins.token")}>{created.token}</code>
      <small>{tr("plugins.address", created.endpoint)}</small>
      <span className="nyplugdev-actions">
        <button type="button" className="ghost" onClick={() => setCreated(null)}>{tr("common.gotNoted")}</button>
        <button type="button" className="primary" onClick={copy}>{copied ? tr("common.copied") : tr("plugins.copyToken")}</button>
      </span>
    </div>}
    {devices?.length > 0 && <ul className="nymy-list">
      {devices.map((device) => <li key={device.id}>
        <span><strong>{device.label}</strong><small>{tr("common.expires", new Date(device.expiresAt).toLocaleDateString(LOCALE))}</small></span>
        <button type="button" className={`ghost${armed === device.id ? " danger" : ""}`} disabled={busy} onBlur={() => setArmed("")} onClick={() => revoke(device.id)}>{armed === device.id ? tr("plugins.revoke") : tr("common.revoke")}</button>
      </li>)}
    </ul>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}

export function PluginDeviceAccess({ api }) {
  const [plugins, setPlugins] = useState([]);
  useEffect(() => {
    let live = true;
    api("/api/plugins/contributions").then((data) => { if (live) setPlugins((data?.plugins || []).filter((plugin) => plugin.devices)); }).catch(() => {});
    return () => { live = false; };
  }, [api]);
  if (!plugins.length) return null;
  return <>
    <article className="nymy-head"><span className="setting-symbol" aria-hidden="true">⇄</span><div><strong>{tr("plugins.pluginAccess")}</strong><small>{tr("plugins.revocableTokensLetDeviceSync")}</small></div></article>
    <article className="nymy-row">{plugins.map((plugin) => <PluginDevices key={plugin.id} plugin={plugin} api={api} />)}</article>
  </>;
}
