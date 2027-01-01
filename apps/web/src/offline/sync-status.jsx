// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { usePhone } from "../use-phone.js";
import { AppIcon } from "../app-icon.jsx";
import { Spinner } from "../ui/spinner.jsx";
import { tr, trKey } from "../i18n.js";
import { openNotificationTarget } from "../notification-center.jsx";
import { conflictChoices } from "./adapters.js";
import { pendingChanges } from "./offline-data.js";
import { pendingLabel, syncTime } from "./offline-home.jsx";
import "./sync-status.css";

// Header sync badge: offline, pending, synced or conflict; a click opens the details.
let client = null;
export function setSyncClient(value) { client = value; }

const EMPTY = { state: "synced", pending: 0, conflicts: 0, unconfirmed: 0, online: true, lastSyncAt: null, syncing: false };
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

const COLLECTION = { todos: trKey("common.task"), notes: trKey("common.note"), plugins: trKey("plugins.plugin") };
const REASON = {
  edit: trKey("misc.editedElsewhereWhileWereOffline"),
  "remote-edit": trKey("misc.deletedDeviceButEditedElsewhere"),
  "plugin-record": trKey("misc.editedElsewhereWhileWereOfflineMasculine"),
  "note-copy": trKey("misc.editedElsewhereVersionKeptCopy"),
};
const CHOICE = { mine: trKey("notes.keepMine"), theirs: trKey("misc.keepServersVersion"), both: trKey("misc.keepBoth") };

function reason(conflict) {
  if (conflict.kind === "deleted-remote") return conflict.collection === "notes" ? tr("offline.deletedNoLongerSharedElsewhere") : tr("offline.deletedElsewhereWhileWereEditing");
  if (conflict.kind === "note-copy" && conflict.passages) return tr("offline.samePassageWasEditedElsewhere");
  if (conflict.kind === "unconfirmed") return tr("offline.changeNotConfirmed");
  if (conflict.kind === "rejected") return conflict.message && !/^[a-z-]+$/.test(conflict.message) ? tr("offline.rejectedServer2", conflict.message) : tr("offline.rejectedServer");
  return tr(REASON[conflict.kind] || trKey("misc.editedElsewhereWhileWereOffline"));
}

function choiceLabel(conflict, choice) {
  if (conflict.kind === "rejected" || conflict.kind === "unconfirmed") return choice === "mine" ? tr("common.retry") : tr("offline.discardMyChange");
  if (conflict.collection === "notes" && conflict.kind === "deleted-remote") return choice === "both" ? tr("offline.keepMyCopy") : tr("offline.deleteMyCopy");
  return tr(CHOICE[choice]);
}

const short = (value) => { const text = typeof value === "string" ? value : value === null || value === undefined ? "—" : JSON.stringify(value); return text.length > 80 ? `${text.slice(0, 79)}…` : text || "—"; };
const FIELD = { text: "Text", title: "Title", body: "Content", status: "Status", priority: "Priority", startDate: "todos.startDate", dueDate: "misc.dueDateDeadline", dueTime: "todos.dueTime", tags: "Tags", folder: "Folder", name: "Name", color: "Color", enabled: "Shown" };

function conflictLabel({ conflicts, unconfirmed }) {
  const disputed = conflicts - unconfirmed;
  return [
    disputed > 0 && tr(disputed > 1 ? "{0} conflicts to resolve" : "{0} conflict to resolve", disputed),
    unconfirmed > 0 && tr(unconfirmed > 1 ? "offline.changesToCheck" : "offline.changeToCheck", unconfirmed),
  ].filter(Boolean).join(" · ");
}

function statusLabel(status) {
  if (status.state === "conflict") return conflictLabel(status);
  if (status.state === "offline") return status.pending ? tr(status.pending > 1 ? "Offline · {0} changes pending" : "Offline · {0} change pending", status.pending) : tr("common.offline");
  if (status.state === "syncing") return tr("common.syncing");
  if (status.state === "pending") return tr(status.pending > 1 ? "{0} changes pending" : "{0} change pending", status.pending);
  return tr("offline.synced");
}
// A change is usually saved in far less than a second: "pending" and "syncing" show only once they have lasted this long.
const LONG_SYNC_MS = 1000;
function useShownStatus(status) {
  const [shown, setShown] = useState(status);
  const isLate = status.state !== shown.state && (status.state === "pending" || status.state === "syncing");
  useEffect(() => {
    if (!isLate) { setShown(status); return undefined; }
    const timer = setTimeout(() => setShown(client.status()), LONG_SYNC_MS);
    return () => clearTimeout(timer);
  }, [isLate, isLate ? status.state : status]);
  return isLate ? shown : status;
}
const ICON = { offline: "cloud-off", pending: "refresh", conflict: "alert", synced: "cloud-check" };

