// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { relativeDate, upcomingDate } from "./relative-date.js";
import { SwipeRow } from "./mobile/swipe-row.jsx";
import "./notification-center.css";

const PHONE = "(max-width: 759px)";
const POLL = 30_000;

// Sur téléphone, la feuille sort de l'en-tête : un parent avec filtre ou transformation piégerait position: fixed.
const layer = (phone, node) => (phone ? createPortal(<div className="nyc-layer">{node}</div>, document.body) : node);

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

// ----- État du push de cet appareil, publié par l'app (permission, activation) -----

let pushState = { permission: "default", enable: null };
const pushListeners = new Set();
export function setPushState(next) {
  pushState = { ...pushState, ...next };
  for (const listener of pushListeners) listener();
}
function usePushState() {
  return useSyncExternalStore((listener) => { pushListeners.add(listener); return () => pushListeners.delete(listener); }, () => pushState);
}

// ----- Fil partagé : un seul sondage, quel que soit le nombre de cloches montées -----

const feed = { api: null, data: { items: [], unread: 0, total: 0 }, loaded: false, listeners: new Set(), timer: null, inflight: null };
function emitFeed() { for (const listener of feed.listeners) listener(); }
export function refreshFeed() {
  if (!feed.api) return Promise.resolve();
  if (feed.inflight) return feed.inflight;
  feed.inflight = feed.api("/api/notifications/feed?limit=60")
    .then((value) => { feed.data = { items: value.items || [], unread: value.unread || 0, total: value.total || 0 }; feed.loaded = true; emitFeed(); })
    .catch(() => {})
    .finally(() => { feed.inflight = null; });
  return feed.inflight;
}
function subscribeFeed(api, listener) {
  feed.api = api;
  feed.listeners.add(listener);
  if (feed.listeners.size === 1) {
    const onFocus = () => { if (document.visibilityState === "visible") refreshFeed(); };
    feed.timer = setInterval(onFocus, POLL);
    feed.onFocus = onFocus;
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("noyau:feed-refresh", refreshFeed);
    refreshFeed();
  } else if (!feed.loaded) refreshFeed();
  return () => {
    feed.listeners.delete(listener);
    if (feed.listeners.size) return;
    clearInterval(feed.timer);
    window.removeEventListener("focus", feed.onFocus);
    document.removeEventListener("visibilitychange", feed.onFocus);
    window.removeEventListener("noyau:feed-refresh", refreshFeed);
  };
}
function useFeed(api) {
  const subscribe = useCallback((listener) => subscribeFeed(api, listener), [api]);
  return useSyncExternalStore(subscribe, () => feed.data);
}
async function markRead(api, ids) {
  const before = feed.data;
  const wanted = ids ? new Set(ids) : null;
  const hit = (item) => !item.readAt && (!wanted || wanted.has(item.id));
  const items = before.items.map((item) => (hit(item) ? { ...item, readAt: Date.now() } : item));
  feed.data = { ...before, items, unread: wanted ? Math.max(0, before.unread - before.items.filter(hit).length) : 0 };
  emitFeed();
  try { const result = await api("/api/notifications/feed/read", { method: "POST", body: JSON.stringify(ids ? { ids } : {}) }); feed.data = { ...feed.data, unread: result.unread }; emitFeed(); }
  catch { feed.data = before; emitFeed(); }
}
async function dismiss(api, id) {
  const before = feed.data;
  feed.data = { ...before, items: id ? before.items.filter((item) => item.id !== id) : before.items.filter((item) => !item.readAt) };
  emitFeed();
  try { const result = await api(`/api/notifications/feed${id ? `/${encodeURIComponent(id)}` : ""}`, { method: "DELETE" }); feed.data = { ...feed.data, unread: result.unread, total: feed.data.items.length }; emitFeed(); }
  catch { feed.data = before; emitFeed(); }
}

