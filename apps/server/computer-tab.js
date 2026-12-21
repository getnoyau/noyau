// SPDX-License-Identifier: AGPL-3.0-only
// The agent's browser when computer control is on: the founder's own Chrome driven through the real screen. It answers
// the same calls as a tab lent through the extension, so `noyau-browser` and every playbook work unchanged; the router
// below is the one place that decides between this, the extension and the isolated browser.
import { LentTab, fail } from "./lent-tabs.js";
import { missionBrowserUrl } from "./mission-browser/session.js";

const AT_POINT = /^@(\d{1,5}),(\d{1,5})$/;
const NAVIGATE_SETTLE_MS = 400;
const DECLINED_REOFFER_MS = 30 * 60_000;
const MAX_SCROLL_PX = 5000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const NOT_AT_POINT = "In the founder's Chrome a control is named by its position: use the @x,y that read shows (click @120,340), or click x y from a screenshot.";

export class ComputerTab extends LentTab {
  constructor({ sessionId, profileId, url, now, screenControl }) {
    super({ sessionId, profileId, tokenId: "computer", url, title: "", now, mode: "lend" });
    this.screenControl = screenControl;
    this.computer = true;
  }

  get screen() {
    return this.screenControl.get(this.sessionId);
  }

  // One shared state: who drives and what is asked live in the screen session.
  get controller() { return this.screen?.controller || "agent"; }
  set controller(_value) { /* the screen session owns it */ }
  get ask() { return this.screen?.ask || null; }

  state() {
    const session = this.screen;
    return {
      lent: true, computer: true, handover: false, requested: false, url: this.url, title: this.title, site: this.url ? new URL(this.url).origin : "",
      controller: this.controller, startedAtMs: this.startedAtMs, steps: (session?.steps || this.steps).slice(-10), remote: "on",
      widthPx: session?.screen.widthPx || null, heightPx: session?.screen.heightPx || null, ask: session?.askView() || null, askWithdrawn: false,
      botCheck: null, canGoBack: true, vaultDraft: this.vaultDraft, vaultSaved: this.vaultSaved || null, approval: null,
    };
  }

  askView() {
    return this.screen?.askView() || null;
  }

  async session() {
    return this.screenControl.acquire(this.sessionId);
  }

  requestUser(reason) {
    const session = this.screen;
    if (!session) throw fail("The screen is not open.", 404);
    return session.requestUser(reason);
  }

  waitForAsk(id, waitMs) { return this.screen.waitForAsk(id, waitMs); }
  cancelAsk(id) { return this.screen.cancelAsk(id); }
  setController(controller, options) { return this.screen.setController(controller, options); }
  signal() { /* no extension to message */ }
  changed() { /* the screen session broadcasts its own state */ }

  assertAgentCanAct(actor) {
    if (actor === "agent" && this.controller === "user") throw fail("The user has taken the screen back (taken over). Stop acting and wait for their message.", 409, "taken-over");
  }

  // @x,y of the last read, or nothing (act on what is focused).
  pointOf(selector) {
    if (!selector) return null;
    const match = AT_POINT.exec(String(selector).trim());
    if (!match) throw fail(NOT_AT_POINT, 400);
    return { x: Number(match[1]), y: Number(match[2]) };
  }

