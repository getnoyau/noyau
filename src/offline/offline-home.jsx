// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { LOCALE, tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { relativeDate } from "../relative-date.js";
import { connectionState } from "../auth-errors.js";
import "./offline.css";

const Chevron = ({ dir = "right" }) => <svg className="ny-m-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir === "left" ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"}/></svg>;

// Heure réelle de la dernière synchro (« 14:32 », « hier 14:32 », « 3 nov. 14:32 ») : « à l'instant » tromperait hors ligne.
export function syncTime(at, now = Date.now()) {
  const date = new Date(at); const today = new Date(now);
  const time = date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return time;
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return tr("hier {0}", time);
  return `${date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })} ${time}`;
}


const plural = (count, one, many) => tr(count > 1 ? many : one, count);

function todosLine(summary) {
  if (!summary) return tr("Rien d'enregistré sur cet appareil");
  if (!summary.open) return tr("Aucune tâche ouverte");
  const base = plural(summary.open, "{0} tâche ouverte", "{0} tâches ouvertes");
  return summary.today ? `${base} · ${tr("{0} pour aujourd'hui", summary.today)}` : base;
}

function notesLine(count) {
  if (count === null || count === undefined) return tr("Rien d'enregistré sur cet appareil");
  return count ? plural(count, "{0} note lisible et modifiable", "{0} notes lisibles et modifiables") : tr("Aucune note enregistrée sur cet appareil");
}

function calendarLine(summary) {
  if (!summary) return tr("Rien d'enregistré sur cet appareil");
  if (summary.today) return plural(summary.today, "{0} évènement aujourd'hui", "{0} évènements aujourd'hui");
  return summary.next ? tr("Prochain : {0}", summary.next.title || tr("Sans titre")) : tr("Aucun évènement à venir");
}

function groceriesLine(summary) {
  if (!summary) return tr("Rien d'enregistré sur cet appareil");
  return summary.meals ? plural(summary.meals, "{0} repas prévu", "{0} repas prévus") : tr("Aucun repas prévu");
}

const KIND_LABELS = {
  todo: { POST: "Tâche ajoutée", PATCH: "Tâche modifiée", PUT: "Tâche modifiée", DELETE: "Tâche supprimée", create: "Tâche ajoutée", update: "Tâche modifiée", delete: "Tâche supprimée", move: "Tâche déplacée" },
  calendar: { POST: "Abonnement ajouté", PATCH: "Abonnement modifié", PUT: "Abonnement modifié", DELETE: "Abonnement retiré" },
  note: { create: "Note créée", update: "Note modifiée", trash: "Note mise à la corbeille" },
  plugin: { action: "Modification d'un plugin" },
};
const GROCERY_LABELS = { "slot-add": "Repas ajouté", slot: "Repas modifié", plan: "Menu proposé", preference: "Préférence de recette", pantry: "Placard mis à jour", extra: "Article ajouté à la liste", settings: "Préférences du foyer", order: "Commande préparée", "basket-complete": "Panier terminé" };

export function pendingLabel(item) {
  if (item.kind === "groceries") return tr(GROCERY_LABELS[item.action] || "Modification des courses");
  const label = tr(KIND_LABELS[item.kind]?.[item.action] || "Modification");
  return item.title ? `${label} · ${item.title}` : label;
}

function PendingList({ items }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, 3);
  return <section className="ny-offline-section" aria-labelledby="ny-offline-pending">
    <h2 id="ny-offline-pending">{tr("Modifications en attente")}{items.length > 0 && <span className="ny-offline-count">{items.length}</span>}</h2>
    {items.length === 0
      ? <p className="ny-offline-empty">{tr("Aucune modification en attente.")}</p>
      : <div className="ny-offline-rows">
        {visible.map((item) => <div key={item.id} className="ny-offline-pending-row">
          <span className="ny-state-dot waiting" aria-hidden="true" />
          <span className="ny-offline-pending-label">{pendingLabel(item)}</span>
          {item.at && <time dateTime={item.at}>{relativeDate(Date.parse(item.at))}</time>}
        </div>)}
        {items.length > 3 && <button type="button" className="ny-offline-more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? tr("Réduire") : tr("Tout afficher ({0})", items.length)}</button>}
      </div>}
    {items.length > 0 && <p className="ny-offline-hint">{tr("Envoyées automatiquement dès que Noyau répond.")}</p>}
  </section>;
}