// Ouvre la cible d'une notification dans l'app déjà chargée (vue + élément).
export function openNotificationTarget(url) {
  if (!url) return;
  let target;
  try { target = new URL(url, location.origin); } catch { return; }
  if (target.origin !== location.origin) return;
  const params = target.searchParams;
  const note = params.get("note");
  const todo = params.get("todo");
  const session = params.get("session");
  const share = params.get("share");
  if (share) { try { sessionStorage.setItem("noyau:open-share", share); } catch {} window.dispatchEvent(new CustomEvent("noyau:open-share", { detail: { key: share } })); }
  if (note) { window.dispatchEvent(new CustomEvent("noyau:navigate-note", { detail: { id: note } })); return; }
  if (todo) { window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: todo } })); return; }
  window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: params.get("view") || (session ? null : "dashboard"), session } }));
}

const KIND_ICON = { reminder: "bell", todo: "task", note: "note", share: "people" };
const iconFor = (item) => (item.kind === "reminder" ? (item.target?.kind === "todo" ? "task" : "note") : KIND_ICON[item.kind] || "info");
const REPEAT_LABEL = () => ({ none: tr("notification.once"), daily: tr("common.everyDay"), weekdays: tr("notification.weekdays"), weekly: tr("common.everyWeek"), monthly: tr("notification.everyMonth") });

function PushInvite({ compact = false }) {
  const { permission, enable } = usePushState();
  const [busy, setBusy] = useState(false);
  if (permission === "active") return null;
  if (permission === "denied" || permission === "insecure") return <p className="nyc-push nyc-push-muted"><AppIcon name="info" size={14}/><span>{permission === "denied" ? tr("notification.notificationsBlockedSiteBrowser") : tr("notification.alertsOutsideNoyauRequireHttps")}</span></p>;
  if (!enable) return null;
  return (
    <div className={`nyc-push${compact ? " nyc-push-compact" : ""}`}>
      <AppIcon name="bell" size={15}/>
      <span><b>{tr("notification.getRemindersDevice")}</b>{!compact && <small>{tr("notification.evenWhenNoyauClosedCan")}</small>}</span>
      <button type="button" className="nyc-btn nyc-btn-primary" disabled={busy} onClick={async () => { setBusy(true); try { await enable(); } finally { setBusy(false); } }}>{busy ? tr("common.enabling") : tr("common.enable")}</button>
    </div>
  );
}

function useDismiss(open, close, refs) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === "Escape") { event.stopPropagation(); close(true); } };
    const onDown = (event) => { if (!refs.some((ref) => ref.current?.contains(event.target))) close(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open, close, refs]);
}

// ----- Cloche de l'en-tête -----

