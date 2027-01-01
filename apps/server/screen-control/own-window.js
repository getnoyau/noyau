// SPDX-License-Identifier: AGPL-3.0-only
// The browser window Noyau opens for one agent. A window has an id and a tab has none: what is in this one is the agent's,
// unless the person touched the computer since Noyau last looked at it. One working tab: another address takes its place.
import { isNoTitle, plainTitle, sameSite } from "./agent-windows.js";

export const MAX_TABS = 3;
// Past this, a page that only might hold something is closed; one the person used never is.
export const DOUBT_MS = 2 * 60 * 60 * 1000;
// Visits in one pass: a site can open more tabs than an agent ever asked for.
const MAX_VISITS = 15;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const isWeb = (url) => /^https?:/.test(String(url || ""));
const isSameAddress = (a, b) => { try { return new URL(a).href === new URL(b).href; } catch { return false; } };
const filledIn = (seen) => (Array.isArray(seen?.fields) ? seen.fields.filter((field) => field.isFilled !== false).length : 0);
const isGapped = (seen) => Boolean(seen.isReadGapped ?? seen.hasGap) || !Array.isArray(seen.fields);

// A page's own tabs (a menu, a choice) are read with the browser's: only the line of the topmost one is the browser's, or its
// column where tabs are listed down the side.
const LINE_PX = 10;
const COLUMN_STEP_PX = 50;
export function tabLine(controls) {
  const [first, ...rest] = [...controls].sort((a, b) => a.y - b.y);
  if (!first) return [];
  let last = first;
  const line = rest.filter((control) => Math.abs(control.y - first.y) <= LINE_PX);
  const column = rest.filter((control) => Math.abs(control.x - first.x) <= LINE_PX && control.y - last.y <= COLUMN_STEP_PX && (last = control));
  const own = new Set([first, ...(line.length ? line : column)]);
  return controls.filter((control) => own.has(control));
}

// Why this tab stays; null when it may close. isTouched: the person used the computer since Noyau last looked at the window.
// isForced: the person asked for it, and only what may be theirs still counts.
export function tabReason(tab, seen, { isTouched, ageMs, isForced = false }) {
  if (tab.isPersons) return "person";
  if (isForced) return !seen ? "unread" : isTouched && ((tab.url && tab.url !== seen.url) || (!tab.hasTyped && filledIn(seen) > (tab.filled ?? 0))) ? "used" : null;
  if (tab.isHeldByPage) return "leavePage";
  if (!seen) return "unread";
  if (isTouched && ((tab.url && tab.url !== seen.url) || filledIn(seen) > (tab.filled ?? 0))) return "used";
  const isOld = ageMs >= DOUBT_MS;
  if (isGapped(seen)) return (tab.hasTyped || isTouched) && !isOld ? "unread" : null;
  return tab.hasTyped && filledIn(seen) > 0 && !isOld ? "filled" : null;
}

export class OwnWindow {
  // tidy: the Tidy of this agent's session, or of the sweep (agentId null: any agent's window).
  constructor(tidy) { this.tidy = tidy; }

  get driver() { return this.tidy.driver; }
  get ledger() { return this.tidy.ledger; }

  async strip(entry) { const controls = await this.tidy.strip(entry.windowId); return controls && tabLine(controls); }

  async isOpen(id) { return (await this.driver.windows()).some((window) => window.id === id); }

  // Put away in the Dock, a window goes by another number: known by its browser and a title only one of them has.
  async isThere(entry, { isShowing = false } = {}) {
    const windows = await this.driver.windows();
    if (windows.some((window) => window.id === entry.windowId)) return true;
    const away = windows.filter((window) => window.isMinimized && window.appId === entry.browser && entry.tabs.some((tab) => this.tidy.isTitled({ label: window.title }, tab.title)));
    if (!away.length || !isShowing) return away.length > 0;
    if (away.length > 1) return false;
    await this.driver.focusWindow(away[0].id);
    await pause(this.tidy.settleMs);
    return this.isOpen(entry.windowId);
  }

  async isTouchedSince(entry) {
    const idleMs = await this.driver.personIdleMs?.().catch(() => null);
    return !Number.isFinite(idleMs) || this.ledger.now() - idleMs > entry.seenAt;
  }

  // The agent's window when it is the one in front.
  async inFront() {
    const own = (await this.tidy.mine()).filter((entry) => entry.kind === "own");
    const front = own.length ? await this.tidy.frontWindow() : null;
    return own.find((entry) => entry.windowId === front?.id) || null;
  }