// Accueil de l'app native sans serveur : état de connexion, données enregistrées, file d'attente.
export function OfflineHome({ modules = {}, summaries = {}, notes = null, pending = [], lastSync = null, network = "", address = "", online: forcedOnline, reconnect = {}, readOnly = false, native = false, onOpen, onRetry, onWireGuard, wireGuardError = "", onFullLogin, onSettings }) {
  const live = useOnline();
  const online = forcedOnline ?? live;
  const reason = connectionState({ online, native, address }, tr);
  const checking = reconnect.state === "checking";
  const expired = reconnect.state === "expired";
  const failed = reconnect.state === "failed" || expired;
  const tiles = [
    modules.notes && { view: "notes", icon: "note", title: tr("Notes"), line: notesLine(summaries.notes) },
    modules.todos && { view: "todos", icon: "task", title: tr("Tâches"), line: todosLine(summaries.todos) },
    modules.calendar && { view: "calendar", icon: "calendar", title: tr("Calendrier"), line: calendarLine(summaries.calendar) },
    modules.groceries && { view: "groceries", icon: "basket", title: tr("Courses"), line: groceriesLine(summaries.groceries) },
  ].filter(Boolean);
  const status = lastSync ? tr("Hors ligne · dernière synchro {0}", syncTime(lastSync)) : tr("Hors ligne · jamais synchronisé sur cet appareil");

  return <main className="ny-offline" aria-labelledby="ny-offline-title">
    <header className="ny-offline-head">
      <h1 id="ny-offline-title">{tr("Sur cet appareil")}</h1>
      <p className="ny-offline-status" role="status">
        <span className={`ny-state-dot ${failed ? "error" : "asleep"}`} aria-hidden="true" />
        <span className={failed ? "ny-state-text error" : "ny-state-text"}>{checking ? tr("Recherche de Noyau…") : failed ? reconnect.message || tr("Noyau ne répond pas encore.") : status}</span>
      </p>
      {!expired && <p className="ny-offline-reason" data-state={reason.kind}>{reason.title}{address && online && <> · <span className="ny-offline-address">{address}</span></>}</p>}
      {network && <p className="ny-offline-network">{network}</p>}
      {!expired && <p className="ny-offline-network">{online ? tr("Nouvel essai automatique toutes les 8 s.") : tr("Reprise automatique au retour du réseau.")}</p>}
    </header>

    {tiles.length > 0 && <section className="ny-offline-section" aria-labelledby="ny-offline-modules">
      <h2 id="ny-offline-modules">{tr("Disponible hors ligne")}</h2>
      <div className="ny-offline-tiles">
        {tiles.map((tile) => <button key={tile.view} type="button" className="ny-offline-tile" data-view={tile.view} onClick={() => onOpen?.(tile.view)}>
          <span className="ny-offline-tile-icon" aria-hidden="true"><AppIcon name={tile.icon} size={20} /></span>
          <span className="ny-offline-tile-text"><strong>{tile.title}</strong><small>{tile.line}</small></span>
          <Chevron />
        </button>)}
      </div>
      {readOnly && <p className="ny-offline-hint">{tr("Modifiables ici, envoyés automatiquement à la reconnexion. En cas de modification concurrente, les deux versions sont gardées.")}</p>}
    </section>}

    {/* Empty sections only push the actions off screen: the tiles already say there is nothing saved. */}
    {modules.notes && notes?.length > 0 && <section className="ny-offline-section" aria-labelledby="ny-offline-notes">
      <h2 id="ny-offline-notes">{tr("Notes récentes")}</h2>
      <div className="ny-offline-rows">{notes.map((note) => <article key={note.id} className="ny-offline-note">
        <span className="ny-offline-note-text"><strong>{note.title || tr("Sans titre")}</strong>{note.snippet && <small>{note.snippet}</small>}</span>
        {note.updatedAt && <time dateTime={note.updatedAt}>{relativeDate(Date.parse(note.updatedAt))}</time>}
      </article>)}</div>
    </section>}

    {pending.length > 0 && <PendingList items={pending} />}

    <footer className="ny-offline-actions ny-offline-actions-sticky">
      {expired && onFullLogin
        ? <button type="button" className="ny-offline-primary" onClick={onFullLogin}>{tr("Se reconnecter")}</button>
        : <button type="button" className="ny-offline-primary" onClick={onRetry} disabled={checking}>{checking ? tr("Vérification…") : tr("Réessayer la connexion")}</button>}
      {native && onSettings && <button type="button" className="ny-offline-secondary" onClick={onSettings}>{tr("Réglages de connexion")}</button>}
      {native && <button type="button" className="ny-offline-secondary" onClick={onWireGuard}>{tr("Ouvrir WireGuard")}</button>}
      {wireGuardError && <p className="ny-offline-hint" role="status">{wireGuardError}</p>}
      {onFullLogin && !expired && <button type="button" className="ny-offline-link" onClick={onFullLogin}>{tr("Connexion complète")}</button>}
    </footer>
  </main>;
}

