// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { openNotificationTarget } from "../notification-center.jsx";
import { conflictChoices } from "./adapters.js";
import { pendingChanges } from "./offline-data.js";
import { pendingLabel, syncTime } from "./offline-home.jsx";
import "./sync-status.css";

// Pastille de synchronisation de l'en-tête : hors ligne, en attente, synchronisé ou conflit ; un clic ouvre le détail.
let client = null;
export function setSyncClient(value) { client = value; }

const PHONE = "(max-width: 759px)";
const EMPTY = { state: "synced", pending: 0, conflicts: 0, online: true, lastSyncAt: null, syncing: false };
let cached = { version: -1, value: EMPTY };
let version = 0;
function subscribe(listener) {
  if (!client) return () => {};
  const onlineChange = () => { version += 1; listener(); };
  window.addEventListener("online", onlineChange);
  window.addEventListener("offline", onlineChange);
  const off = client.engine.subscribe(() => { version += 1; listener(); });
  return () => { off(); window.removeEventListener("online", onlineChange); window.removeEventListener("offline", onlineChange); };
}
function snapshot() {
  if (!client) return EMPTY;
  if (cached.version !== version) cached = { version, value: client.status() };
  return cached.value;
}

const COLLECTION = { todos: "Tâche", notes: "Note", calendar: "Calendrier", plugins: "Plugin" };
const REASON = {
  edit: "Modifiée ailleurs pendant que vous étiez hors ligne.",
  "remote-edit": "Supprimée sur cet appareil, mais modifiée ailleurs entre-temps.",
  "plugin-record": "Modifié ailleurs pendant que vous étiez hors ligne.",
  "note-copy": "Modifiée ailleurs : votre version est gardée dans une copie.",
};
const CHOICE = { mine: "Garder ma version", theirs: "Garder celle du serveur", both: "Garder les deux" };

function reason(conflict) {
  if (conflict.kind === "deleted-remote") return conflict.collection === "notes" ? tr("Supprimée ou plus partagée ailleurs : votre version est gardée dans une copie.") : tr("Supprimée ailleurs pendant que vous la modifiiez.");
  if (conflict.kind === "note-copy" && conflict.passages) return tr("Le même passage a été modifié ailleurs : le reste est fusionné, votre version du passage est gardée dans une copie.");
  if (conflict.kind === "rejected") return conflict.message && !/^[a-z-]+$/.test(conflict.message) ? tr("Refusée par le serveur : {0}", conflict.message) : tr("Refusée par le serveur.");
  return tr(REASON[conflict.kind] || "Modifiée ailleurs pendant que vous étiez hors ligne.");
}

function choiceLabel(conflict, choice) {
  if (conflict.kind === "rejected") return choice === "mine" ? tr("Réessayer") : tr("Abandonner ma modification");
  if (conflict.collection === "calendar" && conflict.kind === "deleted-remote") return tr("Accepter la suppression");
  if (conflict.collection === "notes" && conflict.kind === "deleted-remote") return choice === "both" ? tr("Garder ma copie") : tr("Supprimer ma copie");
  return tr(CHOICE[choice]);
}

const short = (value) => { const text = typeof value === "string" ? value : value === null || value === undefined ? "—" : JSON.stringify(value); return text.length > 80 ? `${text.slice(0, 79)}…` : text || "—"; };
const FIELD = { text: "Texte", title: "Titre", body: "Contenu", status: "Statut", priority: "Priorité", dueDate: "Échéance", tags: "Étiquettes", folder: "Dossier", name: "Nom", color: "Couleur", enabled: "Affiché" };

function statusLabel(status) {
  if (status.state === "conflict") return tr(status.conflicts > 1 ? "{0} conflits à régler" : "{0} conflit à régler", status.conflicts);
  if (status.state === "offline") return status.pending ? tr(status.pending > 1 ? "Hors ligne · {0} modifications en attente" : "Hors ligne · {0} modification en attente", status.pending) : tr("Hors ligne");
  if (status.state === "syncing") return tr("Synchronisation…");
  if (status.state === "pending") return tr(status.pending > 1 ? "{0} modifications en attente" : "{0} modification en attente", status.pending);
  return tr("Synchronisé");
}
const ICON = { offline: "cloud-off", syncing: "refresh", pending: "refresh", conflict: "alert", synced: "cloud-check" };

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(PHONE);
    if (!media) return undefined;
    const sync = () => setPhone(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return phone;
}