  // Brings the ledger up to the tabs shown now; null when they cannot be read. A tab that came while the person was there is theirs.
  async look(entry) {
    const strip = await this.strip(entry);
    if (!strip) return null;
    const front = await this.tidy.front();
    const isTouched = await this.isTouchedSince(entry);
    const left = [...entry.tabs];
    const take = (isMatch) => { const at = left.findIndex(isMatch); return at < 0 ? null : left.splice(at, 1)[0]; };
    const labelled = (control) => (tab) => this.tidy.isTitled(control, tab.title);
    // By title first: what is left of both lists is a tab that changed its title, or a new one.
    const found = strip.map((control) => ({ control, tab: take(labelled(control)) }));
    for (const one of found.filter((item) => !item.tab)) {
      const isFront = one.control.checked && front;
      const renamed = isFront ? take((tab) => tab.url === front.url) || (isTouched ? null : take((tab) => tab.isFront)) : null;
      one.tab = renamed || { url: "", openedAt: this.ledger.now(), ...(isTouched ? { isPersons: true } : {}) };
    }
    const tabs = found.map(({ control, tab }) => {
      const next = { ...tab, isFront: control.checked === true, title: plainTitle(control.label) };
      if (!next.isFront || !front || tab.isPersons) return next;
      // By hand, a tab can have gone anywhere: its own address stays the one Noyau knew, which tells it was used.
      if (isTouched && tab.url && tab.url !== front.url) return next;
      // Sent, or left behind: what was typed is no longer on the page.
      if (tab.url && tab.url !== front.url) Object.assign(next, { hasTyped: false });
      return { ...next, url: front.url, title: isNoTitle(front.title) ? next.title : plainTitle(front.title) };
    });
    await this.save(entry, { tabs, ...(isTouched ? {} : { seenAt: this.ledger.now() }) });
    return { strip, isTouched };
  }

  async save(entry, fields) {
    Object.assign(entry, fields);
    await this.ledger.update(entry.id, fields, { isQuiet: this.tidy.isSweep });
  }

  // Shows this address in the agent's window: its tab when it is there, else in place of the page it worked in.
  // reason: why a second tab is needed. -> false when no window of its own could be had: the page then opens as anywhere else.
  async open(url, app, { reason = "", check }) {
    const wanted = await this.driver.browserId?.(app);
    if (!wanted) return false;
    let entry = null;
    for (const one of (await this.tidy.mine()).filter((item) => item.kind === "own" && item.browser === wanted)) {
      if (!await this.isThere(one)) { await this.ledger.forget(one.id); continue; }
      if (!await this.isThere(one, { isShowing: true })) continue;
      if (one.isKept || !await this.tidy.show(one.windowId) || !await this.look(one) || one.tabs.every((tab) => tab.isPersons)) continue;
      entry = one;
    }
    check();
    for (const tab of entry ? entry.tabs.filter((one) => !one.isPersons && isSameAddress(one.url, url)) : []) {
      if (await this.show(entry, tab, check)) return true;
    }
    entry ||= await this.create(app, wanted, check);
    if (!entry) return false;
    const before = entry.tabs.find((tab) => tab.isFront && !tab.isPersons);
    check();
    if (!await this.tidy.show(entry.windowId)) return false;
    check();
    await this.tidy.session.openPage(url, app);
    // The page is there: whatever fails from here on, it is not opened a second time. The caller checks who holds the screen.
    await this.settle(entry, url, before, { reason, check }).catch(() => {});
    return true;
  }

  // The tab the address just loaded in is written down, and the one it replaces is closed.
  async settle(entry, url, before, { reason, check }) {
    const count = entry.tabs.length;
    const shown = await this.tidy.settled((front) => front.window.id === entry.windowId && (sameSite(front.url, url) || front.url !== before?.url));
    check();
    // Chrome loads the address in the blank tab of a new window, Firefox in one more.
    const added = shown ? (await this.look(entry))?.strip.length - count : NaN;
    if (added !== 1 && !(added === 0 && before?.isBlank)) {
      // It went to another window, or cannot be read: recorded as a page opened anywhere else.
      if (!shown) await this.tidy.opened(url, null, this.ledger.now());
      return;
    }
    // A page that loads in the tab Noyau just opened is the agent's, whoever moved the mouse meanwhile.
    const fresh = entry.tabs.find((tab) => tab.isFront);
    await this.save(entry, { tabs: entry.tabs.map((tab) => (tab === fresh ? { url: shown.url, title: plainTitle(shown.title), isFront: true, openedAt: this.ledger.now() } : tab)) });
    if (before && !reason) await this.drop(entry, (tab) => tab.openedAt === before.openedAt && tab.url === before.url && !tab.isFront, check);
    // Each one that stays says why; the newest is never given up for an older one.
    for (const old of entry.tabs.filter((tab) => !tab.isPersons && !tab.isFront).sort((a, b) => a.openedAt - b.openedAt)) {
      if (entry.tabs.filter((tab) => !tab.isPersons).length <= MAX_TABS) break;
      await this.drop(entry, (tab) => tab.openedAt === old.openedAt && tab.url === old.url && !tab.isFront, check);
    }
    const last = entry.tabs.find((tab) => tab.url === shown.url && !tab.isPersons);
    if (last && !last.isFront) await this.show(entry, last, check);
  }

  async create(app, browser, check) {
    const windowId = await this.driver.newWindow(app, check);
    if (!windowId) return null;
    const now = this.ledger.now();
    // The blank tab the window comes with.
    const fields = { kind: "own", windowId, browser, tabs: [], seenAt: now, openedAt: now, agentId: this.tidy.agentId };
    const entry = await this.ledger.opened(fields);
    if (!await this.look(entry)) await this.save(entry, { tabs: [] });
    await this.save(entry, { tabs: entry.tabs.map((tab) => ({ url: tab.url, title: tab.title, isFront: tab.isFront, openedAt: now, isBlank: !isWeb(tab.url) })) });
    return entry;
  }

