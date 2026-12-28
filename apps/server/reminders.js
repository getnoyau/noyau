// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";

const REPEATS = ["none", "daily", "weekdays", "weekly", "monthly"];
const KINDS = ["note", "todo"];
const MAX_REMINDERS = 500;
const MAX_FEED = 200;
// The inbox's "recent" part clears itself: read items after a day, everything after a week.
const FEED_DAYS = 7;
const READ_HOURS = 24;
// action: the founder must do something; alert: a real failure; info: a result, shown in-app only, never pushed.
export const LEVELS = ["action", "alert", "info"];
const MAX_TEXT = 300;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const text = (value, max = MAX_TEXT) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function parseWhen(value) {
  const at = typeof value === "number" ? value : Date.parse(String(value || ""));
  return Number.isFinite(at) ? Math.round(at) : null;
}

const daysIn = (year, month) => new Date(year, month + 1, 0).getDate();

// Next occurrence in the server's local time; a monthly reminder on the 31st falls on the last day of short months.
export function advance(at, repeat, anchorDay = new Date(at).getDate()) {
  const date = new Date(at);
  if (repeat === "daily") date.setDate(date.getDate() + 1);
  else if (repeat === "weekly") date.setDate(date.getDate() + 7);
  else if (repeat === "weekdays") { do date.setDate(date.getDate() + 1); while (date.getDay() === 0 || date.getDay() === 6); }
  else if (repeat === "monthly") {
    const year = date.getFullYear() + (date.getMonth() === 11 ? 1 : 0);
    const month = (date.getMonth() + 1) % 12;
    date.setFullYear(year, month, Math.min(anchorDay, daysIn(year, month)));
  } else return null;
  return date.getTime();
}

// After an absence (server off), missed occurrences are not all replayed: a single alert, then the next upcoming one.
export function nextAfter(at, repeat, now, anchorDay) {
  let next = at;
  for (let guard = 0; next !== null && next <= now && guard < 20_000; guard += 1) next = advance(next, repeat, anchorDay);
  return next;
}

export class RemindersService {
  constructor({ dir, file, feedFile, now = () => Date.now(), resolveTarget = async () => null, deliver = async () => 0, log = console }) {
    this.reminders = new SessionStore(file || `${dir}/reminders.json`);
    this.feedStore = new SessionStore(feedFile || `${dir}/notification-feed.json`);
    this.now = now;
    this.resolveTarget = resolveTarget;
    this.deliver = deliver;
    this.log = log;
    this.timer = null;
    this.running = false;
    this.listeners = new Set();
  }

  async load() {
    await Promise.all([this.reminders.load(), this.feedStore.load()]);
    await this.pruneFeed();
  }

