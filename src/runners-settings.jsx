// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./runners.css";
import { tr, LOCALE } from "./i18n.js";
import { writeClipboard } from "./copy-text.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { assistantItems, osLabel, resourceSummary, runnerState, secondsLeft, shareCommand } from "./runner-assistant.js";

const EVENTS = { pair: "Appairage", connect: "Connexion", disconnect: "Déconnexion", open: "Ouverture", close: "Fermeture", denied: "Refus", mcp: "Outil MCP", revoke: "Révocation" };
const STATES = { running: "Lancé", installed: "Installé", absent: "Non détecté" };
const time = (ms) => new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const bytes = (value = 0) => (value < 1024 ? `${value} o` : value < 1048576 ? `${(value / 1024).toFixed(1)} Ko` : `${(value / 1048576).toFixed(1)} Mo`);
function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return tr("à l'instant");
  if (minutes < 60) return tr("il y a {0} min", minutes);
  if (minutes < 1440) return tr("il y a {0} h", Math.round(minutes / 60));
  return tr("il y a {0} j", Math.round(minutes / 1440));
}

function Copy({ text, label = "Copier", className = "nyr-ghost" }) {
  const [done, setDone] = useState(false);
  async function copy() { if (await writeClipboard(text)) { setDone(true); setTimeout(() => setDone(false), 1600); } }
  return <button type="button" className={className} onClick={copy}>{done ? tr("Copié") : tr(label)}</button>;
}

function Command({ text }) {
  return <div className="nyr-code"><pre>{text}</pre><Copy text={text} /></div>;
}

function Pairing({ pairing, onClose }) {
  const [os, setOs] = useState(/Windows/i.test(typeof navigator === "undefined" ? "" : navigator.userAgent) ? "windows" : "unix");
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((value) => value + 1), 1000); return () => clearInterval(timer); }, []);
  const left = secondsLeft(pairing.expiresAt);
  return (
    <div className="nyr-pairing" role="status">
      <div className="nyr-pairing-head">
        <div>
          <strong>{tr("Relier une machine")}</strong>
          <small>{tr("Lance cette commande sur le PC ou le serveur. Il ouvre une seule connexion sortante vers ce Noyau : aucun port à ouvrir chez lui.")}</small>
        </div>
        <span className="nyr-code-chip" aria-label={tr("Code d'appairage")}>{pairing.code}</span>
      </div>
      <div className="nyr-tabs" role="tablist" aria-label={tr("Système")}>
        {[["unix", "Linux et macOS"], ["windows", "Windows (PowerShell)"]].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={os === id} className={os === id ? "active" : ""} onClick={() => setOs(id)}>{tr(label)}</button>)}
      </div>
      <Command text={os === "windows" ? pairing.commands.windows : pairing.commands.unix} />
      <div className="nyr-pairing-foot">
        <small className={left < 60 ? "nyr-warn" : ""}>{left ? tr("Code à usage unique, expire dans {0}:{1}", Math.floor(left / 60), String(left % 60).padStart(2, "0")) : tr("Code expiré : crée-en un autre.")}</small>
        <small>{tr("Node.js 18 ou plus récent doit être installé sur la machine.")}</small>
        <button type="button" className="nyr-ghost" onClick={onClose}>{tr("Fermer")}</button>
      </div>
    </div>
  );
}

function Assistant({ runner }) {
  const items = assistantItems(runner);
  const [selected, setSelected] = useState(items.find((item) => !item.shared)?.app || items[0].app);
  const item = items.find((entry) => entry.app === selected) || items[0];
  return (
    <div className="nyr-assistant">
      <div className="nyr-apps" role="listbox" aria-label={tr("Logiciel à partager")}>
        {items.map((entry) => (
          <button key={entry.app} type="button" role="option" aria-selected={entry.app === item.app} className={`nyr-app${entry.app === item.app ? " active" : ""}`} onClick={() => setSelected(entry.app)}>
            <b>{entry.label}</b>
            <span className={`nyr-badge ${entry.shared ? "shared" : entry.state}`}>{entry.shared ? tr("Partagé") : tr(STATES[entry.state])}</span>
            <small>{tr(entry.group === "app" ? "Outils MCP" : "Modèle local")}</small>
          </button>
        ))}
      </div>
      <div className="nyr-app-detail">
        <ol>{item.steps.map((step) => <li key={step}>{tr(step)}</li>)}</ol>
        {item.missing === "uvx" && <p className="nyr-note">{tr("uv n'a pas été trouvé sur cette machine : installe-le d'abord (docs.astral.sh/uv), il fournit la commande uvx.")}</p>}
        <Command text={shareCommand(item, runner.os)} />
        <small>{tr(item.use)} {tr("Le runner l'annonce tout seul, sans redémarrer.")}</small>
      </div>
    </div>
  );
}