  // Clicks on this tab and makes sure of it. -> what the page shows, or null.
  async show(entry, tab, check) {
    for (let at = 0; at < MAX_TABS; at += 1) {
      if (!await this.tidy.show(entry.windowId)) return null;
      const strip = await this.strip(entry);
      const same = (strip || []).filter((control) => this.tidy.isTitled(control, tab.title));
      const isThere = same.find((control) => control.checked);
      const seen = isThere ? await this.driver.readDocument().catch(() => null) : null;
      if (isThere && (tab.isBlank ? !isWeb(seen?.url) : seen?.url && (!tab.url || seen.url === tab.url || same.length === 1))) return seen || {};
      const next = same.filter((control) => !control.checked)[at];
      if (!next || !await this.tidy.selectTab(entry.windowId, next, check)) return null;
    }
    return null;
  }

  // Closes one tab of the window unless something says to keep it. -> the reason it stays, null once it is gone.
  async drop(entry, isIt, check) {
    const tab = entry.tabs.find(isIt);
    if (!tab) return null;
    const before = { isTouched: await this.isTouchedSince(entry), ageMs: this.ledger.now() - tab.openedAt, isForced: this.tidy.isForced };
    const stay = async (reason) => {
      await this.save(entry, { tabs: entry.tabs.map((one) => (one === tab ? { ...tab, reason } : one)) });
      return reason;
    };
    if (tab.isPersons) return stay("person");
    const seen = await this.show(entry, tab, check);
    if (!seen) return stay("unread");
    const reason = tab.isBlank ? null : tabReason(tab, seen, before);
    if (reason) return stay(reason);
    const count = (await this.strip(entry))?.length;
    const buttons = this.tidy.isForced ? await this.tidy.buttons() : [];
    await this.tidy.session.assertNotDenied();
    check();
    if (!count || (await this.tidy.frontWindow())?.id !== entry.windowId) return stay("unread");
    await this.driver.press(this.tidy.chord("w"));
    await pause(this.tidy.settleMs);
    const after = await this.isOpen(entry.windowId) ? await this.strip(entry) : [];
    if (!after || after.length >= count) {
      await this.tidy.leavePage(entry.windowId, buttons, check);
      if (await this.isOpen(entry.windowId) && ((await this.strip(entry))?.length ?? count) >= count) {
        // The page asked to stay. Escape answers "stay".
        check();
        if ((await this.tidy.frontWindow())?.id === entry.windowId) await this.driver.press("Escape");
        tab.isHeldByPage = Boolean(after);
        return stay("leavePage");
      }
    }
    const tabs = entry.tabs.filter((one) => one !== tab);
    await this.save(entry, { tabs });
    if (await this.isOpen(entry.windowId)) await this.look(entry);
    return null;
  }

  // Closes every tab of the window that is the agent's. -> why it stays, null once it is gone, "gone" when it already was.
  async close(entry, check) {
    if (!await this.isThere(entry)) return "gone";
    if (!await this.isThere(entry, { isShowing: true }) || !await this.tidy.show(entry.windowId)) return "unseen";
    // Held once by its page: asked again at each pass.
    entry.tabs = entry.tabs.map((tab) => ({ ...tab, isHeldByPage: false }));
    const looked = await this.look(entry);
    if (!looked) return "unread";
    // The id was given to another window since (a restart): nothing Noyau knows is in it.
    if (!entry.tabs.some((tab) => !tab.isPersons)) return "gone";
    const reasons = [];
    const tried = new Set();
    for (let visit = 0; visit < MAX_VISITS && await this.isOpen(entry.windowId); visit += 1) {
      const keyOf = (tab) => `${tab.openedAt} ${tab.url} ${tab.title}`;
      const next = entry.tabs.find((tab) => !tab.isPersons && !tried.has(keyOf(tab)));
      if (!next) break;
      tried.add(keyOf(next));
      check();
      const reason = await this.drop(entry, (tab) => tab === next, check);
      if (reason) reasons.push(reason);
    }
    if (!await this.isOpen(entry.windowId)) return null;
    // Only the person's own tabs are left: the window is theirs now.
    if (!entry.tabs.some((tab) => !tab.isPersons)) return null;
    return reasons[0] || "unread";
  }

  async reveal(entry, check) {
    if (!await this.isThere(entry, { isShowing: true }) || !await this.tidy.show(entry.windowId) || !await this.look(entry)) return false;
    const tab = entry.tabs.find((one) => one.reason && !one.isPersons) || entry.tabs.find((one) => !one.isPersons);
    return Boolean(tab && await this.show(entry, tab, check));
  }

  // A text went in the page in front.
  async typed(entry) {
    await this.save(entry, { tabs: entry.tabs.map((tab) => (tab.isFront ? { ...tab, hasTyped: true } : tab)) });
  }
}
