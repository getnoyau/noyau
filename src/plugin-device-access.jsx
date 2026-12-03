// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { LOCALE, tr, trCount } from "./i18n.js";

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
    try { await navigator.clipboard.writeText(created.token); setCopied(true); } catch { setError(tr("Copie impossible : sélectionnez le jeton à la main.")); }
  };
  return <section className="nyplugdev" data-plugin-devices={plugin.id}>
    <header className="nyplugdev-head">
      <span><strong>{tr(plugin.name)}</strong>{devices === null ? <AdminSkeleton kind="line" /> : <small>{devices.length ? trCount(devices.length, "{0} accès actif, valable 90 jours.", "{0} accès actifs, chacun valable 90 jours.") : tr("Aucun appareil associé.")}</small>}</span>
      {!adding && <button type="button" className="ghost" disabled={busy} onClick={() => { setAdding(true); setCreated(null); }}>{tr("Associer un appareil")}</button>}
    </header>
    {adding && <form className="nyplugdev-form" onSubmit={add}>
      <label htmlFor={`nyplugdev-${plugin.id}`}>{tr("Nom de l'appareil")}</label>
      <input id={`nyplugdev-${plugin.id}`} value={label} maxLength={80} placeholder={tr("Téléphone de la cuisine")} onChange={(event) => setLabel(event.target.value)} autoComplete="off" />
      <span className="nyplugdev-actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => { setAdding(false); setLabel(""); }}>{tr("Annuler")}</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? tr("Création…") : tr("Créer l'accès")}</button>
      </span>
    </form>}
    {created && <div className="nyplugdev-token" role="status">
      <strong>{tr("Jeton à saisir sur l'appareil")}</strong>
      <small>{tr("Il ne sera plus affiché. Il n'ouvre que les routes que ce plugin réserve aux appareils, pour ton compte.")}</small>
      <code aria-label={tr("Jeton")}>{created.token}</code>
      <small>{tr("Adresse : {0}", created.endpoint)}</small>
      <span className="nyplugdev-actions">
        <button type="button" className="ghost" onClick={() => setCreated(null)}>{tr("C'est noté")}</button>
        <button type="button" className="primary" onClick={copy}>{copied ? tr("Copié") : tr("Copier le jeton")}</button>
      </span>
    </div>}
    {devices?.length > 0 && <ul className="nymy-list">
      {devices.map((device) => <li key={device.id}>
        <span><strong>{device.label}</strong><small>{tr("Expire le {0}", new Date(device.expiresAt).toLocaleDateString(LOCALE))}</small></span>
        <button type="button" className={`ghost${armed === device.id ? " danger" : ""}`} disabled={busy} onBlur={() => setArmed("")} onClick={() => revoke(device.id)}>{armed === device.id ? tr("Révoquer ?") : tr("Révoquer")}</button>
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
    <article className="nymy-head"><span className="setting-symbol" aria-hidden="true">⇄</span><div><strong>{tr("Accès des plugins")}</strong><small>{tr("Jetons révocables pour qu'un appareil synchronise un plugin sans session, par exemple hors du réseau de la maison.")}</small></div></article>
    <article className="nymy-row">{plugins.map((plugin) => <PluginDevices key={plugin.id} plugin={plugin} api={api} />)}</article>
  </>;
}
