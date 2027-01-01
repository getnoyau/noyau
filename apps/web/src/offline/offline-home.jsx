// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { LOCALE, tr, trCount, trKey } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { relativeDate } from "../relative-date.js";
import { connectionState } from "../auth-errors.js";
import { STORE_BUILD } from "../native-store.js";
import "./offline.css";

const Chevron = ({ dir = "right" }) => <svg className="ny-m-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir === "left" ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"}/></svg>;

// Actual time of the last sync ("14:32", "yesterday 14:32", "3 Nov 14:32"): "just now" would mislead offline.
export function syncTime(at, now = Date.now()) {
  const date = new Date(at); const today = new Date(now);
  const time = date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return time;
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return tr("offline.yesterday", time);
  return `${date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })} ${time}`;
}


function todosLine(summary) {
  if (!summary) return tr("offline.nothingSavedDevice");
  if (!summary.open) return tr("common.noOpenTasks");
  const base = trCount(summary.open, "misc.openTask", "misc.openTasks");
  return summary.today ? `${base} · ${tr("offline.dueToday", summary.today)}` : base;
}

function notesLine(count) {
  if (count === null || count === undefined) return tr("offline.nothingSavedDevice");
  return count ? trCount(count, "misc.noteReadEdit", "misc.notesReadEdit") : tr("offline.noNotesSavedDevice");
}

const [ADDED, CHANGED, DELETED] = [trKey("misc.taskAdded"), trKey("misc.taskChanged"), trKey("todos.taskDeleted")];
const KIND_LABELS = {
  todo: { POST: ADDED, PATCH: CHANGED, PUT: CHANGED, DELETE: DELETED, create: ADDED, update: CHANGED, delete: DELETED, move: trKey("misc.taskMoved") },
  note: { create: trKey("misc.noteCreated"), update: trKey("misc.noteEdited"), trash: trKey("misc.noteMovedTrash") },
  plugin: { action: trKey("misc.pluginChange") },
};
const GROCERY_LABELS = { "slot-add": trKey("misc.mealAdded"), slot: trKey("misc.mealChanged"), plan: trKey("misc.menuSuggested"), preference: trKey("misc.recipePreference"), pantry: trKey("misc.pantryUpdated"), extra: trKey("misc.itemAddedList"), settings: trKey("misc.householdPreferences"), order: trKey("misc.orderPrepared"), "basket-complete": trKey("misc.basketCompleted") };

export function pendingLabel(item) {
  if (item.kind === "groceries") return tr(GROCERY_LABELS[item.action] || "offline.groceryChange");
  const label = tr(KIND_LABELS[item.kind]?.[item.action] || "share.editNoun");
  return item.title ? `${label} · ${item.title}` : label;
}

function PendingList({ items }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, 3);
  return <section className="ny-offline-section" aria-labelledby="ny-offline-pending">
    <h2 id="ny-offline-pending">{tr("offline.pendingChanges")}{items.length > 0 && <span className="ny-offline-count">{items.length}</span>}</h2>
    {items.length === 0
      ? <p className="ny-offline-empty">{tr("offline.noPendingChanges")}</p>
      : <div className="ny-offline-rows">
        {visible.map((item) => <div key={item.id} className="ny-offline-pending-row">
          <span className="ny-state-dot waiting" aria-hidden="true" />
          <span className="ny-offline-pending-label">{pendingLabel(item)}</span>
          {item.at && <time dateTime={item.at}>{relativeDate(Date.parse(item.at))}</time>}
        </div>)}
        {items.length > 3 && <button type="button" className="ny-offline-more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? tr("common.collapse") : tr("common.showAll", items.length)}</button>}
      </div>}
    {items.length > 0 && <p className="ny-offline-hint">{tr("offline.sentAutomaticallySoonNoyauResponds")}</p>}
  </section>;
}