function Sharing({ runner, profiles, onSave }) {
  const sharing = runner.sharing || { mode: "private", users: [] };
  const saved = sharing.mode === "everyone" ? `everyone:${sharing.access || "write"}` : sharing.mode;
  const [choice, setChoice] = useState(saved);
  useEffect(() => { if (saved !== "private") setChoice(saved); }, [saved]);
  const others = profiles.filter((profile) => !profile.current);
  const accessOf = (id) => sharing.users?.find((entry) => entry.id === id)?.access || "";
  function choose(value) {
    setChoice(value);
    if (value.startsWith("everyone:")) onSave({ mode: "everyone", access: value.slice(9) });
    else if (value === "private") onSave({ mode: "private" });
  }
  function setUser(id, access) {
    const users = [...(sharing.users || []).filter((entry) => entry.id !== id), ...(access ? [{ id, access }] : [])];
    onSave({ mode: "users", users });
  }
  return (
    <div className="nyr-sharing">
      <label className="nyr-field">{tr("Qui peut l'utiliser")}
        <select value={choice} onChange={(event) => choose(event.target.value)}>
          <option value="private">{tr("Moi seulement")}</option>
          <option value="users">{tr("Profils choisis")}</option>
          <option value="everyone:read">{tr("Tous les profils, en lecture")}</option>
          <option value="everyone:write">{tr("Tous les profils, avec ses outils")}</option>
        </select>
      </label>
      {choice === "users" && (others.length ? others.map((profile) => (
        <label key={profile.id} className="nyr-field nyr-inline">{profile.name}
          <select value={accessOf(profile.id)} onChange={(event) => setUser(profile.id, event.target.value)}>
            <option value="">{tr("Aucun accès")}</option>
            <option value="read">{tr("Voir")}</option>
            <option value="write">{tr("Utiliser")}</option>
          </select>
        </label>
      )) : <p className="nyr-empty">{tr("Aucun autre profil sur cette installation.")}</p>)}
      <small>{tr("« Voir » montre la machine ; « Utiliser » donne aussi ses outils et ses clés aux agents de ce profil. Retirer un accès change les clés.")}</small>
    </div>
  );
}

function Audit({ api, id }) {
  const [entries, setEntries] = useState(null);
  useEffect(() => { api(`/api/runners/${id}/audit`).then((data) => setEntries(data.entries || []), () => setEntries([])); }, [api, id]);
  if (!entries) return <AdminSkeleton kind="list" count={2} />;
  if (!entries.length) return <p className="nyr-empty">{tr("Aucun accès enregistré.")}</p>;
  return (
    <ol className="nyr-audit">
      {entries.slice(0, 40).map((entry, index) => (
        <li key={`${entry.at}-${index}`} className={entry.event === "denied" ? "denied" : ""}>
          <time>{time(entry.at)}</time>
          <b>{tr(EVENTS[entry.event] || entry.event)}</b>
          <span>{[entry.resource, entry.tool, entry.actor && entry.actor !== "local" ? entry.actor : null].filter(Boolean).join(" · ")}</span>
          <small>{entry.event === "close" ? `${bytes(entry.bytesIn)} ↓ ${bytes(entry.bytesOut)} ↑` : entry.detail || ""}</small>
        </li>
      ))}
    </ol>
  );
}

