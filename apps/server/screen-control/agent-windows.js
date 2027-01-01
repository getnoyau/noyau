// SPDX-License-Identifier: AGPL-3.0-only
// The pages and app windows Noyau opened for agents, and whether one may be closed. A page is one tab, known by the exact
// address and title it showed: a tab behind cannot be read. When anything is in doubt, it stays.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { writeJsonAtomic } from "../json-file.js";

export const FORGOTTEN_AFTER_MS = 60 * 60 * 1000;
// Once its turn has ended, an agent has no more use for what it opened.
export const ENDED_AFTER_MS = 10 * 60 * 1000;
// A page that would not close is tried again at each pass, further apart once the person was told.
export const TOLD_AFTER_TRIES = 3;
const RETRY_MS = 5 * 60 * 1000;
const TOLD_RETRY_MS = 60 * 60 * 1000;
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

// workingIds: the agents in the middle of a turn.
export function isForgotten(entry, { isAgentGone, workingIds = new Set(), now }) {
  if (entry.isKept) return false;
  if (entry.triedAt && now - entry.triedAt < ((entry.tries || 0) >= TOLD_AFTER_TRIES ? TOLD_RETRY_MS : RETRY_MS)) return false;
  if (isAgentGone(entry.agentId)) return true;
  // Waiting for the person, in a page they were asked to look at.
  if (entry.isAsked) return false;
  return now - entry.usedAt >= (workingIds.has(entry.agentId) ? FORGOTTEN_AFTER_MS : ENDED_AFTER_MS);
}

export const tabCount = (entry) => (entry.kind === "own" ? entry.tabs.filter((tab) => !tab.isPersons).length : 1);
export const isTold = (entry) => !entry.isKept && !entry.isAsked && !entry.isMuted && (entry.tries || 0) >= TOLD_AFTER_TRIES;
// One line of what the app shows: what stays open, where, and why.
export function leftView(entry) {
  const tabs = entry.kind === "own" ? entry.tabs.filter((tab) => !tab.isPersons) : [entry];
  const sites = [...new Set(tabs.map((one) => { try { return new URL(one.url).hostname; } catch { return ""; } }).filter(Boolean))];
  return { id: entry.id, sessionId: entry.agentId, sites, count: tabCount(entry), why: entry.why || "" };
}

// What the app tells the person: the tabs that would not close, and those an agent keeps for them with its reason.
export function leftOpen(entries) {
  const stuck = entries.filter(isTold);
  return { count: stuck.reduce((sum, entry) => sum + tabCount(entry), 0), stuck: stuck.map(leftView), kept: entries.filter((entry) => entry.isKept).map(leftView) };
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
      // A window of the agent's own is never the person's business: it stays known for as long as it is open.
      this.entries = this.entries.filter((entry) => entry.kind === "own" || this.now() - entry.usedAt < DROPPED_AFTER_MS);
      await writeJsonAtomic(this.file, { windows: this.entries });
      return result;
    });
    this.queue = done.catch(() => {});
    return done;
  }

  // kind "page": a tab (url, title, browser); kind "window": an app window (windowId, appId, wasRunning).
  opened(fields) {
    return this.change((entries) => {
      const entry = { id: crypto.randomUUID(), hasTyped: false, isKept: false, openedAt: this.now(), ...fields, usedAt: this.now() };
      entries.push(entry);
      return entry;
    });
  }

  // An entry that is not in the ledger is not Noyau's and is never added here.
  // isQuiet: Noyau's own pass, which is no use of the page by its agent.
  update(id, fields, { isQuiet = false } = {}) {
    return this.change((entries) => {
      const entry = entries.find((one) => one.id === id);
      if (entry) Object.assign(entry, fields, isQuiet ? {} : { usedAt: this.now() });
    });
  }

  forget(id) { return this.change(() => { this.entries = this.entries.filter((entry) => entry.id !== id); }); }

  async of(agentId) { return (await this.load()).filter((entry) => entry.agentId === agentId); }
}