// Native app home without a server: connection state, stored data, queue.
export function OfflineHome({ modules = {}, summaries = {}, pluginTiles = [], notes = null, pending = [], lastSync = null, network = "", address = "", online: forcedOnline, reconnect = {}, readOnly = false, native = false, onOpen, onRetry, onWireGuard, wireGuardError = "", wireGuardStore = false, onFullLogin, onSettings }) {
  const live = useOnline();
  const online = forcedOnline ?? live;
  const reason = connectionState({ online, native, store: STORE_BUILD, address }, tr);
  const checking = reconnect.state === "checking";
  const expired = reconnect.state === "expired";
  const newIdentity = reconnect.state === "identity";
  const failed = reconnect.state === "failed" || expired || newIdentity;
  const tiles = [
    modules.notes && { view: "notes", icon: "note", title: tr("common.notes"), line: notesLine(summaries.notes) },
    modules.todos && { view: "todos", icon: "task", title: tr("common.tasks"), line: todosLine(summaries.todos) },
    // Plugin pages declared usable offline (contributes.offline.views), opened from the copy kept on this device.
    ...pluginTiles.map((tile) => ({ ...tile, line: tr("offline.opensDevice") })),
  ].filter(Boolean);
  const status = lastSync ? tr("offline.offlineLastSynced", syncTime(lastSync)) : tr("offline.offlineNeverSyncedDevice");

  return <main className="ny-offline" aria-labelledby="ny-offline-title">
    <header className="ny-offline-head">
      <h1 id="ny-offline-title">{tr("offline.device")}</h1>
      <p className="ny-offline-status" role="status">
        <span className={`ny-state-dot ${failed ? "error" : "asleep"}`} aria-hidden="true" />
        <span className={failed ? "ny-state-text error" : "ny-state-text"}>{checking ? tr("offline.lookingNoyau") : failed ? reconnect.message || tr("offline.noyauNotRespondingYet") : status}</span>
      </p>
      {newIdentity && <p className="ny-offline-reason">{tr("offline.identityChangedHelp")}{address && <> <span className="ny-offline-address">{address}</span></>}</p>}
      {!expired && !newIdentity && <p className="ny-offline-reason" data-state={reason.kind}>{reason.title}{address && online && <> · <span className="ny-offline-address">{address}</span></>}</p>}
      {network && !newIdentity && <p className="ny-offline-network">{network}</p>}
      {!expired && !newIdentity && <p className="ny-offline-network">{online ? tr("offline.automaticRetryEvery8S") : tr("offline.resumesAutomaticallyWhenNetworkBack")}</p>}
    </header>

    {tiles.length > 0 && <section className="ny-offline-section" aria-labelledby="ny-offline-modules">
      <h2 id="ny-offline-modules">{tr("offline.availableOffline")}</h2>
      <div className="ny-offline-tiles">
        {tiles.map((tile) => <button key={tile.view} type="button" className="ny-offline-tile" data-view={tile.view} onClick={() => onOpen?.(tile.view)}>
          <span className="ny-offline-tile-icon" aria-hidden="true">{tile.glyph || <AppIcon name={tile.icon} size={20} />}</span>
          <span className="ny-offline-tile-text"><strong>{tile.title}</strong><small>{tile.line}</small></span>
          <Chevron />
        </button>)}
      </div>
      {readOnly && <p className="ny-offline-hint">{tr("offline.editableHereSentAutomaticallyWhen")}</p>}
    </section>}

    {/* Empty sections only push the actions off screen: the tiles already say there is nothing saved. */}
    {modules.notes && notes?.length > 0 && <section className="ny-offline-section" aria-labelledby="ny-offline-notes">
      <h2 id="ny-offline-notes">{tr("offline.recentNotes")}</h2>
      <div className="ny-offline-rows">{notes.map((note) => <article key={note.id} className="ny-offline-note">
        <span className="ny-offline-note-text"><strong>{note.title || tr("common.untitled")}</strong>{note.snippet && <small>{note.snippet}</small>}</span>
        {note.updatedAt && <time dateTime={note.updatedAt}>{relativeDate(Date.parse(note.updatedAt))}</time>}
      </article>)}</div>
    </section>}

    {pending.length > 0 && <PendingList items={pending} />}

    <footer className="ny-offline-actions ny-offline-actions-sticky">
      {expired && onFullLogin
        ? <button type="button" className="ny-offline-primary" onClick={onFullLogin}>{tr("offline.signAgain")}</button>
        : newIdentity && onSettings
        ? <button type="button" className="ny-offline-primary" onClick={onSettings}>{tr("offline.pairAgain")}</button>
        : <button type="button" className="ny-offline-primary" onClick={onRetry} disabled={checking}>{checking ? tr("common.verifying") : tr("offline.tryConnectingAgain")}</button>}
      {native && onSettings && !newIdentity && <button type="button" className="ny-offline-secondary" onClick={onSettings}>{tr("common.connectionSettings")}</button>}
      {native && onWireGuard && <button type="button" className="ny-offline-secondary" onClick={onWireGuard}>{wireGuardStore ? tr("offline.viewWireguardAppStore") : tr("offline.openWireguard")}</button>}
      {onWireGuard && wireGuardError && <p className="ny-offline-hint" role="status">{wireGuardError}</p>}
      {onFullLogin && !expired && <button type="button" className="ny-offline-link" onClick={onFullLogin}>{tr("offline.fullConnection")}</button>}
    </footer>
  </main>;
}