function RunnerCard({ api, runner, profiles, onChanged, onError }) {
  const [panel, setPanel] = useState(runner.resources.length ? null : "assistant");
  const [confirming, setConfirming] = useState(false);
  const owner = runner.access === "owner";
  const state = runnerState(runner);
  async function patch(body) {
    try { await api(`/api/runners/${runner.id}`, { method: "PATCH", body: JSON.stringify(body) }); await onChanged(); } catch (failure) { onError(failure.message); }
  }
  async function revoke() {
    if (!confirming) { setConfirming(true); return; }
    try { await api(`/api/runners/${runner.id}`, { method: "DELETE" }); await onChanged(); } catch (failure) { onError(failure.message); }
  }
  const toggle = (id) => patch({ disabled: runner.disabled.includes(id) ? runner.disabled.filter((item) => item !== id) : [...runner.disabled, id] });
  const tabs = [["assistant", "Partager un logiciel"], ...(owner ? [["sharing", "Accès"], ["audit", "Journal"]] : [])];
  return (
    <article className={`nyr-runner ${state.tone}`}>
      <header className="nyr-runner-head">
        <span className={`nyr-dot ${state.tone}`} aria-hidden="true" />
        <div className="nyr-runner-title">
          <strong>{runner.name}{!owner && <span className="nyr-pill">{tr(runner.access === "write" ? "Partagé avec toi" : "Lecture seule")}</span>}</strong>
          <small>
            {tr(state.label)}{state.since !== undefined && ` ${ago(state.since)}`}
            {runner.os && ` · ${osLabel(runner.os)} ${runner.arch || ""}`}
            {runner.version && ` · v${runner.version}`}
            {runner.online && Number.isFinite(runner.latency) && ` · ${runner.latency} ms`}
            {typeof runner.autoUpdate === "boolean" && (runner.autoUpdate
              ? <span title={tr("Seul un paquet signé par la clé de release de Noyau est installé. Pour arrêter : node noyau-runner.mjs auto-update off")}>{` · ${tr("Mise à jour auto signée")}`}</span>
              : <span title={tr("Pour l'activer sur la machine : node noyau-runner.mjs auto-update on")}>{` · ${tr("Mise à jour auto désactivée")}`}</span>)}
          </small>
        </div>
        {owner && <button type="button" className={confirming ? "nyr-danger confirm" : "nyr-danger"} onClick={revoke} onBlur={() => setConfirming(false)}>{confirming ? tr("Confirmer la révocation") : tr("Révoquer")}</button>}
      </header>

      <ul className="nyr-resources">
        {runner.resources.length === 0 && <li className="nyr-empty">{tr("Rien n'est partagé depuis cette machine pour l'instant.")}</li>}
        {runner.resources.map((resource) => {
          const summary = resourceSummary(resource, runner);
          const off = runner.disabled.includes(resource.id);
          const key = runner.keys?.[resource.id];
          const mcp = runner.mcp?.[resource.id];
          return (
            <li key={resource.id} className={off ? "off" : ""}>
              <div className="nyr-resource-main">
                <strong>{resource.label || resource.id} <span className="nyr-pill">{summary.type}</span></strong>
                <small className={!off && summary.where && resource.kind !== "mcp-stdio" ? "nyr-address" : ""}>{off ? tr("Désactivé dans Noyau") : summary.where ? (resource.kind === "mcp-stdio" ? tr("Outils {0}__… pour les agents", resource.id) : summary.where) : tr("Disponible quand la machine est en ligne")}</small>
              </div>
              <div className="nyr-resource-actions">
                {!off && key && <Copy text={key} label="Copier la clé" />}
                {!off && mcp && <Copy text={mcp} label="Copier l'URL MCP" />}
                {owner && <button type="button" className={`nyr-switch${off ? "" : " on"}`} role="switch" aria-checked={!off} aria-label={tr("Autoriser {0}", resource.label || resource.id)} onClick={() => toggle(resource.id)}><span /></button>}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="nyr-tabs" role="tablist" aria-label={runner.name}>
        {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={panel === id} className={panel === id ? "active" : ""} onClick={() => setPanel(panel === id ? null : id)}>{tr(label)}</button>)}
      </div>
      {panel === "assistant" && <Assistant runner={runner} />}
      {panel === "sharing" && owner && <Sharing runner={runner} profiles={profiles} onSave={(sharing) => patch({ sharing })} />}
      {panel === "audit" && owner && <Audit api={api} id={runner.id} />}
    </article>
  );
}

export default function RunnersSettings({ api }) {
  const [runners, setRunners] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [pairing, setPairing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const known = useRef(null);

  const load = useCallback(async () => {
    try {
      const list = (await api("/api/runners")).runners || [];
      if (known.current && list.some((runner) => !known.current.has(runner.id))) setPairing(null);
      known.current = new Set(list.map((runner) => runner.id));
      setRunners(list);
      setError("");
    } catch (failure) { setError(failure.message); setRunners((current) => current || []); }
  }, [api]);

  useEffect(() => {
    void load();
    api("/api/profiles").then((data) => setProfiles((data.profiles || []).map((profile) => ({ ...profile, current: profile.id === data.activeProfileId }))), () => {});
  }, [api, load]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, pairing ? 2000 : 6000);
    return () => clearInterval(timer);
  }, [load, pairing]);

  async function createCode() {
    setBusy(true); setError("");
    try { setPairing(await api("/api/runners/codes", { method: "POST" })); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  return (
    <section className="panel nyr">
      <header className="nyr-head">
        <div>
          <strong>{tr("Runners")}</strong>
          <small>{tr("Tes machines prêtent leurs logiciels aux agents : Blender, Unity, un modèle local… Tout passe par une connexion sortante vers Noyau, et chaque machine choisit ce qu'elle partage.")}</small>
        </div>
        {!pairing && <button type="button" className="nyr-primary" onClick={createCode} disabled={busy}>{tr("Relier une machine")}</button>}
      </header>
      {error && <p className="nyr-error" role="alert">{error}</p>}
      {pairing && <Pairing pairing={pairing} onClose={() => setPairing(null)} />}
      {runners === null && <AdminSkeleton kind="list" count={2} />}
      {runners?.length === 0 && !pairing && <p className="nyr-empty">{tr("Aucune machine reliée. Relie ton PC pour que les agents travaillent dans ton Blender, ton Unity ou avec ton modèle local.")}</p>}
      <div className="nyr-list">
        {runners?.map((runner) => <RunnerCard key={runner.id} api={api} runner={runner} profiles={profiles} onChanged={load} onError={setError} />)}
      </div>
    </section>
  );
}