export function NotificationBell({ api }) {
  const data = useFeed(api);
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("feed");
  const [upcoming, setUpcoming] = useState(null);
  const button = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const close = useCallback((focus) => { setOpen(false); if (focus) button.current?.focus(); }, []);
  const refs = useMemo(() => [button, panel], []);
  useDismiss(open, close, refs);
  useEffect(() => { if (open) { refreshFeed(); setTimeout(() => panel.current?.querySelector("[data-autofocus]")?.focus(), 0); } }, [open]);
  useEffect(() => {
    if (!open || tab !== "upcoming") return;
    api("/api/reminders").then((value) => setUpcoming(value.reminders || [])).catch(() => setUpcoming([]));
  }, [api, open, tab]);
  const removeReminder = async (id) => {
    setUpcoming((list) => list.filter((item) => item.id !== id));
    try { await api(`/api/reminders/${encodeURIComponent(id)}`, { method: "DELETE" }); window.dispatchEvent(new CustomEvent("noyau:reminders-changed")); }
    catch { api("/api/reminders").then((value) => setUpcoming(value.reminders || [])).catch(() => {}); }
  };
  const go = (item) => {
    if (!item.readAt) markRead(api, [item.id]);
    close(false);
    openNotificationTarget(item.url);
  };
  const label = data.unread ? tr("notification.notificationsUnread", data.unread) : tr("common.notifications");
  return (
    <div className="nyc-anchor">
      <button ref={button} type="button" className={`ghost nyc-bell${data.unread ? " nyc-bell-unread" : ""}`} aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
        <AppIcon name="bell" size={17}/>{data.unread > 0 && <b aria-hidden="true">{data.unread > 99 ? "99+" : data.unread}</b>}
      </button>
      {open && layer(phone, <>
        {phone && <div className="nyc-scrim" aria-hidden="true"/>}
        <div ref={panel} id={panelId} className={`nyc-panel${phone ? " nyc-sheet" : ""}`} role="dialog" aria-label={tr("common.notifications")}>
          {phone && <span className="nyc-grip" aria-hidden="true"/>}
          <header className="nyc-head">
            <div className="nyc-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "feed"} data-autofocus={tab === "feed" ? "" : undefined} onClick={() => setTab("feed")}>{tr("common.notifications")}{data.unread > 0 && <span className="nyc-count">{data.unread}</span>}</button>
              <button type="button" role="tab" aria-selected={tab === "upcoming"} onClick={() => setTab("upcoming")}>{tr("notification.upcoming")}</button>
            </div>
            {tab === "feed" && data.unread > 0 && <button type="button" className="nyc-icon" aria-label={tr("common.markAllRead")} title={tr("common.markAllRead")} onClick={() => markRead(api, null)}><AppIcon name="check" size={15}/></button>}
            {phone && <button type="button" className="nyc-icon" aria-label={tr("common.close")} onClick={() => close(true)}><AppIcon name="close" size={15}/></button>}
          </header>
          <PushInvite compact={phone}/>
          {tab === "feed" ? <><div className="nyc-list" role="list">
            {!feed.loaded ? <p className="nyc-empty">{tr("common.loading")}</p> : data.items.length === 0 ? <div className="nyc-empty"><AppIcon name="bell" size={22}/><p>{tr("notification.nothingNew")}</p><small>{tr("notification.remindersNotesTasksShowUp")}</small></div>
              : data.items.map((item) => (
                <SwipeRow key={item.id} role="listitem" className="nyc-swipe"
                  trailing={item.readAt
                    ? { label: tr("common.remove"), icon: "close", tone: "danger", dismiss: true, onAction: () => dismiss(api, item.id) }
                    : { label: tr("common.markRead"), icon: "check", tone: "accent", onAction: () => markRead(api, [item.id]) }}>
                <div className={`nyc-item${item.readAt ? "" : " nyc-item-unread"}`}>
                  <button type="button" className="nyc-item-main" onClick={() => go(item)}>
                    <span className={`nyc-kind nyc-kind-${item.kind}`}><AppIcon name={iconFor(item)} size={14}/></span>
                    <span className="nyc-item-text"><b>{item.title}</b>{item.body && <small>{item.body}</small>}</span>
                    <time dateTime={new Date(item.at).toISOString()}>{relativeDate(item.at)}</time>
                  </button>
                  <div className="nyc-item-actions">
                    {!item.readAt && <button type="button" className="nyc-icon" aria-label={tr("common.markRead")} title={tr("common.markRead")} onClick={() => markRead(api, [item.id])}><AppIcon name="check" size={14}/></button>}
                    <button type="button" className="nyc-icon" aria-label={tr("common.remove")} title={tr("common.remove")} onClick={() => dismiss(api, item.id)}><AppIcon name="close" size={14}/></button>
                  </div>
                </div>
                </SwipeRow>
              ))}
          </div>
          {/* Outside the scroll area: reachable without scrolling past every notification. */}
          {feed.loaded && data.items.some((item) => item.readAt) && <footer className="nyc-foot"><button type="button" className="nyc-link nyc-clear" onClick={() => dismiss(api, null)}>{tr("notification.clearReadNotifications")}</button></footer>}</> : <div className="nyc-list" role="list">
            {upcoming === null ? <p className="nyc-empty">{tr("common.loading")}</p> : upcoming.length === 0 ? <div className="nyc-empty"><AppIcon name="clock" size={22}/><p>{tr("notification.noRemindersScheduled")}</p><small>{tr("notification.addOneNoteBell")}</small></div>
              : upcoming.map((item) => (
                <div key={item.id} role="listitem" className="nyc-item">
                  <button type="button" className="nyc-item-main" onClick={() => { close(false); openNotificationTarget(item.target.kind === "note" ? `/?view=notes&note=${item.target.id}` : `/?view=todos&todo=${item.target.id}`); }}>
                    <span className="nyc-kind"><AppIcon name={item.target.kind === "todo" ? "task" : "note"} size={14}/></span>
                    <span className="nyc-item-text"><b>{item.title || item.label || tr("common.untitled")}</b><small>{upcomingDate(item.at)}{item.repeat !== "none" && ` · ${REPEAT_LABEL()[item.repeat]}`}</small></span>
                  </button>
                  <div className="nyc-item-actions nyc-item-actions-on"><button type="button" className="nyc-icon" aria-label={tr("notification.deleteReminder")} title={tr("notification.deleteReminder")} onClick={() => removeReminder(item.id)}><AppIcon name="trash" size={14}/></button></div>
                </div>
              ))}
          </div>}
        </div>
      </>)}
    </div>
  );
}

