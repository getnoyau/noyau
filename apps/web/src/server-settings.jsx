// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { Switch } from "./admin-center.jsx";
import "./server-settings.css";
import { tr } from "./i18n.js";

// Réglages > Serveur (administrateur) : ports, adresse d'écoute, mode reverse proxy. Écrit <data>/server.json.
const FIELDS = ["port", "httpsPort", "host", "behindProxy", "publicUrl", "trustProxy"];
const formOf = (next) => Object.fromEntries(FIELDS.map((key) => [key, next[key] === undefined ? "" : next[key]]));

export default function ServerSettings({ api }) {
  const [state, setState] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [suggestion, setSuggestion] = useState(null);
  const [saved, setSaved] = useState(false);

  const load = async () => {
    try { const data = await api("/api/server-config"); setState(data); setForm(formOf(data.next)); }
    catch (err) { setError(err.message || tr("server.serverSettingsUnavailable")); }
  };
  // Formulaire déjà touché : la version rafraîchie en arrière-plan ne l'écrase pas.
  useCachedSync("/api/server-config", (data, { initial }) => {
    if (!initial && form && state && JSON.stringify(form) !== JSON.stringify(formOf(state.next))) return;
    setState(data);
    setForm(formOf(data.next));
  });
  useEffect(() => { load(); }, []);

  if (!form) return <div className="nysrv">{error ? <p className="nysrv-note">{error}</p> : <AdminSkeleton kind="rows" count={4} />}</div>;
  const locked = new Set(state.lockedByEnv || []);
  const set = (key, value) => { setForm((current) => ({ ...current, [key]: value })); setSaved(false); setSuggestion(null); };

  const save = async (event) => {
    event.preventDefault();
    setBusy(true); setError(""); setSuggestion(null);
    const body = Object.fromEntries(FIELDS.filter((key) => !locked.has(key)).map((key) => [key, form[key]]));
    try {
      const data = await api("/api/server-config", { method: "PUT", body: JSON.stringify(body) });
      setState(data); setForm(formOf(data.next)); setSaved(true);
    } catch (err) {
      setError(err.message || tr("common.couldNotSave"));
      if (err.body?.suggestion) setSuggestion({ field: err.body.field, port: err.body.suggestion });
    } finally { setBusy(false); }
  };

  // Réglage fixé par l'environnement : pastille à côté du libellé, l'aide reste lisible sous le libellé.
  const envNote = (key) => locked.has(key) && <span className="nysrv-env" title={tr("common.setEnvironmentVariableChangeChange")}>{tr("server.environmentVariable")}</span>;
  const head = (key, label, hint, id) => <span className="nysrv-label"><span className="nysrv-title">{id ? <label htmlFor={id}>{label}</label> : <strong>{label}</strong>}{envNote(key)}</span><small>{hint}</small></span>;
  const field = (key, label, hint, input) => <div className="nysrv-field" key={key}>{head(key, label, hint, `nysrv-${key}`)}{input}</div>;
  const text = (key, props = {}) => <input id={`nysrv-${key}`} value={form[key]} disabled={locked.has(key) || busy} onChange={(event) => set(key, event.target.value)} spellCheck={false} {...props} />;

  return (
    <form className="nysrv" onSubmit={save}>
      <header className="nyadm-head"><div><strong>{tr("common.server")}</strong><p>{tr("server.portsListeningAddressRestartRequired")}</p></div></header>
      {field("port", tr("server.port"), tr("server.httpHttpsSamePortDefault"), text("port", { inputMode: "numeric" }))}
      {!form.behindProxy && field("httpsPort", tr("server.dedicatedHttpsPort"), tr("server.phonesVpnsDefault4243"), text("httpsPort", { inputMode: "numeric" }))}
      {field("host", tr("server.listenAddress"), tr("server.0000Local"), text("host"))}
      <div className="nysrv-field nysrv-check">
        {head("behindProxy", tr("server.behindReverseProxy"), tr("server.caddyNginxTraefikProvidesHttps"))}
        <Switch checked={Boolean(form.behindProxy)} label={tr("server.behindReverseProxy")} disabled={locked.has("behindProxy") || busy} onChange={(value) => set("behindProxy", value)} />
      </div>
      {form.behindProxy && field("publicUrl", tr("common.publicUrl"), tr("server.addressDevicesOpenEG"), text("publicUrl", { type: "url", placeholder: "https://noyau.example.com" }))}
      {form.behindProxy && field("trustProxy", tr("server.trustedProxies"), tr("server.addressesAllowedSendXForwarded"), text("trustProxy"))}
      <footer className="nysrv-actions">
      <div className="nysrv-status">
      {error && <p className="nysrv-error" role="alert">{error}{suggestion && <> <button type="button" className="nysrv-link" onClick={() => set(suggestion.field, String(suggestion.port))}>{tr("server.usePort", suggestion.port)}</button></>}</p>}
      {state.restartRequired && <p className="nysrv-note" role="status">{tr("server.savedRestartNoyauApply", state.restartCommand)}</p>}
      {saved && !state.restartRequired && <p className="nysrv-note" role="status">{tr("common.saved2")}</p>}
      </div>
      <button type="submit" className="nyadm-primary" disabled={busy}>{busy ? tr("common.saving") : tr("common.save")}</button>
      </footer>
    </form>
  );
}