// Bande compacte au-dessus d'un module ouvert hors ligne : retour à l'accueil et reconnexion.
export function OfflineBar({ title, reconnect = {}, onHome, onRetry }) {
  const checking = reconnect.state === "checking";
  const failed = reconnect.state === "failed";
  return <div className="ny-offline-bar" role="status">
    <button type="button" className="ny-offline-bar-back" onClick={onHome} aria-label={tr("Retour à l'accueil hors ligne")}><Chevron dir="left" /></button>
    <span className={`ny-state-dot ${failed ? "error" : "asleep"}`} aria-hidden="true" />
    <span className="ny-offline-bar-text"><strong>{tr("Hors ligne")}</strong>{title ? ` · ${title}` : ""}</span>
    <button type="button" className="ny-offline-bar-retry" onClick={onRetry} disabled={checking}>{checking ? tr("Vérification…") : tr("Reconnecter")}</button>
  </div>;
}

const WifiOff = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3l18 18M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.3-2.6M19 12.9a10 10 0 0 0-2.8-2M2 9.3a15 15 0 0 1 3.3-2.2M22 9.3A15 15 0 0 0 10.7 5M12 20h.01"/></svg>;
const ServerOff = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v6H4zM4 14h8M4 14v6h8M8 7h.01M8 17h.01M15.5 15.5l5 5M20.5 15.5l-5 5"/></svg>;

// État réseau du navigateur, suivi en direct : « pas de réseau » et « serveur muet » ne se règlent pas de la même façon.
export function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}

function useSecondsUntil(at) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!at) return undefined; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(timer); }, [at]);
  return at ? Math.max(0, Math.ceil((at - now) / 1000)) : null;
}

// Démarrage sans réponse du serveur : dit pourquoi (réseau ou serveur), quelle adresse a été tentée et quand Noyau réessaie.
export function OfflineConnect({ detail = "", attempts = 0, native = false, address = "", online: forcedOnline, nextRetryAt = 0, wireGuardError = "", onRetry, onEnterOffline, onWireGuard, onReset, onSettings }) {
  const live = useOnline();
  const online = forcedOnline ?? live;
  const state = connectionState({ online, native, address }, tr);
  const seconds = useSecondsUntil(nextRetryAt);
  const retryText = !online ? tr("Reprise automatique au retour du réseau") : seconds === null ? tr("Nouvel essai automatique") : seconds > 0 ? tr("Nouvel essai dans {0} s", seconds) : tr("Nouvel essai en cours…");
  return <main className="ny-offline ny-offline-connect" data-state={state.kind} aria-labelledby="ny-offline-connect-title">
    <section className="ny-offline-connect-card">
      <span className={`ny-offline-connect-icon ${state.kind}`}>{state.kind === "network" ? <WifiOff /> : <ServerOff />}</span>
      <h1 id="ny-offline-connect-title">{state.title}</h1>
      <p className="ny-offline-lead">{state.lead}</p>
      <dl className="ny-offline-facts">
        {address && <div><dt>{tr("Adresse tentée")}</dt><dd className="ny-offline-address">{address}</dd></div>}
        <div><dt>{tr("Tentatives")}</dt><dd>{tr("{0} sans réponse", attempts)}</dd></div>
        <div><dt>{tr("Relance")}</dt><dd role="timer" aria-live="off">{retryText}</dd></div>
      </dl>
      {detail && <details className="ny-offline-details"><summary>{tr("Détails techniques")}</summary><p>{detail}</p></details>}
      <p className="ny-offline-hint">{tr("Les tâches, le calendrier et les courses enregistrés sur cet appareil restent consultables hors ligne.")}</p>
    </section>
    <footer className="ny-offline-actions">
      <button type="button" className="ny-offline-primary" onClick={onRetry}>{tr("Réessayer maintenant")}</button>
      {native && onSettings && <button type="button" className="ny-offline-secondary" onClick={onSettings}>{tr("Réglages de connexion")}</button>}
      {native && <button type="button" className="ny-offline-secondary" onClick={onWireGuard}>{tr("Ouvrir WireGuard")}</button>}
      {wireGuardError && <p className="ny-offline-hint" role="status">{wireGuardError}</p>}
      <button type="button" className="ny-offline-secondary" onClick={onEnterOffline}>{tr("Continuer hors ligne")}</button>
      <button type="button" className="ny-offline-link" onClick={onReset}>{tr("Réinitialiser l'application")}</button>
    </footer>
  </main>;
}