// ----- Toast in-app : seulement quand le push système n'arrive pas sur cet appareil -----

const TOAST_MS = { waiting: 16_000, default: 9_000 };
const sessionOf = (item) => {
  if (item.target?.kind === "session") return item.target.id;
  try { return new URL(item.url || "", location.origin).searchParams.get("session"); } catch { return null; }
};
// Ton du toast : l'agent qui attend passe devant, le reste reprend la couleur de son état.
export function toastTone(item) {
  if (item.kind === "agent") return item.target?.state === "waiting" ? "waiting" : item.target?.state === "done" ? "done" : "agent";
  if (item.kind === "reminder") return "reminder";
  if (item.kind === "share") return "share";
  return "info";
}

function Toast({ item, session, project, renderProjectIcon, renderAgentIcon, onOpenAgent, onDrop, api }) {
  const tone = toastTone(item);
  const open = (reply) => {
    onDrop(item.id);
    markRead(api, [item.id]);
    if (session && onOpenAgent) {
      onOpenAgent(session.id);
      if (reply) setTimeout(() => document.querySelector('form[data-tour="composer"] textarea')?.focus(), 450);
    } else openNotificationTarget(item.url);
  };
  const state = tone === "waiting" ? tr("native.waiting") : tone === "done" ? tr("native.doneFinished") : tone === "reminder" ? tr("notification.reminder") : null;
  const title = session?.name || item.title;
  // Le texte générique des alertes d'agent répète le nom et l'état : il ne reste utile que sans agent connu.
  const body = session && item.kind === "agent" ? "" : item.body;
  const visual = session ? renderAgentIcon?.(session) : null;
  // Agent named after its project: the eyebrow would only repeat the title.
  const projectName = project && project.name !== title ? project.name : null;
  // Nothing beyond name and state: the action sits beside them, two lines instead of three.
  const compact = !body;
  return (
    <div className={`nyc-toast tone-${tone}${compact ? " is-compact" : ""}`} role={tone === "waiting" ? "alert" : "status"}>
      <span className="nyc-toast-visual" aria-hidden="true">
        {project && renderProjectIcon ? renderProjectIcon(project) : visual || <span className={`nyc-kind nyc-kind-${item.kind}`}><AppIcon name={iconFor(item)} size={16}/></span>}
        {(project || visual) && <i className="nyc-toast-dot" />}
      </span>
      <span className="nyc-toast-main">
        <span className="nyc-toast-eyebrow">
          {projectName && <span className="nyc-toast-project">{projectName}</span>}
          {state && <span className="nyc-toast-state">{state}</span>}
        </span>
        <b className="nyc-toast-title">{title}</b>
        {body && <small className="nyc-toast-body">{body}</small>}
        {(session || item.url) && (
          <span className="nyc-toast-actions">
            {tone === "waiting"
              ? <button type="button" className="nyc-toast-primary" onClick={() => open(true)}><AppIcon name="chat" size={13}/>{tr("common.reply")}</button>
              : <button type="button" className="nyc-toast-primary" onClick={() => open(false)}>{tr("common.open")}</button>}
          </span>
        )}
      </span>
      <button type="button" className="nyc-toast-close" aria-label={tr("common.close")} onClick={() => onDrop(item.id)}><AppIcon name="close" size={14}/></button>
      <i className="nyc-toast-timer" style={{ animationDuration: `${TOAST_MS[tone] || TOAST_MS.default}ms` }} onAnimationEnd={() => onDrop(item.id)} aria-hidden="true" />
    </div>
  );
}