  start(interval = 30_000) {
    this.stop();
    this.timer = setInterval(() => { this.tick().catch((error) => this.log.error?.(`Rappels : ${error.message}`)); }, interval);
    this.timer.unref?.();
    setTimeout(() => { this.tick().catch(() => {}); }, 3_000).unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  onChange(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  emit(profileId) { for (const listener of this.listeners) { try { listener(profileId); } catch { /* faulty listener ignored */ } } }

  // ----- Rappels -----

  view(reminder) {
    const { profileId, anchorDay, ...rest } = reminder;
    return rest;
  }

  mine(profileId) { return Object.values(this.reminders.all()).filter((reminder) => reminder.profileId === profileId); }

  list(profileId, { kind, id } = {}) {
    return this.mine(profileId)
      .filter((reminder) => (!kind || reminder.target.kind === kind) && (!id || reminder.target.id === id))
      .sort((a, b) => a.at - b.at)
      .map((reminder) => this.view(reminder));
  }

  // Next reminder of an item, to display it on the note or task.
  nextFor(profileId, kind, id) {
    let best = null;
    for (const reminder of Object.values(this.reminders.all())) if (reminder.profileId === profileId && reminder.target.kind === kind && reminder.target.id === id && (best === null || reminder.at < best)) best = reminder.at;
    return best;
  }

  clean(body, current = null) {
    const repeat = body.repeat === undefined ? current?.repeat || "none" : String(body.repeat);
    if (!REPEATS.includes(repeat)) throw fail("Unknown repeat.");
    const at = body.at === undefined ? current?.at : parseWhen(body.at);
    if (!at) throw fail("Invalid reminder date.");
    if (!current && at < this.now() - 60_000) throw fail("That time has already passed.");
    if (at > this.now() + 5 * 365 * 86_400_000) throw fail("Reminder date is too far ahead.");
    return { at, repeat, anchorDay: new Date(at).getDate(), title: body.title === undefined ? current?.title || "" : text(body.title, 200) };
  }

  async create(profileId, body = {}) {
    const kind = String(body.target?.kind || body.kind || "");
    const targetId = text(body.target?.id || body.id, 120);
    if (!KINDS.includes(kind) || !targetId) throw fail("Specify a note or a task.");
    if (this.mine(profileId).length >= MAX_REMINDERS) throw fail("Too many reminders for this profile.");
    const target = await this.resolveTarget(profileId, { kind, id: targetId });
    if (!target) throw fail(kind === "note" ? "Note not found." : "Task not found.", 404);
    const reminder = { id: `rem-${crypto.randomBytes(6).toString("hex")}`, profileId, target: { kind, id: targetId }, ...this.clean(body), label: text(target.title, 200), createdAt: this.now() };
    await this.reminders.set(reminder.id, reminder);
    return this.view(reminder);
  }

  owned(profileId, id) {
    const reminder = this.reminders.get(id);
    if (!reminder || reminder.profileId !== profileId) throw fail("Reminder not found.", 404);
    return reminder;
  }

  async update(profileId, id, body = {}) {
    const current = this.owned(profileId, id);
    const next = { ...current, ...this.clean(body, current) };
    if (body.at !== undefined && next.at < this.now() - 60_000) throw fail("That time has already passed.");
    await this.reminders.set(id, next);
    return this.view(next);
  }

  async remove(profileId, id) {
    this.owned(profileId, id);
    await this.reminders.remove(id);
    return { removed: true };
  }

  async removeTarget(kind, id) {
    const gone = Object.values(this.reminders.all()).filter((reminder) => reminder.target.kind === kind && reminder.target.id === id);
    for (const reminder of gone) await this.reminders.remove(reminder.id);
    return gone.length;
  }

  async removeProfile(profileId) {
    for (const reminder of this.mine(profileId)) await this.reminders.remove(reminder.id);
    const feed = this.feedStore.get(profileId);
    if (feed) await this.feedStore.remove(profileId);
  }

  async tick() {
    if (this.running) return 0;
    this.running = true;
    let fired = 0;
    try {
      const now = this.now();
      if (now - (this.prunedAt || 0) >= 3_600_000) { this.prunedAt = now; await this.pruneFeed(); }
      const due = Object.values(this.reminders.all()).filter((reminder) => reminder.at <= now).sort((a, b) => a.at - b.at);
      for (const reminder of due) {
        try {
          const target = await this.resolveTarget(reminder.profileId, reminder.target);
          if (!target) { await this.reminders.remove(reminder.id); continue; }
          await this.notify(reminder.profileId, {
            kind: "reminder", title: reminder.title || target.title || reminder.label || "Rappel", body: target.detail || "", url: target.url,
            target: reminder.target, tag: `reminder-${reminder.id}-${reminder.at}`,
          });
          fired += 1;
          const next = reminder.repeat === "none" ? null : nextAfter(reminder.at, reminder.repeat, now, reminder.anchorDay);
          if (next) await this.reminders.set(reminder.id, { ...reminder, at: next, lastFiredAt: now, label: text(target.title, 200) || reminder.label });
          else await this.reminders.remove(reminder.id);
        } catch (error) {
          this.log.error?.(`Rappel ${reminder.id} : ${error.message}`);
        }
      }
    } finally {
      this.running = false;
    }
    return fired;
  }

  // ----- Fil de notifications -----

  items(profileId) { return this.feedStore.get(profileId)?.items || []; }

  feed(profileId, { limit = 50 } = {}) {
    const items = this.items(profileId);
    return { items: items.slice(0, Math.max(1, Math.min(Number(limit) || 50, MAX_FEED))), unread: items.filter((item) => !item.readAt).length, total: items.length };
  }

  // Appends to the feed, then pushes action and alert items; a same tag enters only once (task reminders replayed every 5 min).
  // group: one entry per source (an agent): a new one replaces the previous instead of piling up.
  async notify(profileId, entry, { push = true } = {}) {
    const items = this.items(profileId);
    if (entry.tag && items.some((item) => item.tag === entry.tag)) return null;
    const group = typeof entry.group === "string" && entry.group ? entry.group.slice(0, 200) : null;
    const item = {
      id: `ntf-${crypto.randomBytes(6).toString("hex")}`, kind: text(entry.kind, 30) || "info", level: LEVELS.includes(entry.level) ? entry.level : "action",
      title: text(entry.title, 200), body: text(entry.body), url: typeof entry.url === "string" ? entry.url.slice(0, 500) : null,
      target: entry.target || null, tag: entry.tag || null, group, at: this.now(), readAt: null,
    };
    const kept = group ? items.filter((existing) => existing.group !== group) : items;
    await this.feedStore.set(profileId, { items: [item, ...kept].slice(0, MAX_FEED) });
    this.emit(profileId);
    if (push && item.level !== "info") {
      try { item.devices = await this.deliver({ title: item.title, body: item.body, tag: item.group || item.tag || item.id, url: item.url || "/", ...(item.level === "action" ? { kind: "waiting" } : {}), ...(entry.ignoreInUse ? { ignoreInUse: true } : {}), ...(item.target?.kind === "session" ? { sessionId: item.target.id } : {}) }, profileId); }
      catch (error) { this.log.error?.(`Notification ${item.id} : ${error.message}`); }
    }
    return item;
  }

  async markRead(profileId, ids = null) {
    const wanted = ids ? new Set(ids) : null;
    const at = this.now();
    let changed = 0;
    const items = this.items(profileId).map((item) => {
      if (item.readAt || (wanted && !wanted.has(item.id))) return item;
      changed += 1;
      return { ...item, readAt: at };
    });
    if (changed) { await this.feedStore.set(profileId, { items }); this.emit(profileId); }
    return { changed, unread: items.filter((item) => !item.readAt).length };
  }

  async dismiss(profileId, id) {
    const items = this.items(profileId);
    const next = id ? items.filter((item) => item.id !== id) : items.filter((item) => !item.readAt);
    if (next.length !== items.length) { await this.feedStore.set(profileId, { items: next }); this.emit(profileId); }
    return { removed: items.length - next.length, unread: next.filter((item) => !item.readAt).length };
  }

  // Takes away the items that carry a tag: a question answered elsewhere leaves the inbox.
  async dismissTag(profileId, tag) {
    const items = this.items(profileId);
    const next = items.filter((item) => item.tag !== tag);
    if (next.length !== items.length) { await this.feedStore.set(profileId, { items: next }); this.emit(profileId); }
    return { removed: items.length - next.length };
  }

  async pruneFeed() {
    const cutoff = this.now() - FEED_DAYS * 86_400_000;
    const readCutoff = this.now() - READ_HOURS * 3_600_000;
    for (const [profileId, value] of Object.entries(this.feedStore.all())) {
      const items = (value?.items || []).filter((item) => item.at >= cutoff && !(item.readAt && item.readAt < readCutoff));
      if (items.length !== (value?.items || []).length) { await this.feedStore.set(profileId, { items }); this.emit(profileId); }
    }
  }
}
