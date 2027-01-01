// SPDX-License-Identifier: AGPL-3.0-only
// The pages and app windows Noyau opened for agents, and whether one may be closed. A page is one tab, known by the exact
// address and title it showed: a tab behind cannot be read. When anything is in doubt, it stays.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { writeJsonAtomic } from "../json-file.js";

export const FORGOTTEN_AFTER_MS = 60 * 60 * 1000;
export const PERSON_IDLE_MS = 60 * 1000;
// A page nobody found in front for a day is the person's business by now.
const DROPPED_AFTER_MS = 24 * 60 * 60 * 1000;

const originOf = (address) => { try { const url = new URL(address); return /^https?:$/.test(url.protocol) ? url.origin : ""; } catch { return ""; } };
const BROWSER_NAME = "(?:google chrome|chromium|mozilla firefox|firefox(?: developer edition| nightly)?|microsoft\\u200b? edge|brave(?: browser)?|opera|vivaldi|safari)";
// What a browser adds to a window's title and never to its tab: its name, with a profile before or after, or the private mode.
const BROWSER_SUFFIX = new RegExp(`(?:\\s+[-\\u2013\\u2014]\\s+(?:personal|personnel|work|professionnel|profile \\d+|profil \\d+))?\\s+[-\\u2013\\u2014]\\s+${BROWSER_NAME}(?:\\s+\\([^()]*\\)|\\s+[-\\u2013\\u2014]\\s+[^-\\u2013\\u2014]+)?$`, "i");
const PRIVATE_SUFFIX = /\s+[-\u2013\u2014]\s+(?:private browsing|navigation priv\u00e9e)$/i;
const NO_TITLE_YET = new RegExp(`^(?:${BROWSER_NAME})?$`, "i");

// One form for a title read on a window and on a tab. "(3) Home" and "Home" are the same page with another counter.
export const plainTitle = (title) => String(title || "").replace(PRIVATE_SUFFIX, "").replace(BROWSER_SUFFIX, "").replace(/^\(\d+\+?\)\s*/, "").trim();
// A page still loading shows the browser's own name: nothing to know it by.
export const isNoTitle = (title) => NO_TITLE_YET.test(plainTitle(title));
export const isSamePage = (entry, seen) => Boolean(seen?.url) && entry.url === seen.url && plainTitle(entry.title) === plainTitle(seen.title);
export const sameSite = (a, b) => Boolean(originOf(a)) && originOf(a) === originOf(b);

// Written in: by anything but answers proved on the page afterwards (cards: id -> proved).
export const isTyped = (entry) => Boolean(entry.hasTyped) || Object.values(entry.cards || {}).includes(false);

// Why this page stays open; null when it may be closed. seen: what the window in front shows right now.
export function keepReason(entry, seen) {
  if (!entry) return "unknown";
  if (entry.isKept) return "kept";
  if (entry.isAsked) return "asked";
  if (entry.isHeldByPage) return "leavePage";
  if (entry.isDoubtful) return "twin";
  if (isTyped(entry)) return "typed";
  if (!seen) return "unread";
  if (!isSamePage(entry, seen)) return "address";
  // isReadGapped: a driver that marks every page as gapped (reader not proven for sending) says here what it really missed.
  if ((seen.isReadGapped ?? seen.hasGap) || !Array.isArray(seen.fields)) return "unread";
  if (seen.fields.some((field) => field.isFilled !== false)) return "filled";
  return null;
}

export function isForgotten(entry, { isAgentGone, lastActiveAt, now }) {
  if (entry.isKept || entry.isAsked) return false;
  return isAgentGone(entry.agentId) || now - (lastActiveAt(entry.agentId) ?? entry.usedAt) >= FORGOTTEN_AFTER_MS;
}

// What `done` tells the agent about what stays open; "" when nothing was left by doubt.
export function leftOpenNote(reasons) {
  const count = reasons.filter((reason) => reason && !["kept", "asked"].includes(reason)).length;
  if (!count) return "";
  return `${count === 1 ? "One page or window you opened stays open" : `${count} pages or windows you opened stay open`}: Noyau could not see that closing loses nothing (typed in, filled, changed, behind another tab, like one of the person's, or the computer was used since).`;
}

// Tidying never takes the screen from an agent at work or from the person.
export const canSweep = ({ isScreenHeld, personIdleMs }) => !isScreenHeld && Number.isFinite(personIdleMs) && personIdleMs >= PERSON_IDLE_MS;

export class AgentWindows {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now, entries: null, queue: Promise.resolve() });
  }

  async load() {
    // A ledger that cannot be read knows nothing: nothing is closed.
    this.entries ??= await fs.readFile(this.file, "utf8").then((text) => JSON.parse(text).windows).catch(() => []);
    if (!Array.isArray(this.entries)) this.entries = [];
    return this.entries;
  }

  change(edit) {
    const done = this.queue.then(async () => {
      const result = edit(await this.load());
      this.entries = this.entries.filter((entry) => this.now() - entry.usedAt < DROPPED_AFTER_MS);
      await writeJsonAtomic(this.file, { windows: this.entries });
      return result;
    });
    this.queue = done.catch(() => {});
    return done;
  }

  // kind "page": a tab (url, title, browser); kind "window": an app window (windowId, appId, wasRunning).
  opened(fields) {
    return this.change((entries) => { entries.push({ id: crypto.randomUUID(), hasTyped: false, isKept: false, openedAt: this.now(), ...fields, usedAt: this.now() }); });
  }

  // An entry that is not in the ledger is not Noyau's and is never added here.
  update(id, fields) {
    return this.change((entries) => {
      const entry = entries.find((one) => one.id === id);
      if (entry) Object.assign(entry, fields, { usedAt: this.now() });
    });
  }

  forget(id) { return this.change(() => { this.entries = this.entries.filter((entry) => entry.id !== id); }); }

  async of(agentId) { return (await this.load()).filter((entry) => entry.agentId === agentId); }
}