export function NotificationToasts({ api, sessions = [], projects = [], renderProjectIcon, renderAgentIcon, onOpenAgent }) {
  const data = useFeed(api);
  const { permission } = usePushState();
  const seen = useRef(null);
  const [toasts, setToasts] = useState([]);
  useEffect(() => {
    if (!feed.loaded) return;
    const unread = data.items.filter((item) => !item.readAt);
    if (seen.current === null) { seen.current = new Set(data.items.map((item) => item.id)); return; }
    const fresh = unread.filter((item) => !seen.current.has(item.id) && Date.now() - item.at < 10 * 60_000);
    for (const item of data.items) seen.current.add(item.id);
    if (!fresh.length || permission === "active") return;
    setToasts((list) => [...fresh.slice(0, 3), ...list].slice(0, 3));
  }, [data, permission]);
  const drop = useCallback((id) => setToasts((list) => list.filter((item) => item.id !== id)), []);
  if (!toasts.length) return null;
  return (
    <div className="nyc-toasts" role="region" aria-label={tr("common.notifications")} aria-live="polite">
      {toasts.map((item) => {
        const id = sessionOf(item);
        const session = id ? sessions.find((entry) => entry.id === id) || null : null;
        const project = session?.projectId ? projects.find((entry) => entry.id === session.projectId) || null : null;
        return <Toast key={item.id} item={item} session={session} project={project} renderProjectIcon={renderProjectIcon} renderAgentIcon={renderAgentIcon} onOpenAgent={onOpenAgent} onDrop={drop} api={api} />;
      })}
    </div>
  );
}

// ----- Rappel sur une note ou une tâche -----

const pad = (value) => String(value).padStart(2, "0");
const toLocalInput = (at) => { const date = new Date(at); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; };
const at = (days, hour, minute = 0, now = new Date()) => { const date = new Date(now); date.setDate(date.getDate() + days); date.setHours(hour, minute, 0, 0); return date.getTime(); };

export function reminderPresets(now = new Date()) {
  const inHour = new Date(now.getTime() + 60 * 60_000); inHour.setSeconds(0, 0);
  if (inHour.getMinutes() % 5) inHour.setMinutes(inHour.getMinutes() + 5 - (inHour.getMinutes() % 5));
  const list = [{ id: "hour", label: tr("notification.1Hour"), at: inHour.getTime() }];
  if (now.getHours() < 17) list.push({ id: "evening", label: tr("notification.evening"), at: at(0, 18, 0, now) });
  list.push({ id: "tomorrow", label: tr("notification.tomorrowMorning"), at: at(1, 9, 0, now) });
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  if (toMonday > 1) list.push({ id: "monday", label: tr("notification.mondayMorning"), at: at(toMonday, 9, 0, now) });
  return list;
}

