// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { relativeDate, upcomingDate } from "./relative-date.js";
import { SwipeRow } from "./mobile/swipe-row.jsx";
import "./notification-center.css";
import { runTarget } from "./playbook-links.js";
import { AGENT_ASKS, dismissInboxItem, inboxSections, levelOf, readDismissed, supersededBy } from "./inbox-model.js";

const PHONE = "(max-width: 759px)";
const POLL = 30_000;

// On phone the sheet is portaled out of the header: a parent with a filter or transform would trap position: fixed.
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

// ----- This device's push state, published by the app (permission, enabled) -----

let pushState = { permission: "default", enable: null };
const pushListeners = new Set();
export function setPushState(next) {
  pushState = { ...pushState, ...next };
  for (const listener of pushListeners) listener();
}
export function usePushState() {
  return useSyncExternalStore((listener) => { pushListeners.add(listener); return () => pushListeners.delete(listener); }, () => pushState);
}

// ----- Shared feed: a single poll, however many bells are mounted -----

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
export const feedLoaded = () => feed.loaded;
export function useFeed(api) {
  const subscribe = useCallback((listener) => subscribeFeed(api, listener), [api]);
  return useSyncExternalStore(subscribe, () => feed.data);
}
export async function markRead(api, ids) {
  const before = feed.data;
  const wanted = ids ? new Set(ids) : null;
  const hit = (item) => !item.readAt && (!wanted || wanted.has(item.id));
  const items = before.items.map((item) => (hit(item) ? { ...item, readAt: Date.now() } : item));
  feed.data = { ...before, items, unread: wanted ? Math.max(0, before.unread - before.items.filter(hit).length) : 0 };
  emitFeed();
  try { const result = await api("/api/notifications/feed/read", { method: "POST", body: JSON.stringify(ids ? { ids } : {}) }); feed.data = { ...feed.data, unread: result.unread }; emitFeed(); }
  catch { feed.data = before; emitFeed(); }
}
export async function dismiss(api, id) {
  const before = feed.data;
  feed.data = { ...before, items: id ? before.items.filter((item) => item.id !== id) : before.items.filter((item) => !item.readAt) };
  emitFeed();
  try { const result = await api(`/api/notifications/feed${id ? `/${encodeURIComponent(id)}` : ""}`, { method: "DELETE" }); feed.data = { ...feed.data, unread: result.unread, total: feed.data.items.length }; emitFeed(); }
  catch { feed.data = before; emitFeed(); }
}

// ----- What agents ask right now (/api/inbox): one shared poll for every bell and badge -----

const asks = { api: null, items: [], listeners: new Set(), timer: null, tick: 0 };
function emitAsks() { asks.tick += 1; for (const listener of asks.listeners) listener(); }
function refreshAsks() {
  if (!asks.api || document.visibilityState === "hidden") return;
  asks.api("/api/inbox").then((value) => { asks.items = value.items || []; emitAsks(); }).catch(() => {});
}
function subscribeAsks(api, listener) {
  asks.api = api;
  asks.listeners.add(listener);
  if (asks.listeners.size === 1) {
    asks.timer = setInterval(refreshAsks, 20_000);
    window.addEventListener("noyau:inbox-refresh", refreshAsks);
    window.addEventListener("noyau:inbox-seen", emitAsks);
    document.addEventListener("visibilitychange", refreshAsks);
    refreshAsks();
  }
  return () => {
    asks.listeners.delete(listener);
    if (asks.listeners.size) return;
    clearInterval(asks.timer);
    window.removeEventListener("noyau:inbox-refresh", refreshAsks);
    window.removeEventListener("noyau:inbox-seen", emitAsks);
    document.removeEventListener("visibilitychange", refreshAsks);
  };
}

// The merged inbox: { needs, recent, unreadRecent }.
export function useInboxSections(api) {
  const data = useFeed(api);
  const subscribe = useCallback((listener) => subscribeAsks(api, listener), [api]);
  const tick = useSyncExternalStore(subscribe, () => asks.tick);
  return useMemo(() => inboxSections({ agents: asks.items, feed: data.items, dismissed: readDismissed() }), [data, tick]);
}

