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
    catch (err) { setError(err.message || tr("Réglages du serveur indisponibles.")); }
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
      setError(err.message || tr("Enregistrement impossible."));
      if (err.body?.suggestion) setSuggestion({ field: err.body.field, port: err.body.suggestion });
    } finally { setBusy(false); }
  };

  // Réglage fixé par l'environnement : pastille à côté du libellé, l'aide reste lisible sous le libellé.
  const envNote = (key) => locked.has(key) && <span className="nysrv-env" title={tr("Fixé par une variable d'environnement : modifie-la pour changer ce réglage.")}>{tr("Variable d'environnement")}</span>;
  const head = (key, label, hint, id) => <span className="nysrv-label"><span className="nysrv-title">{id ? <label htmlFor={id}>{label}</label> : <strong>{label}</strong>}{envNote(key)}</span><small>{hint}</small></span>;
  const field = (key, label, hint, input) => <div className="nysrv-field" key={key}>{head(key, label, hint, `nysrv-${key}`)}{input}</div>;
  const text = (key, props = {}) => <input id={`nysrv-${key}`} value={form[key]} disabled={locked.has(key) || busy} onChange={(event) => set(key, event.target.value)} spellCheck={false} {...props} />;

  return (
    <form className="nysrv" onSubmit={save}>
      <header className="nyadm-head"><div><strong>{tr("Serveur")}</strong><p>{tr("Ports et adresse d'écoute de Noyau. Un changement demande un redémarrage.")}</p></div></header>
      {field("port", tr("Port"), tr("HTTP et HTTPS sur le même port. Défaut : 4242."), text("port", { inputMode: "numeric" }))}
      {!form.behindProxy && field("httpsPort", tr("Port HTTPS dédié"), tr("Pour le téléphone et les VPN. Défaut : 4243."), text("httpsPort", { inputMode: "numeric" }))}
      {field("host", tr("Adresse d'écoute"), tr("0.0.0.0 : réseau local. 127.0.0.1 : cette machine seule (ou derrière un proxy)."), text("host"))}
      <div className="nysrv-field nysrv-check">
        {head("behindProxy", tr("Derrière un reverse proxy"), tr("Caddy, Nginx ou Traefik fournit le HTTPS. Noyau sert du HTTP seul et lit les en-têtes X-Forwarded-*."))}
        <Switch checked={Boolean(form.behindProxy)} label={tr("Derrière un reverse proxy")} disabled={locked.has("behindProxy") || busy} onChange={(value) => set("behindProxy", value)} />
      </div>
      {form.behindProxy && field("publicUrl", tr("URL publique"), tr("Adresse que les appareils ouvrent, ex. https://noyau.example.com."), text("publicUrl", { type: "url", placeholder: "https://noyau.example.com" }))}
      {form.behindProxy && field("trustProxy", tr("Proxys de confiance"), tr("Adresses dont Noyau croit les en-têtes X-Forwarded-*. Défaut : loopback."), text("trustProxy"))}
      <footer className="nysrv-actions">
      <div className="nysrv-status">
      {error && <p className="nysrv-error" role="alert">{error}{suggestion && <> <button type="button" className="nysrv-link" onClick={() => set(suggestion.field, String(suggestion.port))}>{tr("Utiliser le port {0}", suggestion.port)}</button></>}</p>}
      {state.restartRequired && <p className="nysrv-note" role="status">{tr("Enregistré. Redémarre Noyau pour appliquer : {0}", state.restartCommand)}</p>}
      {saved && !state.restartRequired && <p className="nysrv-note" role="status">{tr("Enregistré.")}</p>}
      </div>
      <button type="submit" className="nyadm-primary" disabled={busy}>{busy ? tr("Enregistrement…") : tr("Enregistrer")}</button>
      </footer>
    </form>
  );
}