// Compact strip above a module opened offline: back to home and reconnect.
export function OfflineBar({ title, reconnect = {}, onHome, onRetry }) {
  const checking = reconnect.state === "checking";
  const failed = reconnect.state === "failed" || reconnect.state === "identity";
  return <div className="ny-offline-bar" role="status">
    <button type="button" className="ny-offline-bar-back" onClick={onHome} aria-label={tr("offline.backOfflineHome")}><Chevron dir="left" /></button>
    <span className={`ny-state-dot ${failed ? "error" : "asleep"}`} aria-hidden="true" />
    <span className="ny-offline-bar-text"><strong>{tr("common.offline")}</strong>{title ? ` · ${title}` : ""}</span>
    <button type="button" className="ny-offline-bar-retry" onClick={onRetry} disabled={checking}>{checking ? tr("common.verifying") : tr("common.reconnect")}</button>
  </div>;
}

const WifiOff = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3l18 18M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.3-2.6M19 12.9a10 10 0 0 0-2.8-2M2 9.3a15 15 0 0 1 3.3-2.2M22 9.3A15 15 0 0 0 10.7 5M12 20h.01"/></svg>;
const ServerOff = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v6H4zM4 14h8M4 14v6h8M8 7h.01M8 17h.01M15.5 15.5l5 5M20.5 15.5l-5 5"/></svg>;

// Browser network state, tracked live: "no network" and "silent server" are not fixed the same way.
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

// Start with no server response: says why (network or server), which address was tried and when Noyau retries.
export function OfflineConnect({ detail = "", attempts = 0, native = false, address = "", online: forcedOnline, nextRetryAt = 0, wireGuardError = "", wireGuardStore = false, onRetry, onEnterOffline, onWireGuard, onReset, onSettings, onReconnect }) {
  const live = useOnline();
  const online = forcedOnline ?? live;
  const state = connectionState({ online, native, store: STORE_BUILD, address }, tr);
  const seconds = useSecondsUntil(nextRetryAt);
  const retryText = !online ? tr("offline.resumesWhenNetworkBack") : seconds === null ? tr("offline.automaticRetry") : seconds > 0 ? tr("offline.retryingS", seconds) : tr("offline.retryingLong");
  return <main className="ny-offline ny-offline-connect" data-state={state.kind} aria-labelledby="ny-offline-connect-title">
    <section className="ny-offline-connect-card">
      <span className={`ny-offline-connect-icon ${state.kind}`}>{state.kind === "network" ? <WifiOff /> : <ServerOff />}</span>
      <h1 id="ny-offline-connect-title">{state.title}</h1>
      <p className="ny-offline-lead">{state.lead}</p>
      <dl className="ny-offline-facts">
        {address && <div><dt>{tr("offline.addressTried")}</dt><dd className="ny-offline-address">{address}</dd></div>}
        <div><dt>{tr("offline.attempts")}</dt><dd>{tr("offline.withoutReply", attempts)}</dd></div>
        <div><dt>{tr("offline.retryRetryDelay")}</dt><dd role="timer" aria-live="off">{retryText}</dd></div>
      </dl>
      {detail && <details className="ny-offline-details"><summary>{tr("offline.technicalDetails")}</summary><p>{detail}</p></details>}
      <p className="ny-offline-hint">{tr("offline.tasksCalendarGroceriesSavedDevice")}</p>
      {onReconnect && online && <p className="ny-offline-hint">{tr("app.checkAgainAcceptWarning")}</p>}
    </section>
    <footer className="ny-offline-actions">
      <button type="button" className="ny-offline-primary" onClick={onRetry}>{tr("offline.retryNow")}</button>
      {onReconnect && online && <button type="button" className="ny-offline-secondary" onClick={onReconnect}>{tr("common.reconnect")}</button>}
      {native && onSettings && <button type="button" className="ny-offline-secondary" onClick={onSettings}>{tr("common.connectionSettings")}</button>}
      {native && onWireGuard && <button type="button" className="ny-offline-secondary" onClick={onWireGuard}>{wireGuardStore ? tr("offline.viewWireguardAppStore") : tr("offline.openWireguard")}</button>}
      {onWireGuard && wireGuardError && <p className="ny-offline-hint" role="status">{wireGuardError}</p>}
      <button type="button" className="ny-offline-secondary" onClick={onEnterOffline}>{tr("common.continueOffline")}</button>
      <button type="button" className="ny-offline-link" onClick={onReset}>{tr("offline.resetApp")}</button>
    </footer>
  </main>;
}