// Opens a notification target in the already loaded app (view + item).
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
  window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: params.get("view") || (session ? null : "dashboard"), session, ...runTarget(params) } }));
}

const KIND_ICON = { reminder: "bell", todo: "task", note: "note", share: "people" };
export const toastIcon = (item) => (item.kind === "reminder" ? (item.target?.kind === "todo" ? "task" : "note") : KIND_ICON[item.kind] || "info");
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

// ----- Inbox: the header bell -----

const sessionUrl = (sessionId) => `/?session=${encodeURIComponent(sessionId)}`;
const AGENT_STATE = { waiting: "inbox.waitingForYou", done: "inbox.finished", review: "inbox.projectReview" };

// One row: what happened and who it is from, one action (open), and a way to clear it.
function InboxRow({ entry, onOpen, onClear }) {
  const { item, source } = entry;
  const agent = source === "agent";
  const ask = agent ? AGENT_ASKS[item.kind] : null;
  const state = !agent && item.target?.kind === "session" ? (item.target.ask === "question" ? "inbox.asksYou" : AGENT_STATE[item.target.state]) : null;
  const label = ask ? tr(ask.label) : state ? tr(state) : null;
  const body = agent ? item.text : item.target?.excerpt || item.body;
  const urgent = agent || (!item.readAt && levelOf(item) !== "info");
  const at = agent ? (item.at ? Date.parse(item.at) : null) : item.at;
  return (
    <SwipeRow role="listitem" className="nyc-swipe" trailing={{ label: tr("common.remove"), icon: "close", tone: "danger", dismiss: true, onAction: onClear }}>
      <div className={`nyc-item${!agent && item.readAt ? "" : " nyc-item-unread"}${urgent ? " nyc-item-urgent" : ""}`}>
        <button type="button" className="nyc-item-main" onClick={onOpen}>
          <span className={`nyc-kind nyc-kind-${agent ? "ask" : item.kind}${!agent && levelOf(item) === "alert" ? " nyc-kind-alert" : ""}`}><AppIcon name={ask ? ask.icon : toastIcon(item)} size={14}/></span>
          <span className="nyc-item-text"><b><span>{agent ? item.name : item.title}</span>{label && <em>{label}</em>}</b>{body && <small>{body}</small>}</span>
          {Number.isFinite(at) && <time dateTime={new Date(at).toISOString()}>{relativeDate(at)}</time>}
        </button>
        <div className="nyc-item-actions"><button type="button" className="nyc-icon" aria-label={tr("common.remove")} title={tr("common.remove")} onClick={onClear}><AppIcon name="close" size={14}/></button></div>
      </div>
    </SwipeRow>
  );
}