function ConflictCard({ conflict, onDone }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const choose = async (choice) => {
    setBusy(choice); setError("");
    try { await client.resolve(conflict.id, choice); onDone?.(); }
    catch (failure) { setError(failure?.network ? tr("Disponible une fois reconnecté à Noyau.") : failure?.message || tr("Échec, réessayez.")); }
    finally { setBusy(""); }
  };
  const fields = Object.entries(conflict.fields || {}).filter(([field]) => FIELD[field]).slice(0, 2);
  const copyId = conflict.copyId && !String(conflict.copyId).startsWith("local-") ? conflict.copyId : null;
  return <li className="nys-card">
    <div className="nys-card-head"><span className="nys-kind">{tr(COLLECTION[conflict.collection] || "Modification")}</span><strong>{conflict.title || tr("Sans titre")}</strong></div>
    <p>{reason(conflict)}</p>
    {fields.length > 0 && <dl className="nys-fields">{fields.map(([field, value]) => <div key={field}><dt>{tr(FIELD[field])}</dt><dd><span>{tr("Vous")}</span>{short(value.mine)}</dd><dd><span>{tr("Serveur")}</span>{short(value.server)}</dd></div>)}</dl>}
    <div className="nys-actions">
      {conflictChoices(conflict).map((choice, index) => <button key={choice} type="button" className={`nyc-btn${index === 0 ? " nyc-btn-primary" : ""}`} disabled={Boolean(busy)} onClick={() => choose(choice)}>{busy === choice ? tr("Un instant…") : choiceLabel(conflict, choice)}</button>)}
      {copyId && <button type="button" className="nys-link" onClick={() => openNotificationTarget(`/?view=notes&note=${encodeURIComponent(copyId)}`)}>{tr("Ouvrir la copie")}</button>}
    </div>
    {error && <p className="nys-error" role="alert">{error}</p>}
  </li>;
}

export function SyncStatus({ compact = false }) {
  const status = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const button = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const close = useCallback((focus) => { setOpen(false); if (focus) button.current?.focus(); }, []);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === "Escape") { event.stopPropagation(); close(true); } };
    const onDown = (event) => { if (![button, panel].some((ref) => ref.current?.contains(event.target))) close(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open, close]);
  if (!client) return null;
  const label = statusLabel(status);
  const count = status.state === "conflict" ? status.conflicts : status.pending;
  const pending = open ? pendingChanges(client.engine.pending()) : [];
  const conflicts = open ? client.engine.conflicts() : [];
  const syncNow = async () => { setBusy(true); try { await client.sync(); } catch { /* l'état affiché suffit */ } finally { setBusy(false); } };
  const showText = !compact && !phone && (status.state === "offline" || status.state === "conflict");
  return <div className="nyc-anchor nys-anchor">
    <button ref={button} type="button" className={`ghost nys-button nys-${status.state}${showText ? " nys-with-text" : ""}`} aria-label={tr("Synchronisation : {0}", label)} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
      <span className={status.state === "syncing" ? "nys-spin" : undefined}><AppIcon name={ICON[status.state] || "cloud"} size={16}/></span>
      {showText && <span className="nys-text">{status.state === "offline" ? tr("Hors ligne") : tr("Conflit")}</span>}
      {count > 0 && <b aria-hidden="true">{count > 99 ? "99+" : count}</b>}
    </button>
    {open && <>
      {phone && <div className="nyc-scrim" aria-hidden="true"/>}
      <div ref={panel} id={panelId} className={`nyc-panel nys-panel${phone ? " nyc-sheet" : ""}`} role="dialog" aria-label={tr("Synchronisation")}>
        {phone && <span className="nyc-grip" aria-hidden="true"/>}
        <header className="nys-head">
          <span className={`nys-dot nys-${status.state}`} aria-hidden="true"/>
          <div><strong>{label}</strong><small>{status.state === "offline" ? tr("Vos modifications restent sur cet appareil et partent dès le retour du réseau.") : status.lastSyncAt ? tr("Dernière synchronisation : {0}", syncTime(status.lastSyncAt)) : tr("Notes, tâches et calendrier restent disponibles sans réseau.")}</small></div>
          <button type="button" className="nyc-btn" disabled={busy || status.syncing || !status.online || !status.pending} onClick={syncNow}>{busy || status.syncing ? tr("Envoi…") : tr("Synchroniser")}</button>
        </header>
        <div className="nys-body">
          {conflicts.length > 0 && <section><h3>{tr("À régler")}</h3><p className="nys-hint">{tr("Rien n'est perdu : choisissez la version à garder.")}</p><ul className="nys-list">{conflicts.map((conflict) => <ConflictCard key={conflict.id} conflict={conflict}/>)}</ul></section>}
          {pending.length > 0 && <section><h3>{tr("En attente d'envoi")}</h3><ul className="nys-pending">{pending.slice(0, 8).map((item) => <li key={item.id}><span>{pendingLabel(item)}</span>{item.at && <time>{syncTime(item.at)}</time>}</li>)}{pending.length > 8 && <li className="nys-more">{tr("Et {0} autres", pending.length - 8)}</li>}</ul></section>}
          {!conflicts.length && !pending.length && <p className="nys-empty"><AppIcon name="cloud-check" size={18}/>{tr("Tout est à jour sur cet appareil.")}</p>}
        </div>
      </div>
    </>}
  </div>;
}
