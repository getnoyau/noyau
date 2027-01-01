// SPDX-License-Identifier: AGPL-3.0-only
// What one agent's screen session opens, follows and closes (agent-windows.js holds the ledger and the rules).
import { parseCombo } from "./keys.js";
import { deniedWindow } from "./deny.js";
import { OwnWindow } from "./own-window.js";
import { isNoTitle, isSamePage, isTyped, keepReason, plainTitle, sameSite } from "./agent-windows.js";

export const BROWSERS = /chrom|firefox|msedge|microsoft.edge|brave|opera|vivaldi|safari/i;
const LOOK_TRIES = 12;
const LOOK_MS = 500;
const CLOSE_SETTLE_MS = 700;
// A click higher than this in the window may be on the tab strip, which leads to a tab of the person.
const CHROME_BARS_PX = 260;
// How far `done` goes looking for the agent's tabs behind the one in front, in one window.
const MAX_TAB_VISITS = 12;
const WALK_MS = 30_000;
// Never quit, whatever the list said before.
const ALWAYS_RUNNING = new Set(["com.apple.finder"]);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const isCopy = (one, entry) => one.kind !== "window" && one.browser === entry.browser && plainTitle(one.title) === plainTitle(entry.title);
const isBrowser = (window) => BROWSERS.test(`${window.app} ${window.appId || ""}`);
// A project's own Chrome is another browser than the person's, although the same application.
const browserOf = (window) => `${window.appId || window.app}${window.project ? `#${window.project}` : ""}`;
// A system names a window after its application when the window has no title of its own.
const isUntitled = (window) => !window.title || window.title === window.app;
// A browser's autofill, tooltip or tab preview, which a Mac names active: by level and title, never a fixed size (screen scales differ).
export const isPopup = (window, windows) => isBrowser(window) && (window.layer > 0 || (isUntitled(window)
  && windows.some((one) => browserOf(one) === browserOf(window) && !isUntitled(one) && one.width > window.width && one.height > window.height)));
// What puts text in a field or takes it out: typing, a printable key, an erasing key, a paste or a cut.
export function isWriting(action) {
  if (action?.type === "type") return true;
  if (action?.type !== "press") return false;
  let combo;
  try { combo = parseCombo(action.key); } catch { return false; }
  const { modifiers, key } = combo;
  if (["Backspace", "Delete", "Insert"].includes(key)) return true;
  if (modifiers.includes("Control") || modifiers.includes("Meta")) return ["v", "x"].includes(key.toLowerCase());
  return key === "Space" || [...key].length === 1;
}
const pageWindows = (windows) => windows.filter((window) => window.id && isBrowser(window) && !isPopup(window, windows));
// The window the agent works in: the active one, or the browser window under a popup of its own.
function frontOf(windows) {
  const active = windows.find((window) => window.isActive);
  if (!active || !isPopup(active, windows)) return active;
  return windows.find((window) => browserOf(window) === browserOf(active) && !isPopup(window, windows) && !window.isMinimized) || active;
}
// The window of this browser (bundle id) in front that was not there before; a tooltip over it is the active one.
export function newWindowIn(windows, bundleId, before) {
  const front = frontOf(windows);
  return front?.appId === bundleId && front.id && !before.has(front.id) && !isPopup(front, windows) ? front : null;
}
// The button of a browser's own "Leave this page?", in the languages Noyau speaks.
const LEAVE = /^(?:leave|leave page|quitter|quitter la page|salir|salir de la p[áa]gina|abandonar(?: la)? p[áa]gina|verlassen|(?:seite|website) verlassen)$/i;
// A Mac lists a tab as a radio button; Chrome may add its state after the title.
const isTab = (control) => control.tag === "tab" || control.type === "radio";
const isTitled = (control, title) => plainTitle(control.label) === plainTitle(title) || plainTitle(control.label).startsWith(`${plainTitle(title)} - `);

export class Tidy {
  // report(entry, reason): one line of the journal per page or window; reason null: Noyau closed it.
  // isForced: the person pressed "Close now". A text an agent typed and a page that asks to stay no longer keep a tab; one that
  // may be theirs still does.
  constructor({ ledger, session, report = () => {}, isSweep = false, isForced = false, lookMs = LOOK_MS, settleMs = CLOSE_SETTLE_MS }) {
    Object.assign(this, { ledger, session, report, isSweep, isForced, lookMs, settleMs });
    this.own = new OwnWindow(this);
  }