// listen: this bell also opens on "noyau:open-inbox" (the agent view's phone menu has no bell of its own).
export function NotificationBell({ api, listen = false }) {
  const { needs, recent, unreadRecent } = useInboxSections(api);
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("inbox");
  const [upcoming, setUpcoming] = useState(null);
  const button = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const close = useCallback((focus) => { setOpen(false); if (focus) button.current?.focus(); }, []);
  const refs = useMemo(() => [button, panel], []);
  useDismiss(open, close, refs);
  useEffect(() => { if (open) { refreshFeed(); refreshAsks(); setTimeout(() => panel.current?.querySelector("[data-autofocus]")?.focus(), 0); } }, [open]);
  useEffect(() => {
    if (!listen) return undefined;
    const show = () => { setTab("inbox"); setOpen(true); };
    window.addEventListener("noyau:open-inbox", show);
    return () => window.removeEventListener("noyau:open-inbox", show);
  }, [listen]);
  useEffect(() => {
    if (!open || tab !== "upcoming") return;
    api("/api/reminders").then((value) => setUpcoming(value.reminders || [])).catch(() => setUpcoming([]));
  }, [api, open, tab]);
  const removeReminder = async (id) => {
    setUpcoming((list) => list.filter((item) => item.id !== id));
    try { await api(`/api/reminders/${encodeURIComponent(id)}`, { method: "DELETE" }); window.dispatchEvent(new CustomEvent("noyau:reminders-changed")); }
    catch { api("/api/reminders").then((value) => setUpcoming(value.reminders || [])).catch(() => {}); }
  };
  // Clearing an agent clears it whole: its own feed entries would otherwise resurface under "Recent".
  const clear = (entry) => {
    if (entry.source !== "agent") return dismiss(api, entry.item.id);
    dismissInboxItem(entry.item);
    for (const item of feed.data.items) if (supersededBy(item) === entry.item.sessionId) dismiss(api, item.id);
  };
  // Opening an entry handles it: a feed entry leaves the inbox; an agent's ask leaves once it is answered.
  const go = (entry) => {
    close(false);
    if (entry.source === "agent") { openNotificationTarget(sessionUrl(entry.item.sessionId)); return; }
    dismiss(api, entry.item.id);
    openNotificationTarget(entry.item.url);
  };
  // Read entries are only ever in "recent": marking these read then dropping the read ones clears just this list.
  const clearRecent = async () => { await markRead(api, recent.map((entry) => entry.item.id)); await dismiss(api, null); };
  const count = needs.length;
  const label = count ? tr("inbox.needYou", count) : tr("inbox.title");
  const list = (entries) => entries.map((entry) => <InboxRow key={entry.key} entry={entry} onOpen={() => go(entry)} onClear={() => clear(entry)}/>);
  return (
    <div className="nyc-anchor">
      <button ref={button} type="button" className={`ghost nyc-bell${count ? " nyc-bell-unread" : unreadRecent ? " nyc-bell-dot" : ""}`} aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
        <AppIcon name="bell" size={17}/>{count > 0 ? <b aria-hidden="true">{count > 99 ? "99+" : count}</b> : unreadRecent > 0 && <i aria-hidden="true"/>}
      </button>
      {open && layer(phone, <>
        {phone && <div className="nyc-scrim" aria-hidden="true"/>}
        <div ref={panel} id={panelId} className={`nyc-panel${phone ? " nyc-sheet" : ""}`} role="dialog" aria-label={tr("inbox.title")}>
          {phone && <span className="nyc-grip" aria-hidden="true"/>}
          <header className="nyc-head">
            <div className="nyc-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "inbox"} data-autofocus={tab === "inbox" ? "" : undefined} onClick={() => setTab("inbox")}>{tr("inbox.title")}{count > 0 && <span className="nyc-count">{count}</span>}</button>
              <button type="button" role="tab" aria-selected={tab === "upcoming"} onClick={() => setTab("upcoming")}>{tr("notification.upcoming")}</button>
            </div>
            {phone && <button type="button" className="nyc-icon" aria-label={tr("common.close")} onClick={() => close(true)}><AppIcon name="close" size={15}/></button>}
          </header>
          <PushInvite compact={phone}/>
          {tab === "inbox" ? <div className="nyc-list" role="list">
            {!feed.loaded ? <p className="nyc-empty">{tr("common.loading")}</p> : !needs.length && !recent.length ? <div className="nyc-empty"><AppIcon name="check" size={22}/><p>{tr("inbox.allClear")}</p><small>{tr("inbox.allClearHint")}</small></div> : <>
              {needs.length > 0 && <><h3 className="nyc-section">{tr("inbox.needsYou")}</h3>{list(needs)}</>}
              {recent.length > 0 && <><h3 className="nyc-section">{tr("inbox.recent")}<button type="button" className="nyc-link nyc-clear" onClick={clearRecent}>{tr("inbox.clearRecent")}</button></h3>{list(recent)}</>}
            </>}
          </div> : <div className="nyc-list" role="list">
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

// ----- Reminder on a note or task -----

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

// open/onOpenChange: opening controlled from outside (notes "•••" menu on phone); hideButton hides the bell.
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
