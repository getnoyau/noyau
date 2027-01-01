// SPDX-License-Identifier: AGPL-3.0-only
// What one agent's screen session opens, follows and closes (agent-windows.js holds the ledger and the rules).
import { deniedWindow } from "./deny.js";
import { isSamePage, keepReason, plainTitle, sameSite } from "./agent-windows.js";

export const BROWSERS = /chrom|firefox|msedge|microsoft.edge|brave|opera|vivaldi|safari/i;
const LOOK_TRIES = 12;
const LOOK_MS = 500;
const CLOSE_SETTLE_MS = 700;
// A click higher than this in the window may be on the tab strip, which leads to a tab of the person.
const CHROME_BARS_PX = 260;
// Never quit, whatever the list said before.
const ALWAYS_RUNNING = new Set(["com.apple.finder"]);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const isCopy = (one, entry) => one.kind !== "window" && one.browser === entry.browser && plainTitle(one.title) === plainTitle(entry.title);
const isBrowser = (window) => BROWSERS.test(`${window.app} ${window.appId || ""}`);

export class Tidy {
  // report(entry, reason): one line of the journal per page or window; reason null: Noyau closed it.
  constructor({ ledger, session, report = () => {}, isSweep = false, lookMs = LOOK_MS, settleMs = CLOSE_SETTLE_MS }) {
    Object.assign(this, { ledger, session, report, isSweep, lookMs, settleMs });
  }

  get driver() { return this.session.driver; }
  get agentId() { return this.session.sessionId; }
  // A computer that cannot say what its browser windows show records nothing, so closes nothing.
  get canSee() { return Boolean(this.driver.chromeWindows && this.driver.windows); }
  mine() { return this.ledger.of(this.agentId); }

  // Which entries are surely still the tabs the agent opened: a tab has no id, and by hand the person may have closed one
  // and opened the same page. Only asked of copies of a page, and by the sweep. A computer that cannot tell vouches for none.
  async sureSince() {
    const idleMs = await this.driver.personIdleMs?.().catch(() => null);
    return Number.isFinite(idleMs) ? (entry) => entry.openedAt > this.ledger.now() - idleMs : () => false;
  }

  // A page the agent opened once, with one tab under its title, is its own; copies only while nobody touched the computer.
  async isOwnTab(entry, title) {
    if ((await this.sureSince())(entry)) return true;
    return (await this.mine()).filter((one) => isCopy(one, entry)).length === 1 && await this.tabsTitled(title) === 1;
  }

  // The browser window in front, with the address and title it shows.
  async front() {
    if (!this.canSee) return null;
    const window = (await this.driver.windows()).find((one) => one.isActive);
    if (!window || !isBrowser(window)) return null;
    const shown = (await this.driver.chromeWindows()).find((one) => one.active);
    return shown?.url ? { window, url: shown.url, title: shown.title } : null;
  }

  async entryInFront() {
    const front = (await this.mine()).some((entry) => entry.kind === "page") ? await this.front() : null;
    const entry = front && (await this.mine()).find((one) => one.kind === "page" && isSamePage(one, front));
    return entry ? { entry, front } : null;
  }

  // Goes back to the agent's own tab when it is the one in front on this site: the address is typed in its bar.
  async goBack(url, check) {
    const at = await this.entryInFront();
    if (!at || !sameSite(at.entry.url, url) || at.entry.hasTyped || at.entry.isKept || at.entry.isAsked || at.entry.isDoubtful || !(await this.isOwnTab(at.entry, at.front.title))) return false;
    check();
    await this.driver.press(this.chord("l"));
    check();
    await this.driver.type(url, check);
    check();
    await this.driver.press("Enter");
    const shown = await this.settled((front) => front.url !== at.entry.url || url === at.entry.url);
    if (shown) await this.ledger.update(at.entry.id, { url: shown.url, title: shown.title });
    return true;
  }

  chord(key) { return `${this.driver.id === "macos" ? "Meta" : "Control"}+${key}`; }

  // The front page once it reads the same twice; null when it never does.
  async settled(isWanted) {
    let last = null;
    for (let turn = 0; turn < LOOK_TRIES; turn += 1) {
      await pause(this.lookMs);
      const front = await this.front().catch(() => null);
      if (front && isWanted(front) && last && last.url === front.url && last.title === front.title) return front;
      last = front;
    }
    return null;
  }