// open/onOpenChange : ouverture pilotée de l'extérieur (menu « ••• » des notes au téléphone) ; hideButton masque la cloche.
export function ReminderButton({ api, kind, id, title, remindAt, className = "", onChange, open: openProp, onOpenChange, hideButton = false }) {
  const phone = usePhone();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback((value) => { const next = typeof value === "function" ? value(open) : value; if (onOpenChange) onOpenChange(next); else setOpenState(next); }, [open, onOpenChange]);
  const [list, setList] = useState(null);
  const [when, setWhen] = useState("");
  const [repeat, setRepeat] = useState("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const button = useRef(null);
  const panel = useRef(null);
  const close = useCallback((focus) => { setOpen(false); if (focus) button.current?.focus(); }, [setOpen]);
  const refs = useMemo(() => [button, panel], []);
  useDismiss(open, close, refs);
  const presets = useMemo(() => (open ? reminderPresets() : []), [open]);
  const load = useCallback(() => api(`/api/reminders?kind=${kind}&id=${encodeURIComponent(id)}`).then((value) => { setList(value.reminders || []); return value.reminders || []; }).catch(() => { setList([]); return []; }), [api, kind, id]);
  useEffect(() => { if (!open) return; setList(null); setError(""); setRepeat("none"); setWhen(toLocalInput(presets.find((preset) => preset.id === "tomorrow")?.at || Date.now() + 3_600_000)); load(); }, [open, load, presets]);
  const changed = (items) => { onChange?.(items.length ? Math.min(...items.map((item) => item.at)) : null); window.dispatchEvent(new CustomEvent("noyau:reminders-changed")); };
  const submit = async (event) => {
    event.preventDefault();
    const stamp = Date.parse(when);
    if (!Number.isFinite(stamp)) { setError(tr("notification.pickDateTime")); return; }
    setBusy(true); setError("");
    try {
      await api("/api/reminders", { method: "POST", body: JSON.stringify({ target: { kind, id }, at: new Date(stamp).toISOString(), repeat }) });
      changed(await load());
    } catch (failure) { setError(tr(failure.body?.error || failure.message || "Reminder not saved.")); }
    finally { setBusy(false); }
  };
  const remove = async (reminderId) => {
    try { await api(`/api/reminders/${encodeURIComponent(reminderId)}`, { method: "DELETE" }); changed(await load()); }
    catch (failure) { setError(tr(failure.body?.error || failure.message)); }
  };
  const active = Boolean(remindAt);
  const label = active ? tr("common.reminder", upcomingDate(remindAt)) : tr("common.addReminder");
  const repeats = REPEAT_LABEL();
  return (
    <div className="nyc-anchor">
      {!hideButton && <button ref={button} type="button" className={`${className} nyc-remind${active ? " nyc-remind-on" : ""}`} aria-label={label} title={label} aria-expanded={open} aria-pressed={active} onClick={() => setOpen((value) => !value)}>
        <AppIcon name="bell" size={15}/>{active && !phone && <span>{upcomingDate(remindAt)}</span>}
      </button>}
      {open && layer(phone, <>
        {phone && <div className="nyc-scrim" aria-hidden="true"/>}
        <form ref={panel} className={`nyc-panel nyc-remind-panel${phone ? " nyc-sheet" : ""}`} role="dialog" aria-label={tr("notification.reminder")} onSubmit={submit}>
          {phone && <span className="nyc-grip" aria-hidden="true"/>}
          <header className="nyc-remind-head"><b>{tr("notification.reminder")}</b><small>{title || tr("common.untitled")}</small></header>
          {list?.length > 0 && <ul className="nyc-remind-list">
            {list.map((item) => <li key={item.id}><AppIcon name="clock" size={13}/><span>{upcomingDate(item.at)}{item.repeat !== "none" && <em> · {repeats[item.repeat]}</em>}</span><button type="button" className="nyc-icon" aria-label={tr("notification.deleteReminder")} title={tr("notification.deleteReminder")} onClick={() => remove(item.id)}><AppIcon name="close" size={13}/></button></li>)}
          </ul>}
          <div className="nyc-presets" role="group" aria-label={tr("common.shortcuts")}>
            {presets.map((preset) => { const value = toLocalInput(preset.at); return <button type="button" key={preset.id} aria-pressed={when === value} onClick={() => setWhen(value)}><b>{preset.label}</b><small>{upcomingDate(preset.at)}</small></button>; })}
          </div>
          <div className="nyc-remind-fields">
            <label><span>{tr("common.when")}</span><input type="datetime-local" value={when} min={toLocalInput(Date.now())} onChange={(event) => setWhen(event.target.value)} required/></label>
            <label><span>{tr("notification.repeat")}</span><select value={repeat} onChange={(event) => setRepeat(event.target.value)}>{Object.entries(repeats).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
          </div>
          {error && <p className="nyc-error" role="alert">{error}</p>}
          <PushInvite compact/>
          <footer className="nyc-remind-foot">
            <button type="button" className="nyc-btn" onClick={() => close(true)}>{tr("common.close")}</button>
            <button type="submit" className="nyc-btn nyc-btn-primary" disabled={busy}>{busy ? tr("common.saving") : tr("notification.schedule")}</button>
          </footer>
        </form>
      </>)}
    </div>
  );
}
