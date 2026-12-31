// SPDX-License-Identifier: AGPL-3.0-only
// The browser windows Noyau opened for agents: which page each shows, and whether one may be closed.
// The unit is the window: a tab behind has neither an address nor a lasting id. When anything is in doubt, the window stays.
import fs from "node:fs/promises";
import { writeJsonAtomic } from "../json-file.js";

export const FORGOTTEN_AFTER_MS = 60 * 60 * 1000;
export const PERSON_IDLE_MS = 60 * 1000;

const originOf = (address) => { try { const url = new URL(address); return /^https?:$/.test(url.protocol) ? url.origin : ""; } catch { return ""; } };

// Why this window stays open; null when it may be closed. seen: what the window shows right now.
export function keepReason(entry, seen) {
  if (!entry) return "unknown";
  if (entry.isKept) return "kept";
  if (entry.isAsked) return "asked";
  if (entry.isHeldByPage) return "leavePage";
  if (entry.hasTyped) return "typed";
  if (!seen) return "unread";
  // A browser that hides the bar of a single tab gives no count: unknown is never one.
  if (seen.tabs !== entry.tabs.length) return "tabs";
  if (!seen.url || !entry.tabs.some((tab) => tab.url === seen.url)) return "address";
  if (seen.hasGap || !Array.isArray(seen.fields)) return "unread";
  if (seen.fields.some((field) => field.isFilled)) return "filled";
  return null;
}

export function isForgotten(entry, { isAgentGone, lastActiveAt, now }) {
  if (entry.isKept || entry.isAsked) return false;
  return isAgentGone(entry.agentId) || now - (lastActiveAt(entry.agentId) ?? entry.usedAt) >= FORGOTTEN_AFTER_MS;
}

// What `done` tells the agent about the windows left open; "" when none was left by doubt.
export function leftOpenNote(reasons) {
  const count = reasons.filter((reason) => reason && !["kept", "asked"].includes(reason)).length;
  if (!count) return "";
  return count === 1 ? "One browser window stays open: Noyau could not be sure that closing it loses nothing." : `${count} browser windows stay open: Noyau could not be sure that closing them loses nothing.`;
}

// Tidying never takes the screen from an agent at work or from the person.
export const canSweep = ({ isScreenHeld, personIdleMs }) => !isScreenHeld && Number.isFinite(personIdleMs) && personIdleMs >= PERSON_IDLE_MS;

export class AgentWindows {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now, entries: null, queue: Promise.resolve() });
  }

  async load() {
    // A ledger that cannot be read knows no window: nothing is closed.
    this.entries ??= await fs.readFile(this.file, "utf8").then((text) => JSON.parse(text).windows).catch(() => []);
    if (!Array.isArray(this.entries)) this.entries = [];
    return this.entries;
  }

  change(edit) {
    const done = this.queue.then(async () => {
      const result = edit(await this.load());
      await writeJsonAtomic(this.file, { windows: this.entries });
      return result;
    });
    this.queue = done.catch(() => {});
    return done;
  }

  // A window Noyau has just opened and recognised, with its first page.
  opened({ agentId, browser, windowId, url }) {
    return this.change((entries) => {
      this.entries = entries.filter((entry) => entry.windowId !== windowId);
      this.entries.push({ agentId, browser, windowId, tabs: [{ url }], hasTyped: false, isKept: false, usedAt: this.now() });
    });
  }

  // Changes the entry of one window; a window that is not in the ledger is not Noyau's and is never added here.
  update(windowId, edit) {
    return this.change((entries) => {
      const entry = entries.find((one) => one.windowId === windowId);
      if (entry) { edit(entry); entry.usedAt = this.now(); }
    });
  }

  addTab(windowId, url) { return this.update(windowId, (entry) => entry.tabs.push({ url })); }
  // The tab in front went elsewhere: its old address no longer stands for it.
  moved(windowId, from, to) { return this.update(windowId, (entry) => { const tab = entry.tabs.find((one) => one.url === from); if (tab) tab.url = to; }); }
  typed(windowId) { return this.update(windowId, (entry) => { entry.hasTyped = true; }); }
  keep(windowId) { return this.update(windowId, (entry) => { entry.isKept = true; }); }
  // The person was asked to act there (sign-in, code, password): the window waits for the answer.
  asked(windowId) { return this.update(windowId, (entry) => { entry.isAsked = true; }); }
  answered(windowId) { return this.update(windowId, (entry) => { entry.isAsked = false; }); }
  // The site asked "leave the page?": Noyau answered to stay, and never tries to close it again.
  heldByPage(windowId) { return this.update(windowId, (entry) => { entry.isHeldByPage = true; }); }
  forget(windowId) { return this.change((entries) => { this.entries = entries.filter((entry) => entry.windowId !== windowId); }); }

  async of(agentId) { return (await this.load()).filter((entry) => entry.agentId === agentId); }

  // The agent's own window and tab already on this site, to go back to instead of opening another.
  async siteTab(agentId, browser, url) {
    const origin = originOf(url);
    if (!origin) return null;
    for (const entry of await this.of(agentId)) {
      if (entry.browser !== browser || entry.hasTyped || entry.isKept) continue;
      const tab = entry.tabs.find((one) => originOf(one.url) === origin);
      if (tab) return { windowId: entry.windowId, url: tab.url };
    }
    return null;
  }
}