  // since: when the opening began, so that a hand on the computer meanwhile counts too.
  async opened(url, before, since) {
    const shown = await this.settled((front) => sameSite(front.url, url) || front.url !== before?.url);
    if (!shown) return;
    const browser = shown.window.appId || shown.window.app;
    const isSure = await this.sureSince();
    const own = (await this.mine()).filter((entry) => entry.kind === "page" && entry.browser === browser && !entry.isDoubtful && isSure(entry));
    // The page asked for was already in front, and not as the agent's own: it may be the person's tab.
    const wasInFront = Boolean(before) && (before.url === shown.url || before.url === new URL(url).href) && !own.some((entry) => isSamePage(entry, before));
    // Another window already showing it is not the agent's to tell apart.
    const isElsewhere = (await this.driver.chromeWindows()).some((window) => !window.active && window.url === shown.url);
    // One tab of this title beside the agent's own: the one just opened. None or more, or a list read in part, proves nothing.
    const tabs = await this.tabsTitled(shown.title);
    const isNewOne = tabs !== null && tabs - own.filter((entry) => plainTitle(entry.title) === plainTitle(shown.title)).length === 1;
    // Alone under its title: what the agent had there before is gone.
    if (tabs === 1) for (const entry of (await this.mine()).filter((one) => !one.isKept && isCopy(one, { browser, title: shown.title }))) await this.closed(entry, new Map(), "gone");
    await this.ledger.opened({ agentId: this.agentId, kind: "page", browser, url: shown.url, title: shown.title, openedAt: since, isDoubtful: wasInFront || isElsewhere || !isNewOne });
  }

  // How many tabs of the window in front go by this title; null when the list cannot be read to its end.
  async tabsTitled(title) {
    const page = await this.driver.readPage?.().catch(() => null);
    if (!page || page.isPartial) return null;
    const wanted = plainTitle(title);
    // A Mac lists a tab as a radio button; Chrome may add its state after the title.
    return (page.controls || []).filter((control) => (control.tag === "tab" || control.type === "radio")
      && (plainTitle(control.label) === wanted || plainTitle(control.label).startsWith(`${wanted} - `))).length;
  }

  // A link or an Enter in the agent's own page: the tab keeps being its own under its new address.
  async followed(at, action) {
    if (action.type === "click" && this.session.lastPressPoint && this.session.lastPressPoint.y - at.front.window.y < CHROME_BARS_PX) return;
    await pause(this.lookMs);
    const front = await this.front();
    if (!front || front.window.id !== at.front.window.id || !sameSite(front.url, at.entry.url) || !(await this.isOwnTab(at.entry, front.title))) return;
    await this.ledger.update(at.entry.id, { url: front.url, title: front.title });
  }

  async typed() {
    const at = await this.entryInFront();
    if (at) await this.ledger.update(at.entry.id, { hasTyped: true });
    const active = (await this.mine()).length ? (await this.driver.windows?.() || []).find((one) => one.isActive) : null;
    const app = active && (await this.mine()).find((entry) => entry.kind === "window" && entry.windowId === active.id);
    if (app) await this.ledger.update(app.id, { hasTyped: true });
  }

  async asked() {
    const at = await this.entryInFront();
    if (at) await this.ledger.update(at.entry.id, { isAsked: true });
  }

  async answered() {
    for (const entry of (await this.mine()).filter((one) => one.isAsked)) await this.ledger.update(entry.id, { isAsked: false });
  }

  async keep() {
    for (const entry of await this.mine()) {
      this.report(entry, "kept");
      await this.ledger.update(entry.id, { isKept: true });
    }
  }

  // Nothing is touched; -> the reason for each, as the journal says it.
  async leave(reason) {
    return (await this.mine()).map((entry) => { this.report(entry, reason); return reason; });
  }

  async closed(entry, left, reason = null) {
    left.delete(entry.id);
    this.report(entry, reason);
    await this.ledger.forget(entry.id);
  }

  async openedApp(app, before, wasRunning) {
    let found = [];
    for (let turn = 0; turn < LOOK_TRIES && !found.length; turn += 1) {
      await pause(this.lookMs);
      found = (await this.driver.windows()).filter((window) => window.id && window.appId === app.bundleId && !before.has(window.id));
    }
    // A browser's windows hold tabs: they are tidied tab by tab.
    for (const window of found.filter((one) => !isBrowser(one) && !deniedWindow(one))) await this.ledger.opened({ agentId: this.agentId, kind: "window", windowId: window.id, appId: app.bundleId, wasRunning });
  }

  // Closes what is this agent's (or the entries given) and nothing else; -> why each of the others stays.
  async close(entries, check) {
    if (!entries.length) return [];
    const left = new Map(entries.map((entry) => [entry.id, entry.isKept ? "kept" : entry.isAsked ? "asked" : entry.isDoubtful ? "twin" : "unseen"]));
    try {
      await this.session.assertUnlocked();
      await this.closeAppWindows(entries.filter((entry) => entry.kind === "window"), left, check);
      const opened = entries.filter((entry) => entry.kind === "page");
      await this.closePages(opened, left, check);
    } finally {
      for (const entry of entries) if (left.has(entry.id)) this.report(entry, left.get(entry.id));
    }
    return [...left.values()];
  }