function ConflictCard({ conflict, onDone }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const choose = async (choice) => {
    setBusy(choice); setError("");
    try { await client.resolve(conflict.id, choice); onDone?.(); }
    catch (failure) { setError(failure?.network ? tr("offline.availableOnceReconnectedNoyau") : failure?.message || tr("offline.failedPleaseTryAgain")); }
    finally { setBusy(""); }
  };
  const fields = Object.entries(conflict.fields || {}).filter(([field]) => FIELD[field]).slice(0, 2);
  const copyId = conflict.copyId && !String(conflict.copyId).startsWith("local-") ? conflict.copyId : null;
  return <li className="nys-card">
    <div className="nys-card-head"><span className="nys-kind">{tr(COLLECTION[conflict.collection] || "share.editNoun")}</span><strong>{conflict.title || tr("common.untitled")}</strong></div>
    <p>{reason(conflict)}</p>
    {fields.length > 0 && <dl className="nys-fields">{fields.map(([field, value]) => <div key={field}><dt>{tr(FIELD[field])}</dt><dd><span>{tr("common.you")}</span>{short(value.mine)}</dd><dd><span>{tr("common.server")}</span>{short(value.server)}</dd></div>)}</dl>}
    <div className="nys-actions">
      {conflictChoices(conflict).map((choice, index) => <button key={choice} type="button" className={`nyc-btn${index === 0 ? " nyc-btn-primary" : ""}`} disabled={Boolean(busy)} onClick={() => choose(choice)}>{busy === choice ? tr("offline.oneMoment") : choiceLabel(conflict, choice)}</button>)}
      {copyId && <button type="button" className="nys-link" onClick={() => openNotificationTarget(`/?view=notes&note=${encodeURIComponent(copyId)}`)}>{tr("offline.openCopy")}</button>}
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
  const shown = useShownStatus(status);
  if (!client) return null;
  const label = statusLabel(status);
  const count = shown.state === "conflict" ? shown.conflicts : shown.pending;
  const shownLabel = statusLabel(shown);
  const pending = open ? pendingChanges(client.engine.pending()) : [];
  const conflicts = open ? client.engine.conflicts() : [];
  const groups = [
    { title: "offline.resolve", hint: "offline.nothingLostChooseVersionKeep", items: conflicts.filter((conflict) => conflict.kind !== "unconfirmed") },
    { title: "offline.toCheck", hint: "offline.unconfirmedCheckRetryDiscard", items: conflicts.filter((conflict) => conflict.kind === "unconfirmed") },
  ].filter((group) => group.items.length);
  const syncNow = async () => { setBusy(true); try { await client.sync(); } catch { /* the displayed state is enough */ } finally { setBusy(false); } };
  const showText = !compact && !phone && (shown.state === "offline" || shown.state === "conflict");
  return <div className="nyc-anchor nys-anchor">
    <button ref={button} type="button" className={`ghost nys-button nys-${shown.state}${showText ? " nys-with-text" : ""}`} aria-label={tr("offline.sync", shownLabel)} title={shownLabel} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
      {shown.state === "syncing" ? <Spinner size={16}/> : <AppIcon name={ICON[shown.state] || "cloud"} size={16}/>}
      {showText && <span className="nys-text">{shown.state === "offline" ? tr("common.offline") : shown.conflicts === shown.unconfirmed ? tr("offline.toCheck") : tr("common.conflict")}</span>}
      {count > 0 && shown.state !== "syncing" && <b aria-hidden="true">{count > 99 ? "99+" : count}</b>}
    </button>
    {open && <>
      {phone && <div className="nyc-scrim" aria-hidden="true"/>}
      <div ref={panel} id={panelId} className={`nyc-panel nys-panel${phone ? " nyc-sheet" : ""}`} role="dialog" aria-label={tr("common.sync")}>
        {phone && <span className="nyc-grip" aria-hidden="true"/>}
        <header className="nys-head">
          <span className={`nys-dot nys-${status.state}`} aria-hidden="true"/>
          <div><strong>{label}</strong><small>{status.state === "offline" ? tr("offline.changesStayDeviceSentSoon") : status.lastSyncAt ? tr("offline.lastSync", syncTime(status.lastSyncAt)) : tr("offline.notesTasksCalendarStayAvailable")}</small></div>
          <button type="button" className="nyc-btn" disabled={busy || status.syncing || !status.online || !status.pending} onClick={syncNow}>{busy || status.syncing ? tr("common.sending") : tr("common.syncVerb")}</button>
        </header>
        <div className="nys-body">
          {groups.map(({ title, hint, items }) => <section key={title}><h3>{tr(title)}</h3><p className="nys-hint">{tr(hint)}</p><ul className="nys-list">{items.map((conflict) => <ConflictCard key={conflict.id} conflict={conflict}/>)}</ul></section>)}
          {pending.length > 0 && <section><h3>{tr("offline.waitingSent")}</h3><ul className="nys-pending">{pending.slice(0, 8).map((item) => <li key={item.id}><span>{pendingLabel(item)}</span>{item.at && <time>{syncTime(item.at)}</time>}</li>)}{pending.length > 8 && <li className="nys-more">{tr("offline.more", pending.length - 8)}</li>}</ul></section>}
          {!conflicts.length && !pending.length && <p className="nys-empty"><AppIcon name="cloud-check" size={18}/>{tr("offline.everythingUpDateDevice")}</p>}
        </div>
      </div>
    </>}
  </div>;
}