  async act(actor, rawAction) {
    const action = rawAction || {};
    const session = await this.session();
    const step = (detail) => session.act(actor, detail);
    switch (action.type) {
      case "navigate": {
        const target = missionBrowserUrl(action.url, []);
        if (!target) throw fail("Only http(s) addresses are allowed, and never Noyau itself.", 400);
        const done = await step({ type: "open", url: target.toString() });
        this.url = target.toString();
        await pause(NAVIGATE_SETTLE_MS);
        return done;
      }
      case "click": {
        const point = action.selector ? this.pointOf(action.selector) : { x: action.x, y: action.y };
        return step({ type: "click", ...point, ...(action.intent ? { intent: action.intent } : {}) });
      }
      case "type": {
        const point = this.pointOf(action.selector);
        if (point) await step({ type: "click", ...point });
        // A secret never reaches here: fill-secret does its own typing and logging.
        return step({ type: "type", text: String(action.text ?? "") });
      }
      case "press": return step({ type: "press", key: String(action.key || ""), ...(action.intent ? { intent: action.intent } : {}) });
      case "scroll": return step({ type: "scroll", deltaY: Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Number(action.deltaY) || 0)) });
      case "back": return step({ type: "press", key: "Alt+Left" });
      case "forward": return step({ type: "press", key: "Alt+Right" });
      case "reload": return step({ type: "press", key: "F5" });
      default: throw fail("Unknown browser action.", 400);
    }
  }

  async input() {
    throw fail("Take the screen to act yourself.", 409);
  }

  async read() {
    const session = await this.session();
    const { page } = await session.act("agent", { type: "read" });
    this.url = page.url || this.url;
    this.title = page.title || "";
    return {
      url: this.url, title: this.title, text: String(page.text || ""), isTruncated: false, untrusted: true,
      ...(page.note ? { note: page.note } : {}),
      controls: (page.controls || []).map((control) => ({ tag: control.tag, type: control.type || "", label: control.label || "", href: "", selector: "", center: { x: Math.round(control.x + control.width / 2), y: Math.round(control.y + control.height / 2) }, ...(control.checked === undefined ? {} : { checked: control.checked }) })),
    };
  }

  async screenshotPng() {
    const session = await this.session();
    return (await session.screenshot()).data;
  }

  // The value goes from the vault to the keyboard only.
  async typeSecret(actor, selector, value) {
    const session = await this.session();
    await session.fillSecretAt(this.pointOf(selector), value);
  }

  async captureSecret(actor, { name, secret, selector }, store) {
    this.assertAgentCanAct(actor);
    const session = await this.session();
    const point = this.pointOf(selector);
    const value = String(await session.readValueAt(point) || "").trim();
    if (!value) throw fail("That element shows no value (the page may not expose it: select it and ask the founder).", 404);
    const saved = await store(value);
    this.logStep(actor, "save-secret", { name: saved.service, secrets: [secret], selector });
    return { name: saved.service, secret, saved: true, pending: Boolean(saved.pending) };
  }

  async upload() {
    throw fail("Pick the file with the page's own file dialog: click the upload control, then in the dialog press Control+l, type the file's full path and press Enter (noyau-screen).", 409);
  }

  stop() {
    this.stopped = true;
  }
}

// The one routing point: which browser an agent gets from `noyau-browser open`.
//   computer: the option is on, this computer has a desktop and the agent may use it -> the founder's Chrome on the screen
//   isolated: the run asked for it (--isolated) -> the server's own Chromium
//   otherwise: today's path (Chrome through the extension, else the isolated browser); where the computer would help,
//   the founder is offered the Enable card, once in a while.
export class ComputerBrowser {
  constructor({ screenControl, now = () => Date.now(), notifyEnable = async () => {} }) {
    Object.assign(this, { screenControl, now, notifyEnable });
    this.tabs = new Map();
    this.declined = new Map();
  }

  usable(sessionId) {
    const { available, masterEnabled } = this.screenControl.availability();
    return available && masterEnabled && this.screenControl.isEnabled(sessionId);
  }

  // A tab whose screen was switched off, stopped or closed no longer answers for the agent.
  get(sessionId) {
    const tab = this.tabs.get(sessionId);
    if (!tab) return null;
    if (tab.stopped || !this.usable(sessionId)) { this.tabs.delete(sessionId); return null; }
    return tab;
  }

  stop(sessionId) {
    const tab = this.tabs.get(sessionId);
    this.tabs.delete(sessionId);
    if (!tab) return false;
    tab.stop();
    void this.screenControl.release(sessionId);
    return true;
  }

  // -> the tab's state when this open goes to the computer, null when the caller continues with today's path.
  async route({ sessionId, profileId, body }) {
    const requested = body?.browser;
    if (requested === "isolated") return null;
    if (this.usable(sessionId)) {
      const target = missionBrowserUrl(body?.url || "https://www.google.com/", []);
      if (!target) throw fail("Only http(s) addresses are allowed, and never Noyau itself.", 400);
      const tab = this.tabs.get(sessionId) || new ComputerTab({ sessionId, profileId, url: target.toString(), now: this.now, screenControl: this.screenControl });
      this.tabs.set(sessionId, tab);
      await tab.act("agent", { type: "navigate", url: target.toString() });
      return { ...tab.state(), chrome: true };
    }
    this.offerEnable(sessionId);
    return null;
  }

  offerEnable(sessionId) {
    const { available } = this.screenControl.availability();
    if (!available || !this.screenControl.canRequest(sessionId)) return;
    if (this.now() - (this.declined.get(sessionId) || 0) < DECLINED_REOFFER_MS) return;
    if (this.screenControl.pendingRequests().some((request) => request.sessionId === sessionId)) return;
    try {
      this.screenControl.requestEnable(sessionId);
      Promise.resolve(this.notifyEnable(sessionId)).catch(() => {});
    } catch { /* not offered: the agent carries on with its usual browser */ }
  }

  noteDeclined(sessionId) {
    this.declined.set(sessionId, this.now());
  }
}