  get driver() { return this.session.driver; }
  get agentId() { return this.session.sessionId; }
  // A computer that cannot say what its browser windows show records nothing, so closes nothing.
  get canSee() { return Boolean(this.driver.chromeWindows && this.driver.windows); }
  mine() { return this.ledger.of(this.agentId); }
  async frontWindow() { return frontOf(await this.driver.windows()); }
  isTitled(control, title) { return isTitled(control, title); }

  // Brought forward, a window may still have a popup listed over it (a tooltip under the pointer): it is in front all the same.
  async show(id) {
    const isFront = async () => frontOf(await this.driver.windows())?.id === id;
    return await isFront() || await this.session.showWindow(id) || await isFront();
  }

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
    const window = frontOf(await this.driver.windows());
    if (!window || !isBrowser(window)) return null;
    const shown = (await this.driver.chromeWindows()).find((one) => one.active);
    return shown?.url ? { window, url: shown.url, title: shown.title } : null;
  }

  // In the window of its own when the computer can open one; -> true once the page is there.
  openOwn(url, app, options) { return this.canSee && this.driver.newWindow ? this.own.open(url, app, options) : false; }

  async entryInFront() {
    const own = await this.own.inFront();
    if (own) return { entry: own, own };
    const front = (await this.mine()).some((entry) => entry.kind === "page") ? await this.front() : null;
    const entry = front && (await this.mine()).find((one) => one.kind === "page" && isSamePage(one, front));
    return entry ? { entry, front } : null;
  }

  chord(key) { return `${this.driver.id === "macos" ? "Meta" : "Control"}+${key}`; }

  // The front page once it reads the same twice; null when it never does. A window still titled after the browser is
  // waited for, and given as it is when no title ever comes (Firefox does so for a page without one): it stays, and is said.
  async settled(isWanted) {
    let last = null;
    let untitled = null;
    for (let turn = 0; turn < LOOK_TRIES; turn += 1) {
      await pause(this.lookMs);
      const front = await this.front().catch(() => null);
      if (front && isWanted(front) && last && last.url === front.url && last.title === front.title) {
        if (!isNoTitle(front.title)) return front;
        untitled = front;
      }
      last = front;
    }
    return untitled;
  }

  // since: when the opening began, so that a hand on the computer meanwhile counts too.
  async opened(url, before, since) {
    const shown = await this.settled((front) => sameSite(front.url, url) || front.url !== before?.url);
    if (!shown) return;
    const browser = browserOf(shown.window);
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

  // A post the agent has open and only read, asked for again: that very tab is shown and reloaded, since tidying keeps a
  // second one of the same page. -> true once done; in any doubt false, and a new tab opens.
  async reopen(url, check) {
    const post = this.session.postOf?.(url);
    const project = post && await this.session.browserOfPage?.(url);
    if (!project || !this.canSee || !this.driver.readDocument) return false;
    const same = (await this.mine()).filter((entry) => entry.kind === "page" && entry.browser.endsWith(`#${project}`) && this.session.postOf(entry.url) === post);
    const [entry] = same;
    if (same.length !== 1 || entry.isKept || entry.isAsked || entry.isDoubtful || entry.isHeldByPage || isTyped(entry)) return false;
    // One window of that browser: the tabs counted under the title are then all of them.
    const windows = pageWindows(await this.driver.windows()).filter((window) => window.project === project);
    if (windows.length !== 1 || windows[0].isMinimized || !await this.show(windows[0].id)) return false;
    const [{ id }] = windows;
    const tabs = (await this.strip(id))?.filter((control) => isTitled(control, entry.title));
    if (tabs?.length !== 1) return false;
    const read = () => this.driver.readDocument().catch(() => null);
    let seen = await read();
    if (seen?.url !== entry.url) {
      check();
      if (!await this.selectTab(id, tabs[0], check)) return false;
      seen = await read();
    }
    // Read whole, at its address, no field filled; and the person has not had the time to make that tab theirs.
    if (keepReason(entry, seen) || !await this.isOwnTab(entry, seen.title)) return false;
    check();
    if (frontOf(await this.driver.windows())?.id !== id) return false;
    await this.driver.press(this.chord("r"));
    await pause(this.settleMs);
    return Boolean(await this.settled((front) => front.window.id === id && this.session.postOf(front.url) === post));
  }

  // How many tabs of the window in front go by this title; null when the list cannot be read to its end.
  async tabsTitled(title) {
    const page = await this.driver.readPage?.().catch(() => null);
    if (!page || page.isPartial) return null;
    return (page.controls || []).filter((control) => isTab(control) && isTitled(control, title)).length;
  }

  // The tabs of the strip of the window in front, in order (a radio button of the page itself is lower).
  async strip(id) {
    const window = (await this.driver.windows()).find((one) => one.id === id);
    const page = window && frontOf(await this.driver.windows())?.id === id ? await this.driver.readPage?.().catch(() => null) : null;
    if (!page || page.isPartial) return null;
    return (page.controls || []).filter((control) => isTab(control) && !(control.y - window.y >= CHROME_BARS_PX));
  }

  // Noyau in front of its own window's tabs is off limits for agents. The person who presses "Close now" is looking at it, and
  // the tabs they want closed are often beside it: then, and only for a tab of that window's bar, it is no obstacle.
  async mayClickTab(id, point) {
    const windows = await this.driver.windows();
    const front = frontOf(windows);
    if (this.isForced && front?.id === id && deniedWindow(front) === "Noyau") return this.session.assertNoPasswordAsked(windows, { isShellAsked: true }).then(() => true, () => false);
    return this.session.assertNotDenied(null, [point]).then(() => true, () => false);
  }

  // Clicks one tab, only when nothing but its own window is under the point: never an alert laid over it.
  async selectTab(id, control, check) {
    const point = { x: control.x, y: control.y };
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    if (!await this.mayClickTab(id, point)) return false;
    const under = await this.session.windowsUnder(await this.driver.windows(), point);
    if (!under.every((window) => window?.id === id)) return false;
    check();
    await this.driver.move(point);
    check();
    await this.driver.button("left", true);
    await this.driver.button("left", false);
    await pause(this.settleMs);
    return true;
  }

  // A link or an Enter in the agent's own page: the tab keeps being its own under its new address.
  async followed(at, action) {
    if (at.own) {
      await pause(this.lookMs);
      await this.own.look(at.own);
      return;
    }
    if (action.type === "click" && this.session.lastPressPoint && this.session.lastPressPoint.y - at.front.window.y < CHROME_BARS_PX) return;
    await pause(this.lookMs);
    const front = await this.front();
    if (!front || front.window.id !== at.front.window.id || !sameSite(front.url, at.entry.url) || !(await this.isOwnTab(at.entry, front.title))) return;
    await this.ledger.update(at.entry.id, { url: front.url, title: front.title });
  }

  // Marks the page written in; every page of that browser when which one cannot be told: none of them may lose a text.
  // cardId: the text was that answer's and nothing else. It only counts in a project's browser and on a page surely known;
  // anything else keeps the page for good.
  async typed(cardId = null) {
    const entries = await this.mine();
    if (!entries.length) return;
    const own = await this.own.inFront().catch(() => null);
    if (own) return this.own.typed(own);
    const front = await this.front().catch(() => null);
    const window = frontOf(await this.driver.windows?.().catch(() => []) || []);
    const app = window && entries.find((entry) => entry.kind === "window" && entry.windowId === window.id);
    if (app) await this.ledger.update(app.id, { hasTyped: true });
    if (window && !isBrowser(window)) return;
    const pages = entries.filter((entry) => entry.kind === "page");
    const known = front ? pages.filter((entry) => isSamePage(entry, front)) : [];
    const written = known.length ? known : pages.filter((entry) => !window || entry.browser === browserOf(window));
    if (cardId && known.length === 1 && known[0].browser.includes("#")) return this.ledger.update(known[0].id, { cards: { ...known[0].cards, [cardId]: false } });
    for (const entry of written) await this.ledger.update(entry.id, { hasTyped: true });
  }

  // The answer was read on the page: only for the very page it was typed in, still surely known.
  async confirmed(cardId) {
    const front = (await this.mine()).some((entry) => entry.cards?.[cardId] === false) ? await this.front() : null;
    const known = front ? (await this.mine()).filter((entry) => entry.kind === "page" && isSamePage(entry, front)) : [];
    if (known.length === 1 && known[0].cards?.[cardId] === false) await this.ledger.update(known[0].id, { cards: { ...known[0].cards, [cardId]: true } });
  }

  async asked() {
    const at = await this.entryInFront();
    if (at) await this.ledger.update(at.entry.id, { isAsked: true });
  }

  async answered() {
    for (const entry of (await this.mine()).filter((one) => one.isAsked)) await this.ledger.update(entry.id, { isAsked: false });
  }

  // why: what the agent says the person needs these pages for; the app shows it.
  async keep(why = "") {
    for (const entry of await this.mine()) {
      this.report(entry, "kept");
      await this.ledger.update(entry.id, { isKept: true, why });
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
    const left = new Map(entries.map((entry) => [entry.id, entry.isKept ? "kept" : entry.isAsked ? "asked" : entry.isDoubtful ? "twin"
      : entry.isHeldByPage && !this.isForced ? "leavePage" : isTyped(entry) && !this.isForced ? "typed" : "unseen"]));
    let failed = new Set();
    try {
      await this.session.assertUnlocked();
      await this.closeOwn(entries.filter((entry) => entry.kind === "own"), left, check);
      await this.closeAppWindows(entries.filter((entry) => entry.kind === "window"), left, check);
      const opened = entries.filter((entry) => entry.kind === "page");
      await this.closePages(opened, left, check);
      // A failure is a tab or a window seen still there once the pass is over: one cut short, or that could not look, proves nothing.
      const there = await this.recount(opened, left, check);
      failed = new Set(entries.filter((entry) => entry.kind !== "page" || there.has(entry.id)).map((entry) => entry.id));
    } finally {
      for (const entry of entries) {
        if (!left.has(entry.id)) continue;
        this.report(entry, left.get(entry.id));
        // Tried again at the next pass; never for a page that may be one of the person's own tabs.
        const isWhose = entry.isDoubtful || left.get(entry.id) === "touched" || left.get(entry.id) === "twin";
        if (!entry.isKept && !entry.isAsked) await this.ledger.update(entry.id, { triedAt: this.ledger.now(), tries: isWhose ? 0 : (entry.tries || 0) + (failed.has(entry.id) ? 1 : 0), why: left.get(entry.id) }, { isQuiet: true });
      }
    }
    return [...left.values()];
  }

  async closeOwn(entries, left, check) {
    const home = entries.length ? (await this.frontWindow())?.id : null;
    for (const entry of entries.filter((one) => !one.isKept && !(one.isAsked && !this.isSweep))) {
      check();
      const reason = await this.own.close(entry, check);
      if (reason === null || reason === "gone") await this.closed(entry, left, reason);
      else left.set(entry.id, reason);
    }
    check();
    if (home && await this.own.isOpen(home)) await this.session.showWindow(home).catch(() => false);
  }

  async closeAppWindows(entries, left, check) {
    for (const entry of entries) {
      const window = (await this.driver.windows()).find((one) => one.id === entry.windowId && one.appId === entry.appId);
      if (window && (entry.isKept || (isTyped(entry) && !this.isForced) || !this.driver.closeWindow)) { if (isTyped(entry)) left.set(entry.id, "typed"); continue; }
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
  async tabsAcross(id, title, check) {
    const windows = await this.driver.windows();
    const wanted = windows.find((window) => window.id === id);
    let total = 0;
    for (const window of windows.filter((one) => wanted && browserOf(one) === browserOf(wanted) && !isPopup(one, windows))) {
      check();
      const count = !window.isMinimized && await this.show(window.id) ? await this.tabsTitled(title) : null;
      if (count === null) return null;
      total += count;
    }
    return await this.show(id) ? total : null;
  }

  // Why copies, or a single page, stay beyond what the page itself says. opened: every page entry, as `done` began.
  async doubt(entry, pages, opened, left, id, title, check) {
    const isSure = await this.sureSince();
    const isSingle = opened.filter((one) => isCopy(one, entry)).length === 1;
    if ((this.isSweep || !isSingle) && !isSure(entry)) return "touched";
    if (isSingle) return await this.tabsAcross(id, title, check) === 1 ? null : "twin";
    const copies = pages.filter((one) => left.has(one.id) && isCopy(one, entry) && isSure(one)).length;
    const tabs = await this.tabsTitled(title);
    return tabs === null || tabs > copies ? "twin" : null;
  }

  // The person asked: only a tab that may be their own stays, one more under this title than agents opened.
  async doubtForced(entry, seen, id, check) {
    const known = (await this.ledger.load()).filter((one) => one.kind === "page" && one.browser === entry.browser && [one.title, one.seenTitle].some((title) => title && plainTitle(title) === plainTitle(seen.title))).length;
    const tabs = await this.tabsAcross(id, seen.title, check);
    return tabs === null ? "unread" : tabs > Math.max(known, 1) ? "twin" : null;
  }

  // The names of the buttons now in front.
  async buttons() {
    const page = await this.driver.readPage?.().catch(() => null);
    return (page?.controls || []).filter((control) => control.tag === "button");
  }

  // "Leave this page?", asked by the browser once the tab was told to close: the person already said yes. Only a button that
  // was not there before, and the only one of its kind. -> true once it was pressed.
  async leavePage(id, before, check) {
    if (!this.isForced) return false;
    const found = (await this.buttons()).filter((control) => LEAVE.test(String(control.label || "").trim()));
    if (found.length !== 1 || before.some((control) => LEAVE.test(String(control.label || "").trim()))) return false;
    const point = { x: found[0].x, y: found[0].y };
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !await this.session.assertNotDenied(null, [point]).then(() => true, () => false)) return false;
    const windows = await this.driver.windows();
    const browser = browserOf(windows.find((one) => one.id === id) || {});
    if (!(await this.session.windowsUnder(windows, point)).every((window) => window && browserOf(window) === browser)) return false;
    check();
    await this.driver.move(point);
    check();
    await this.driver.button("left", true);
    await this.driver.button("left", false);
    await pause(this.settleMs);
    return true;
  }

  async closePages(entries, left, check) {
    const pages = entries.filter((entry) => !entry.isKept && !entry.isAsked && !entry.isDoubtful);
    if (!pages.length || !this.canSee || !this.driver.readDocument) return;
    const browsers = pageWindows(await this.driver.windows()).filter((window) => !window.isMinimized);
    const home = frontOf(await this.driver.windows())?.id;
    for (const { id } of browsers) {
      if (!pages.some((entry) => left.has(entry.id))) break;
      check();
      if (await this.show(id)) await this.closeIn(id, pages, entries, left, check);
    }
    check();
    if (home) await this.session.showWindow(home).catch(() => false);
  }

  // One browser window: the tab in front, then each other tab that goes by the title of a page still to close, then
  // the tab that was in front again. A window that cannot say which tab that is gets no walk.
  async closeIn(id, pages, opened, left, check) {
    const first = await this.strip(id);
    let homeAt = first ? first.findIndex((control) => control.checked) : -1;
    const homeLabel = first?.[homeAt]?.label;
    const canWalk = homeAt >= 0;
    const seenTo = new Set();
    const clicked = new Set();
    const until = Date.now() + WALK_MS;
    let visits = 0;
    while (pages.some((entry) => left.has(entry.id)) && Date.now() < until) {
      check();
      if (!await this.show(id)) break;
      const seen = await this.driver.readDocument().catch(() => null);
      const entry = seen && pages.find((one) => left.has(one.id) && !seenTo.has(one.id) && one.url === seen.url)
        || (this.isForced && seen && pages.find((one) => left.has(one.id) && !seenTo.has(one.id) && clicked.has(one.id) && sameSite(one.url, seen.url) && plainTitle(one.title) === plainTitle(seen.title)));
      if (entry) {
        const at = (await this.strip(id))?.findIndex((control) => control.checked) ?? -1;
        if (!await this.closeFront(id, entry, seen, pages, opened, left, check)) seenTo.add(entry.id);
        else if (at >= 0 && at <= homeAt) homeAt = at === homeAt ? -1 : homeAt - 1;
        continue;
      }
      if (!canWalk || visits >= MAX_TAB_VISITS) break;
      const tabs = await this.strip(id);
      if (!tabs) break;
      const next = pages.find((one) => left.has(one.id) && !seenTo.has(one.id) && !clicked.has(one.id)
        && tabs.some((control) => !control.checked && isTitled(control, one.title)));
      if (!next) break;
      clicked.add(next.id);
      const matches = tabs.filter((control) => isTitled(control, next.title));
      // A page opened once with two tabs under its title: one of them is the person's, neither is tried.
      if (matches.length > 1 && opened.filter((one) => isCopy(one, next)).length === 1) { left.set(next.id, "twin"); continue; }
      visits += 1;
      if (!await this.selectTab(id, matches.filter((control) => !control.checked).at(-1), check)) break;
    }
    check();
    if (!canWalk || homeAt < 0 || !await this.show(id)) return;
    const tabs = await this.strip(id);
    const named = (tabs || []).filter((control) => control.label === homeLabel);
    const back = tabs?.[homeAt]?.label === homeLabel ? tabs[homeAt] : named.length === 1 ? named[0] : null;
    if (back && !back.checked) await this.selectTab(id, back, check);
  }

  // Closes the tab in front, the agent's own `entry`, unless something says to keep it. -> true once it is gone.
  async closeFront(id, entry, seen, pages, opened, left, check) {
    // Asked again before each one: a hand on the computer, or a new tab, can come at any time.
    const reason = this.isForced ? await this.doubtForced(entry, seen, id, check) : keepReason(entry, seen) || await this.doubt(entry, pages, opened, left, id, seen.title, check);
    if (reason) {
      left.set(entry.id, reason);
      // For the recount only: the title it opened with stays the one that says whether a tab may be closed.
      if (!isNoTitle(seen.title)) await this.ledger.update(entry.id, { seenTitle: seen.title });
      return false;
    }
    const tabs = await this.tabsTitled(seen.title);
    const before = this.isForced ? await this.buttons() : [];
    await this.session.assertNotDenied();
    check();
    if (frontOf(await this.driver.windows())?.id !== id) return false;
    await this.driver.press(this.chord("w"));
    await pause(this.settleMs);
    // A twin of the agent's own can show next: only the count says whether this one left.
    const stillThere = async () => {
      const after = await this.front().catch(() => null);
      const remaining = after?.window.id === id && isSamePage({ url: seen.url, title: seen.title }, after) ? await this.tabsTitled(seen.title) : 0;
      return remaining === null || (remaining >= tabs && tabs > 0);
    };
    if (await stillThere() && !(await this.leavePage(id, before, check) && !await stillThere())) {
      // Still there: the page asked to stay. Escape answers "stay".
      check();
      await this.driver.press("Escape");
      left.set(entry.id, "leavePage");
      await this.ledger.update(entry.id, { isHeldByPage: true });
      return false;
    }
    await this.closed(entry, left);
    return true;
  }

  // What `done` says stays open comes from the tabs as they are now, not from the ledger: a tab closed by hand is gone.
  // A browser with a window that cannot be read keeps its entries.
  // isPassive: nothing is brought to the front, so only the window the person is looking at can answer.
  async recount(entries, left, check, { isPassive = false } = {}) {
    const pending = entries.filter((entry) => left.has(entry.id) && !isNoTitle(entry.title));
    const there = new Set();
    if (!pending.length || !this.canSee || !this.driver.readPage) return there;
    const windows = pageWindows(await this.driver.windows());
    const home = frontOf(await this.driver.windows())?.id;
    const browsers = new Map();
    for (const window of windows) {
      check();
      const name = browserOf(window);
      const tabs = !window.isMinimized && (isPassive || await this.show(window.id)) ? await this.strip(window.id) : null;
      browsers.set(name, tabs && browsers.get(name) !== null ? [...(browsers.get(name) || []), ...tabs] : null);
    }
    check();
    if (home && !isPassive) await this.session.showWindow(home).catch(() => false);
    const counted = new Map();
    for (const entry of pending) {
      const tabs = browsers.has(entry.browser) ? browsers.get(entry.browser) : [];
      if (tabs === null) continue;
      const key = `${entry.browser}\n${plainTitle(entry.title)}`;
      const open = tabs.filter((control) => [entry.title, entry.seenTitle].some((title) => title && isTitled(control, title))).length;
      if (!open) {
        // Nowhere to be found: the ledger only holds what is there.
        await this.closed(entry, left, "gone");
        continue;
      }
      counted.set(key, (counted.get(key) || 0) + 1);
      if (counted.get(key) <= open) { there.add(entry.id); continue; }
      // More entries than tabs: of two for one address, one is gone. Otherwise which one is unknown, and none is announced.
      if (pending.some((one) => one !== entry && one.url === entry.url && one.browser === entry.browser && there.has(one.id))) await this.closed(entry, left, "gone");
      else left.delete(entry.id);
    }
    return there;
  }

  // Of the pages the person was told about, those no longer there leave the ledger, without touching any window.
  async forgetGone(entries) {
    if (!(await this.driver.windows()).length) return;
    await this.recount(entries, new Map(entries.map((entry) => [entry.id, ""])), () => {}, { isPassive: true });
  }

  // Brings this tab to the front for the person. -> false when it is not found.
  async reveal(entry, check) {
    if (entry.kind === "own") return this.own.reveal(entry, check);
    if (entry.kind === "window") return this.show(entry.windowId);
    for (const window of pageWindows(await this.driver.windows()).filter((one) => browserOf(one) === entry.browser)) {
      check();
      if (!await this.show(window.id)) continue;
      const tab = (await this.strip(window.id))?.find((control) => [entry.title, entry.seenTitle].some((title) => title && isTitled(control, title)));
      if (tab) return tab.checked === true || this.selectTab(window.id, tab, check);
    }
    return false;
  }
}