  async closeAppWindows(entries, left, check) {
    for (const entry of entries) {
      if (entry.isKept || entry.hasTyped || !this.driver.closeWindow) { if (entry.hasTyped) left.set(entry.id, "typed"); continue; }
      const window = (await this.driver.windows()).find((one) => one.id === entry.windowId && one.appId === entry.appId);
      if (window && deniedWindow(window)) continue;
      check();
      if (window && !await this.driver.closeWindow(entry.windowId).then(() => true, () => false)) continue;
      await this.closed(entry, left, window ? null : "gone");
      if (window && entry.wasRunning === false && !ALWAYS_RUNNING.has(entry.appId)) await this.quit(entry.appId, check);
    }
  }

  // Only an app with no window left, and in front: the chord goes to nothing else.
  async quit(appId, check) {
    await pause(this.settleMs);
    const windows = await this.driver.windows();
    const front = windows.find((one) => one.isActive);
    if (front?.appId !== appId || windows.some((one) => one.appId === appId && one.id !== front.id) || front.width > 0) return;
    check();
    await this.driver.press(this.chord("q"));
  }

  // Every tab under this title in the browser of this window, its other windows included; null when one cannot be counted.
  async tabsAcross(id, title) {
    const windows = await this.driver.windows();
    const appId = windows.find((window) => window.id === id)?.appId;
    let total = 0;
    for (const window of windows.filter((one) => one.appId === appId)) {
      const count = !window.isMinimized && await this.session.showWindow(window.id) ? await this.tabsTitled(title) : null;
      if (count === null) return null;
      total += count;
    }
    return await this.session.showWindow(id) ? total : null;
  }

  // Why copies, or a single page, stay beyond what the page itself says. opened: every page entry, as `done` began.
  async doubt(entry, pages, opened, left, id, title) {
    const isSure = await this.sureSince();
    const isSingle = opened.filter((one) => isCopy(one, entry)).length === 1;
    if ((this.isSweep || !isSingle) && !isSure(entry)) return "touched";
    if (isSingle) return await this.tabsAcross(id, title) === 1 ? null : "twin";
    const copies = pages.filter((one) => left.has(one.id) && isCopy(one, entry) && isSure(one)).length;
    const tabs = await this.tabsTitled(title);
    return tabs === null || tabs > copies ? "twin" : null;
  }

  async closePages(entries, left, check) {
    const pages = entries.filter((entry) => !entry.isKept && !entry.isAsked && !entry.isDoubtful);
    if (!pages.length || !this.canSee || !this.driver.readDocument) return;
    const browsers = (await this.driver.windows()).filter((window) => isBrowser(window) && !window.isMinimized);
    const home = (await this.driver.windows()).find((window) => window.isActive)?.id;
    for (const { id } of browsers) {
      // The tab in front, then the one the browser shows once it is closed, as long as it is the agent's.
      while (pages.some((entry) => left.has(entry.id))) {
        check();
        if (!await this.session.showWindow(id)) break;
        const seen = await this.driver.readDocument().catch(() => null);
        const entry = seen && pages.find((one) => left.has(one.id) && one.url === seen.url);
        if (!entry) break;
        // Asked again before each one: a hand on the computer, or a new tab, can come at any time.
        const reason = keepReason(entry, seen) || await this.doubt(entry, pages, entries, left, id, seen.title);
        const tabs = reason ? 0 : await this.tabsTitled(seen.title);
        if (reason) { left.set(entry.id, reason); break; }
        await this.session.assertNotDenied();
        check();
        if ((await this.driver.windows()).find((window) => window.isActive)?.id !== id) break;
        await this.driver.press(this.chord("w"));
        await pause(this.settleMs);
        const after = await this.front().catch(() => null);
        // A twin of the agent's own can show next: only the count says whether this one left.
        const remaining = after?.window.id === id && isSamePage(entry, after) ? await this.tabsTitled(seen.title) : 0;
        if (remaining === null || remaining >= tabs && tabs > 0) {
          // Still there: the page asked to stay. Escape answers "stay".
          check();
          await this.driver.press("Escape");
          left.set(entry.id, "leavePage");
          await this.ledger.update(entry.id, { isHeldByPage: true });
          break;
        }
        await this.closed(entry, left);
      }
    }
    check();
    if (home) await this.session.showWindow(home).catch(() => false);
  }
}
