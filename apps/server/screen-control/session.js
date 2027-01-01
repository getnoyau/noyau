// SPDX-License-Identifier: AGPL-3.0-only
// One agent controlling this computer's screen: what it did, who drives now, and the live image the user watches.
// The user takes it back from Noyau, or by simply touching the real mouse or keyboard.
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { ACCEPT_IS_YOURS, Confirmations, confirmNeeded, wrongIntent } from "./confirm.js";
import { isSettingsApp } from "./settings-panels.js";
import { DENIED_SITE, DENIED_WINDOW, LAUNCHER_WINDOW, deniedSite, deniedWindow, PASSWORD_ASKED, isPasswordPrompt, DENIED_APP } from "./deny.js";
import { BrowserAsks, MAX_NOTE_CHARS } from "../mission-browser/ask.js";
import { encodeScreen } from "./image.js";
import { CHANGED_FRACTION, STALE_TARGET, changedFraction, hasChanged, targetBox } from "./steady.js";
import { parseCombo } from "./keys.js";
import { behindListRefusal, controlsNamed, isBehindList, isSignIn, isUnplaced, labelsSeen, rankOf, shownPage, signsInAt, unplacedRefusal } from "./labels.js";
import { noteShown } from "../mission-browser/secret-mask.js";
import { ADDRESS_LOST, NOT_IN_FRAME } from "../mission-browser/fill-site.js";
import { CODE_FIELD_KINDS, CODE_FIELD_UNSEEN, NOT_A_CODE_FIELD, NOT_A_PASSWORD_FIELD } from "../mission-browser/secrets.js";
import { CANCEL_POWER, focusToCancel, isCancel, isPowerChord, isPowerDialog } from "./power-choices.js";
import { POWER_STILL_OPEN, PowerGuard } from "./power-guard.js";
import { StopWindow } from "./stop-window.js";
import { TaskApproval } from "./task-approval.js";
import { BROWSERS, isWriting } from "./tidy.js";
import { leftOpenNote } from "./agent-windows.js";
import { UNATTENDED, bannerName, isWaived } from "./unattended.js";
import { AGENT_MAX_WIDTH_PX, scaledSize, toScreenPoint, toScreenRegion, toViewBox, windowAt } from "./scale.js";
import { httpError } from "../http-error.js";

const MAX_STEPS = 200;
const MAX_TYPED_CHARS = 2000;
const MAX_LOGGED_CHARS = 120;
const MAX_WAIT_MS = 10_000;
const MAX_CLICKS = 3;
const NOTCH_PX = 100;
const MAX_NOTCHES = 30;
// A busy browser merges the wheel turns that arrive together, and moves by one screen at most for all of them.
const NOTCH_GAP_MS = 25;
const DRAG_STEPS = 20;
const DRAG_STEP_MS = 12;
// Toolkits need to see the pointer arrive before the button goes down.
const CLICK_SETTLE_MS = 40;
// GTK 3 ignores a click let go within 500 ms of the one that opened the menu: the entry lights up and nothing happens.
const CLICK_GAP_MS = 550;
const WAIT_SLICE_MS = 100;
// A screenshot asked right after an action shows its effect, not the app still handling it.
const SCREENSHOT_SETTLE_MS = 350;
// A shaken desk moves an optical mouse by a few events: only a real movement takes the screen back.
const MOTION_EVENTS_TO_TAKE = 6;
const MOTION_WINDOW_MS = 400;
// The hand that just clicked "Give back" on this computer is still on the mouse.
const HAND_BACK_GRACE_MS = 2500;
// After an answer the hand is still on the mouse.
const ANSWER_GRACE_MS = 6000;
// The focus moves a moment after the click or Tab that asked for it.
const FOCUS_SETTLE_MS = 120;
const FRAME_INTERVAL_MS = 700;
const USER_FRAME_INTERVAL_MS = 350;
const MIN_FRAME_WIDTH_PX = 240;
const MAX_FRAME_WIDTH_PX = 2560;
const BUTTONS = new Set(["left", "middle", "right"]);
export const MODES = ["supervised", "autonomous"];
// What changes something on screen: in Supervised mode each of these shows for a moment, and the founder can stop it.
const MUTATING = new Set(["click", "type", "press", "scroll", "drag"]);
export const needsPlan = (type) => MUTATING.has(type) || type === "open-app";
// Text longer than this goes through the clipboard; so does any non-ASCII text.
const PASTE_FROM_CHARS = 40;
const VERIFY_SETTLE_MS = 250;
// How long an action may take to show something, and how often the screen is looked at meanwhile.
const EFFECT_WAIT_MS = 1000;
const EFFECT_POLL_MS = 150;
const MIN_ASK_WORDS = 3;
// Scripts written without spaces: characters are counted there.
const MIN_ASK_UNSPACED_CHARS = 6;
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/gu;
// Never repeated for the agent: a second click could pay or post twice.
// Windows answers "done" to a request to open a page even when nothing opened.
const OPEN_UNCHECKED = "Windows does not say whether the page opened: take a screenshot and check before going on.";
const NO_EFFECT = {
  click: "Nothing visible changed. Do not click again at once: it may have worked without showing it. Look at the screen, then try another way (the exact control, the keyboard, bringing its window to the front).",
  press: "Nothing visible changed. The key may have gone to another window, or have nothing to do here. Look at the screen before pressing it again.",
  scroll: "Nothing moved: this is the end, or the pointer is not over the part that scrolls. Give the place to scroll with x and y.",
  drag: "Nothing visible changed. Look at the screen: the start of the drag may not be on the thing to move.",
};
// What an Enter opens needs a moment to show.
const ENTER_SETTLE_MS = 300;
const MAX_QUOTED_CHARS = 40;
// A menu that has just been opened takes a moment to be in the accessibility tree.
const NAMED_TRIES = 4;
const NAMED_RETRY_MS = 400;
// A window too large to be read takes several seconds each time.
const PARTIAL_TRIES = 2;
const LAST_ACTION_MS = 2000;
// What the agent said it was about to do explains the action that follows, not one half an hour later.
const NOTE_KEPT_MS = 5 * 60_000;
export const PLAN_NEEDED = "Supervised mode: show your plan first. Run noyau-screen plan \"1. first step\" \"2. second step\" (or noyau-browser confirm plan \"...\"), wait for the founder's approval, then act. In Autonomous mode there is no plan to approve.";

// What a driver does not name is as on Linux and Windows.
const SHORTCUTS = { selectAll: "Control+a", back: "Alt+Left", forward: "Alt+Right", reload: "F5", closeWindow: "Alt+F4" };
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const TAKEN_OVER = "The user has taken the screen back (taken over). Stop acting on it and do not retry: wait, without working on this step, for the message saying they gave it back; then take a new screenshot before acting.";
// GNOME fades its dialogs in 100 ms and its menus in 150 ms.
const POWER_FADE_MS = 300;
// Actions that touch nothing: listing windows, switching to one, waiting.
const UNGUARDED = new Set(["windows", "focus", "wait", "release", "open", "open-app"]);
// Actions that bring something up on the screen: they wait for a resumed session, like a press.
const OPENING = new Set(["open", "open-app"]);
const LOCKED = "The screen is locked. Never type its password: run ask \"Unlock the screen\" and wait.";

export const PASSWORD_FIELD = "This is a password field: nothing was typed. Never type a password or a code: run ask \"<what to fill in>\" and wait.";
const LOOK_FIRST = "You acted and have not looked at the result yet. Take a screenshot or read the page, try another way if it did not work, and ask only for what you cannot do yourself.";
const RESUME_FIRST = "The person had the screen since your last look, so nothing was done. Take a screenshot or read the page, then go on from what it shows: do not start over, reopen your first page or redo what they did.";
const SCREEN_LOST = "Another agent had the screen since your last look, so nothing was done. Take a screenshot or read the page, bring your own window or page back in front, then go on from what it shows.";
const RESUME_HINT = "The person had the screen. This is the state they left: go on from it, do not start over or redo what they did.";
// An agent brings its own page forward. Words for a browser tab in the app's four languages; the Tab key is another thing.
const TAB_WORDS = /\bonglets?\b|\btabs?\b(?! key)|\bpestañas?\b|\breitern?\b/iu;
const TAB_ASK = "Never send the person to a tab: bring your page in front yourself (open <its address> shows the one already there, or click its tab), then ask only for what they have to do on it, without naming a tab. Another page is another ask.";
const VAGUE_ASK = "Say exactly what the person has to do, in one short sentence: \"Type the code sent to your phone, then give the screen back\".";
const LEFT_ALREADY = "The settings page is not in front any more, so the key was not pressed. Take a screenshot before acting.";
const UNREADABLE = "The system did not say what is on the screen (window in front, lock or password field), so nothing was done. Wait two seconds and try again; if it goes on, run ask \"<what to do>\" and wait.";
// Only a sentence the driver wrote for the agent passes; its technical errors do not.
const unreadable = (error) => { throw httpError(error?.isForAgent ? error.message : UNREADABLE, 503); };

const SHOW_TURNS = 12;
const centerOf = ({ x, y, width, height }) => ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) });
// onStop: the user pressed the stop shortcut; openPage(url): opens a page in the founder's signed-in Chrome, gives its site;
// onActionStopped(): the user stopped an announced action within its 3 seconds; getGrant(): the owner's "Full autonomy" while it
// lasts, else null; getMode(): the mode once it has ended; onUnasked(kind): something was done that would have needed a card.
export class ScreenSession {
  constructor({ sessionId, driver, now = () => Date.now(), onStep = () => {}, onStop = () => {}, openPage = null, browserOfPage = null, postOf = null, mode = "supervised", onMode = () => {}, onKept = null, onActionStopped = () => {}, refuseWindow = null, cardOfWrite = null, getGrant = () => null, getMode = () => "supervised", onUnasked = () => {} }) {
    this.onKept = onKept;
    Object.assign(this, { getGrant, getMode, onUnasked });
    this.unaskedNow = [];
    this.unaskedNotes = new Map();
    this.unaskedCount = 0;
    Object.assign(this, { sessionId, driver, now, onStep, onStop, openPage, browserOfPage, postOf, onMode, onActionStopped, refuseWindow, cardOfWrite });
    this.openedAtMs = now();
    this.mode = MODES.includes(mode) || (mode === UNATTENDED && getGrant()) ? mode : "supervised";
    this.planApproved = false;
    this.stopWindow = new StopWindow({ now, onChange: () => this.broadcast("state", this.state()) });
    // Follows the calls made by a batch, so an action sent by someone else meanwhile is not taken for one of its steps.
    this.batchScope = new AsyncLocalStorage();
    this.announcements = Promise.resolve();
    // Fingerprint of the last image the agent saw: each action is logged with what it was based on.
    this.lastShot = null;
    this.looked = null;
    this.staleRefusals = 0;
    this.controller = "agent";
    // null until the session is kept: nothing is announced during the check that nobody is at the computer.
    this.agentName = null;
    // Why the user drives: "noyau" (Take back), "input" (real mouse or keyboard), "ask" (the agent asked).
    this.takenBy = null;
    this.isKeptWaiting = false;
    // Its card ended without an answer because another agent wanted the screen, and it has not looked since.
    this.hasLostScreen = false;
    this.lastInputAtMs = null;
    this.steps = [];
    this.subscribers = new Map();
    this.asks = new BrowserAsks({ now });
    this.confirmations = new Confirmations({ now });
    this.task = new TaskApproval(this);
    this.powerGuard = new PowerGuard({
      driver, now, isAgentTurn: () => this.controller === "agent",
      run: (work) => { const run = this.queue.then(work); this.queue = run.catch(() => {}); return run; },
      onClosed: (isClosed) => this.logStep("agent", isClosed ? "power-closed" : "power-not-closed"),
    });
    this.screen = { widthPx: 0, heightPx: 0 };
    this.lastFrame = null;
    this.isScreenLocked = false;
    this.lastActiveAtMs = now();
    this.lastActionAtMs = 0;
    this.graceUntilMs = 0;
    this.lastPressAtMs = -Infinity;
    this.motion = { count: 0, sinceMs: 0 };
    // Bumped on every change of hands: an action started before it stops at its next step.
    this.turn = 0;
    // What the agent is told at its first look after the person had the screen, and whether that look is still to come.
    this.handBack = null;
    this.mustLook = false;
    this.interrupted = "";
    this.frontTitle = "";
    this.queue = Promise.resolve();
    this.frameTimer = null;
    this.isClosed = false;
    // Set by the manager: what this agent opened, and closes when it is done (tidy.js).
    this.tidy = null;
  }

  async start() {
    await this.driver.open((kind) => this.physicalInput(kind));
    this.screen = await this.driver.size();
    return this;
  }

  get ask() {
    return this.asks.current;
  }

  askView() {
    return this.ask ? { ...this.ask, screen: true } : null;
  }

  state() {
    return {
      controller: this.controller,
      takenBy: this.takenBy,
      isKeptWaiting: this.isKeptWaiting,
      isScreenLocked: this.isScreenLocked,
      widthPx: this.screen.widthPx,
      heightPx: this.screen.heightPx,
      steps: this.steps.slice(-10),
      ask: this.ask,
      confirm: this.confirmations.view(),
      mode: this.mode,
      unattended: this.unattendedView(),
      planApproved: this.planApproved,
      pendingStop: this.pendingStop,
      url: "",
    };
  }

  get pendingStop() { return this.stopWindow.view(); }

  unattendedView() {
    const grant = this.mode === UNATTENDED ? this.getGrant() : null;
    return grant && { untilMs: grant.untilMs, pays: grant.pays, count: this.unaskedCount };
  }

  // Asked for each action: the time can run out in the middle of a task.
  grant() {
    const grant = this.getGrant();
    if (!grant && this.mode === UNATTENDED) this.followMode(this.getMode(), { isEnded: true });
    return this.mode === UNATTENDED ? grant : null;
  }

  // Written once the action has run: what was refused on the way was not done.
  logUnasked() {
    const kinds = this.unaskedNow;
    this.unaskedNow = [];
    for (const kind of kinds) {
      const said = this.unaskedNotes.get(kind);
      this.unaskedNotes.delete(kind);
      this.unaskedCount += 1;
      this.onUnasked(kind);
      this.logStep("agent", "unasked", { kind, ...(said && this.now() - said.atMs < NOTE_KEPT_MS ? { note: said.summary } : {}) });
    }
  }

  isWatched() {
    return [...this.subscribers.values()].some(Boolean);
  }

  broadcast(event, payload, { isFrame = false } = {}) {
    for (const [listener, frameWidthPx] of this.subscribers) {
      if (isFrame && !frameWidthPx) continue;
      try { listener(event, payload); } catch { /* a closed stream drops itself on close */ }
    }
  }

  physicalInput(kind) {
    // Let go already: a person at the keyboard only ends the last look for a log out dialog.
    if (this.isClosed) {
      if (kind !== "motion") this.powerGuard.stop();
      return;
    }
    this.lastInputAtMs = this.now();
    if (kind === "stop") return this.onStop();
    if (this.controller === "user" || this.now() < this.graceUntilMs) return;
    if (kind === "motion") {
      const nowMs = this.now();
      if (nowMs - this.motion.sinceMs > MOTION_WINDOW_MS) this.motion = { count: 0, sinceMs: nowMs };
      this.motion.count += 1;
      if (this.motion.count < MOTION_EVENTS_TO_TAKE) return;
    }
    this.setController("user", { takenBy: "input" });
  }

  // isSeen: the caller has read the screen itself since the person acted (a captcha that is gone).
  // On the computer's own screen, for whoever looks at it: only while the agent is the one acting. Optional per driver.
  showBanner(name = this.agentName) {
    this.agentName = name;
    if (this.isClosed || name === null) return;
    this.driver.banner?.(this.controller === "agent" ? { name: bannerName(name, this.mode) } : null);
    this.keepDisplayOn();
  }

  // False for an agent that may only look, its plan not approved: another agent that needs the screen takes it at once.
  get holdsScreen() {
    return this.controller === "user" || this.mode !== "supervised" || this.planApproved;
  }

  keepDisplayOn() {
    if (!this.isClosed && this.agentName !== null) this.driver.keepAwake?.(this.controller === "agent" && this.holdsScreen);
  }

  // What outlives the screen of an agent whose plan is waiting, or approved while another agent works (manager.js).
  carried() {
    const { confirmations, asks, planApproved, steps, looked, lastShot, handBack, interrupted, mustLook, hasLostScreen } = this;
    // looked: a click from a picture taken before another agent worked is still compared with it.
    return { confirmations, asks, planApproved, steps, looked, lastShot, ...(handBack ? { handBack, interrupted, mustLook } : {}), ...(hasLostScreen ? { hasLostScreen, mustLook: true } : {}) };
  }

  // Since when nobody has answered what this agent waits for, nor touched the computer; null when nothing waits, when the person
  // has the screen on purpose, or when this system could not tell that they are using it. A plan holds no screen by itself.
  get unansweredSinceMs() {
    if (!this.driver.hearsPerson) return null;
    const card = this.controller === "agent" ? this.confirmations.view() : this.takenBy === "ask" ? this.ask : null;
    return card && card.kind !== "plan" ? Math.max(card.atMs, this.lastInputAtMs ?? 0) : null;
  }

  endUnanswered() {
    const message = `No answer after 5 minutes: another agent took the screen, and nothing was approved. Tell the person so in one line of your conversation. Wait until the screen is free, take a new screenshot, bring your page back in front, then ask again.${this.planApproved ? " Your plan stays approved for one hour." : ""}`;
    this.hasLostScreen = true;
    this.unansweredMessage = message;
    this.confirmations.endUnanswered(message);
    this.settleAsk("unanswered", { message });
    this.logStep("agent", "unanswered");
  }

  setController(controller, { note = "", takenBy = "noyau", isSeen = false } = {}) {
    if (!["agent", "user"].includes(controller)) throw httpError("Unknown controller.");
    const isChange = controller !== this.controller;
    this.controller = controller;
    this.takenBy = controller === "user" ? takenBy : null;
    this.isKeptWaiting = false;
    this.lastActiveAtMs = this.now();
    this.motion = { count: 0, sinceMs: 0 };
    if (isChange) {
      this.task.end("taken");
      this.turn += 1;
      this.isUnseen = false;
      if (controller === "user") this.leftTitle ??= this.frontTitle;
      else {
        const personNote = isSeen ? "" : String(note || "").trim().slice(0, MAX_NOTE_CHARS);
        this.handBack = { atMs: this.now(), fromTitle: this.handBack?.fromTitle ?? this.leftTitle ?? "", personNote: personNote || this.handBack?.personNote || "" };
        this.leftTitle = null;
        this.mustLook ||= !isSeen;
      }
      this.heldPointer = null;
      this.powerGuard.stop();
      this.driver.releaseAll().catch(() => {});
      this.showBanner();
    }
    if (controller === "agent") {
      this.graceUntilMs = this.now() + HAND_BACK_GRACE_MS;
      if (this.ask) this.settleAsk("done", { note: String(note || "").trim().slice(0, MAX_NOTE_CHARS) });
      if (isChange) this.noted("answered");
    }
    if (isChange && takenBy !== "ask") this.logStep("user", controller === "user" ? "take-back" : "give-back", controller === "user" ? { by: takenBy } : {});
    else this.broadcast("state", this.state());
    return this.state();
  }

  // The ledger is a help to tidy: it never fails or delays the refusal of an action.
  noted(what, ...args) {
    return Promise.resolve(this.tidy?.[what](...args)).catch((error) => console.warn(`[screen-control] tidy ${what} of ${this.sessionId}: ${error.message}`));
  }

  // At `done`: closes what this agent opened, or keeps it. -> the sentence about what stays open, "" when nothing does by doubt.
  async tidyUp({ isKeeping = false, why = "" } = {}) {
    if (!this.tidy || this.isClosed || this.controller !== "agent") return "";
    await this.queue;
    if (isKeeping) { await this.noted("keep", why); return ""; }
    if (this.mode === "supervised" && !this.planApproved) return leftOpenNote(await this.tidy.leave("noPlan"));
    const turn = this.turn;
    // Also stops when another session has waited long enough for the screen.
    const check = () => { if (this.turn !== turn || this.isClosed || this.isTidyOver) throw httpError(TAKEN_OVER, 409); };
    const reasons = await this.tidy.close(await this.tidy.mine(), check).catch((error) => { console.warn(`[screen-control] tidy of ${this.sessionId}: ${error.message}`); return null; });
    return leftOpenNote(reasons || (await this.tidy.mine()).map(() => "unseen"));
  }

  logStep(actor, action, detail = {}) {
    const step = { atMs: this.now(), actor, action, ...detail, ...(actor === "agent" && this.lastShot ? { shot: this.lastShot } : {}) };
    this.steps.push(step);
    if (this.steps.length > MAX_STEPS) this.steps.shift();
    this.onStep(step);
    this.broadcast("step", step);
    this.broadcast("state", this.state());
    return step;
  }

  // Another window was brought in front of the agent: what it saw last no longer holds.
  disturbed() {
    if (!this.isClosed) this.mustLook = true;
  }

  noteLook() {
    this.isUnseen = false;
    this.mustLook = false;
    this.hasLostScreen = false;
  }

  // Coordinates, plan and first page date from before the person acted.
  assertResumed() {
    const batch = this.currentBatch();
    if (batch && batch.turn !== this.turn) throw httpError(TAKEN_OVER, 409);
    if (this.mustLook && this.controller === "agent") throw httpError(this.hasLostScreen ? SCREEN_LOST : RESUME_FIRST, 409);
  }

  noteFront(window) {
    this.frontTitle = window && !deniedWindow(window) ? String(window.title || "").slice(0, MAX_LOGGED_CHARS) : "";
  }

  // Said once, with the look that shows it.
  takeHandBack() {
    const told = this.handBackView();
    this.handBack = null;
    this.interrupted = "";
    return told;
  }

  handBackView() {
    const { handBack, interrupted, frontTitle } = this;
    if (!handBack) return null;
    return {
      ...(handBack.fromTitle && frontTitle && handBack.fromTitle !== frontTitle ? { from: { title: handBack.fromTitle }, to: { title: frontTitle } } : {}),
      ...(handBack.personNote ? { personNote: handBack.personNote } : {}),
      ...(interrupted ? { interrupted } : {}),
      note: RESUME_HINT,
    };
  }

  // The words of a secret never come here: fill-secret has no text.
  noteInterrupted(what, isStarted) {
    const quoted = String(what).trim().slice(0, MAX_LOGGED_CHARS);
    this.interrupted = isStarted
      ? `"${quoted}" was cut when the person took the screen: it may be done, half done or not done. Check it on the screen before doing it again.`
      : `"${quoted}" was not done: the person took the screen before it started.`;
  }

  assertCanAct(actor) {
    if (this.isClosed) throw httpError("The screen is not being controlled.", 404);
    this.lastActiveAtMs = this.now();
    if (actor === "agent" && this.controller === "user") throw this.refuseTaken();
    if (actor === "user" && this.controller === "agent") throw httpError("Take the screen back before acting on it.", 409);
  }

  // Taken by a touch of the mouse or a key, perhaps without the person knowing: once the agent waits for it, that is said.
  refuseTaken() {
    if (this.takenBy === "input" && !this.isKeptWaiting) {
      this.isKeptWaiting = true;
      this.onKept?.();
      this.broadcast("state", this.state());
    }
    return httpError(TAKEN_OVER, 409);
  }

  // The person can show in clear what they type there: the agent gets no picture of it either. A desktop that does not answer
  // may be the one that asks.
  async assertNoPasswordAsked(windows, { isShellAsked = true } = {}) {
    if (!windows.some(isPasswordPrompt) && !(isShellAsked && await this.driver.isPasswordAsked?.().catch(unreadable))) return;
    this.logStep("agent", "denied", { reason: "password asked" });
    throw httpError(PASSWORD_ASKED, 403);
  }

  // Where an action presses, in screen pixels: a wheel turn without a place goes where the pointer already is.
  async pressedPoints(action) {
    const type = String(action?.type || "");
    const given = { click: [action], drag: [action?.from, action?.to], scroll: [action] }[type];
    if (!given) return [];
    if (type === "scroll" && (action.x === undefined || action.y === undefined)) return [await this.driver.pointer().catch(unreadable)];
    const screen = await this.driver.size();
    return given.map((point) => toScreenPoint(point || {}, screen, scaledSize(screen)));
  }

  // The window the list puts on top there, and the one the system would give the click to: a see-through overlay is listed
  // first and lets the click pass.
  async windowsUnder(windows, point) {
    const listed = windowAt(windows, point);
    if (!this.driver.windowAt) return [listed];
    const hit = await this.driver.windowAt(point).catch(unreadable);
    return [listed, hit && (windows.find((window) => window.id === hit.id) || hit)];
  }

  // -> { isForEnter }: the approval is still to be used, by the first Enter of this text. Never kept on the session: a screenshot
  // makes the same check while a text is being typed.
  // Never act on, or look at, a protected front window. The refusal is logged; nothing is clicked or typed.
  // Keys go to the front window, a click to the one under it: a window beside or above the front one is judged too.
  async assertNotDenied(action = null, points = null, { isRehearsal = false } = {}) {
    // An error is not "no window": without knowing the front window, none of the rules below can be applied.
    const windows = await this.driver.windows?.().catch(unreadable) || [];
    // Such a window takes the keyboard whichever one is in front, and GNOME's shell takes every click too.
    // The browser's own reads ask first (ComputerTab): they are not asked twice.
    await this.assertNoPasswordAsked(windows, { isShellAsked: !(action?.type === "read" && action.isInternal) });
    const front = windows.find((window) => window.isActive);
    this.noteFront(front);
    const places = points || await this.pressedPoints(action);
    const pressed = await Promise.all(places.map((point) => this.windowsUnder(windows, point)));
    const targets = [...new Set([front, ...pressed.flat()])].filter(Boolean);
    const opened = this.trackOpenedWindows(windows);
    this.powerGuard.seen(windows);
    // Which browser the action lands in: a project's own, or the person's (project-browser-rules.js).
    const outside = action && MUTATING.has(action.type) ? await this.refuseWindow?.(targets, action) : "";
    if (outside) { this.logStep("agent", "denied", { reason: "project-browser" }); throw httpError(outside, 403); }
    const reasons = targets.map((window) => deniedWindow(window, { ownTerminal: !this.driver.keepsOwnTerminalsOff && opened.has(window.id) })).filter(Boolean);
    // The most protected one names the refusal. Escape on a launcher alone only closes it.
    const reason = reasons.find((found) => found !== "launcher") || (isCancel(action) ? null : reasons[0]);
    // Escape is for a log out choice only when that choice surely has the keyboard: in a terminal it would stop an agent.
    if (reason && !(isCancel(action) && await this.hasPowerKeyboard(windows))) {
      this.logStep("agent", "denied", { reason });
      const dialog = windows.find(isPowerDialog);
      throw httpError(`${reason === "launcher" ? LAUNCHER_WINDOW : DENIED_WINDOW}${dialog ? focusToCancel(dialog) : ""}`, 403);
    }
    // A drag can touch two windows that need different approvals: it takes both.
    const judged = action ? await Promise.all(targets.map((window) => this.withPanel(window))) : [];
    const kinds = new Set(judged.map((window) => this.confirmations.needed(action, window)));
    kinds.delete(null);
    const shown = front ? judged[0] : null;
    // Once for a window: if the page is still there afterwards, the same key again asks.
    const chord = this.confirmations.leavingChord(action, shown, { isLauncherInFront: this.driver.isLauncherInFront, closeWindow: this.shortcut("closeWindow") });
    const exit = chord && `${front.id} ${chord}`;
    const isLeaving = Boolean(exit) && exit !== this.lastExit;
    if (isLeaving) kinds.delete("system");
    // Escape goes to such a choice, whatever the window below and whatever is declared. Some confirm by themselves: it never waits
    // for a card. One that cannot be read counts too, since Escape only cancels.
    const isCancelling = isCancel(action) && (kinds.size > 0 || this.confirmations.declaredKind(action) !== null) && await this.isPowerOffered(windows);
    if (isCancelling) kinds.clear();
    const isJudged = action && this.confirmations.canPress(action) && !isCancel(action);
    const isOffered = isJudged && await this.isPowerOffered(windows, action.type === "press" ? { press: String(action.key) } : {});
    if (isOffered || (isJudged && isPowerChord(action))) kinds.add("system");
    // The window's own kind decides: the founder must have approved what this page does, not only what the agent says it does.
    const declared = action && !isCancelling ? this.confirmations.declaredKind(action) : null;
    const grant = action ? this.grant() : null;
    const isAllWaived = isWaived(grant, declared) && [...kinds].every((kind) => isWaived(grant, kind));
    // "accept" says what is agreed to and nothing else: what the window pays, deletes or signs in to is declared, and logged, as such.
    const isAccepting = declared === "accept";
    if (isAccepting && signsInAt((await this.driver.readPage?.().catch(() => null))?.controls || [], places)) kinds.add("sign-in");
    if (declared && kinds.size && !kinds.has(declared) && (isAccepting || !isAllWaived)) {
      const [kind] = kinds;
      this.logStep("agent", "confirm-needed", { kind });
      throw httpError(wrongIntent(declared, kind), 403);
    }
    // Nothing on the screen needs it yet, so it is for the Enter of this text: used up when that Enter goes out, not before.
    const isForEnter = declared === "system" && !kinds.size && action.type === "type" && String(action.text ?? "").includes("\n");
    if (declared) kinds.add(declared);
    // A step of an approved list; never a choice to shut down.
    const isTasked = !isOffered && !isPowerChord(action) && this.task.permits(action);
    const isCovered = (kind) => kind === "system" && isTasked;
    const unapproved = [...kinds].filter((kind) => !isCovered(kind) && !this.confirmations.isApproved(kind));
    const missing = unapproved.find((kind) => !isWaived(grant, kind));
    if (missing) {
      this.logStep("agent", "confirm-needed", { kind: missing });
      const exitable = missing === "system" && !isOffered ? this.confirmations.exitOf(shown) : null;
      const leave = exitable && { ...exitable, chord: this.shortcut("closeWindow") };
      throw httpError(`${confirmNeeded(missing, { leave })}${missing === "system" ? this.task.why() : ""}${isOffered ? CANCEL_POWER : ""}`, 403);
    }
    if (isRehearsal || !action) return { isForEnter };
    // The checks above can take a second on a page that loads: the key must not reach what came in front meanwhile.
    if (isLeaving && (await this.driver.windows().catch(unreadable)).find((window) => window.isActive)?.id !== front.id) throw httpError(LEFT_ALREADY, 409);
    if (isForEnter) kinds.clear();
    this.unaskedNow = unapproved.filter((kind) => kinds.has(kind));
    for (const kind of kinds) if (!isCovered(kind)) this.confirmations.consume(kind);
    this.isSystemApproved = kinds.has("system") && !isTasked;
    if (isLeaving) this.logStep("agent", "leave", { key: chord });
    if (this.confirmations.canPress(action)) this.lastExit = isLeaving ? exit : null;
    return { isForEnter };
  }

  // The system's own menus and dialogs are not windows: only the driver can see that they offer to shut down or log out. A
  // desktop's own dialog counts wherever it is: XFCE's takes the keyboard without being the active window.
  async isPowerOffered(windows, input = {}) {
    if (windows.some((window) => !window.isMinimized && isPowerDialog(window))) return true;
    return this.driver.powerChoice ? this.driver.powerChoice(input).then((isOffered) => isOffered !== false, () => true) : false;
  }

  // Unlike isPowerOffered(): being on the screen is not enough, and one that cannot be read does not count.
  async hasPowerKeyboard(windows) {
    if (windows.some((window) => !window.isMinimized && window.takesKeyboard && isPowerDialog(window))) return true;
    if (!this.driver.powerChoice || !this.driver.powerTakesKeyboard) return false;
    const isOffered = () => this.driver.powerChoice({}).then((answer) => answer === true, () => false);
    if (!await isOffered()) return false;
    // One that fades out is still shown, but the window below has the keyboard again.
    await pause(POWER_FADE_MS);
    return isOffered();
  }

  // Before each Enter of a typed text, and before anything after an Enter: the words, or that Enter, can have opened such a
  // choice, where a space or a letter chooses too. An approval is for one press: only an Enter can use it.
  async assertNoPowerOffered(check, { typed, rest, isApprovedEnter = false, isForEnter = false }) {
    // Asked for an approved Enter too: the answer comes once a search has finished, and an Enter before that does nothing.
    const isOffered = await this.isPowerOffered(await this.driver.windows?.().catch(unreadable) || []);
    check();
    if (isApprovedEnter ? !isForEnter : !isOffered) return;
    const isApproved = rest.startsWith("\n") && this.confirmations.consume("system");
    const isUnasked = !isApproved && rest.startsWith("\n") && isWaived(this.grant(), "system");
    if (isUnasked) this.unaskedNow.push("system");
    if (isApproved || isUnasked) {
      this.isSystemApproved = true;
      return;
    }
    this.logStep("agent", "confirm-needed", { kind: "system" });
    throw httpError(`Typing stopped: ${JSON.stringify(typed.slice(-MAX_QUOTED_CHARS))} was typed, ${JSON.stringify(rest.slice(0, MAX_QUOTED_CHARS))} and what follows was not. ${confirmNeeded("system")}${CANCEL_POWER}`, 403);
  }

  // The settings app, with the id of the panel it shows when this system gives one (see settings-panels.js).
  async withPanel(window) {
    if (!isSettingsApp(window) || !this.driver.settingsPanel) return window;
    return { ...window, panel: await this.driver.settingsPanel(window).catch(() => null) };
  }

  // Windows that appeared between two guarded actions of the agent's own turn were opened by it: terminals it started may be
  // used, terminals that were already open (they may run agents) or that a person opened stay refused.
  trackOpenedWindows(windows) {
    this.openedWindows ||= new Set();
    const seen = this.seenWindows;
    if (seen && this.seenTurn === this.turn) for (const window of windows) if (!seen.has(window.id)) this.openedWindows.add(window.id);
    this.seenWindows = new Set(windows.map((window) => window.id));
    this.seenTurn = this.turn;
    return this.openedWindows;
  }

  // Only for the agent, never for someone watching: it may wake a display that is asleep.
  // Asked every time: an answer kept even for a second lets a picture or a key through right after a lock.
  async assertUnlocked() {
    if (await this.driver.isLocked({ canWake: true }).catch(unreadable)) throw httpError(LOCKED, 409);
  }

  // One action at a time, in order; "turn" makes a running one stop as soon as the screen changes hands.
  // recheck: the caller's own refusal, asked again once the 3 s of the announcement are over and after each Enter of a text.
  act(actor, action, { recheck = null, isByPerson = false } = {}) {
    if (actor === "user") this.lastInputAtMs = this.now();
    if (actor === "agent" && this.task.isNext(action)) return this.task.run({ recheck });
    const running = { turn: null, isStarted: false };
    const run = this.queue.then(async () => {
      this.assertCanAct(actor);
      if (actor === "agent") await pause(Math.max(0, this.graceUntilMs - this.now()));
      this.assertCanAct(actor);
      // From before the checks and the 3 s announcement: a change of hands at any moment since then cancels the action.
      const turn = this.turn;
      running.turn = turn;
      let verdict;
      let isRefused = false;
      this.unaskedNow = [];
      if (actor === "agent") {
        this.task.noteAction(action);
        const type = String(action?.type || "");
        // Trying to look is enough, even when it is then refused or fails: the agent must still be able to ask for help.
        if (type === "read" || type === "windows") { if (action.isInternal) this.isUnseen = false; else this.noteLook(); }
        if (MUTATING.has(type) || OPENING.has(type)) this.assertResumed();
        const notice = this.confirmations.canPress(action) ? this.powerGuard.takeNotice() : "";
        // The way to close it is not refused.
        if (notice && !(notice === POWER_STILL_OPEN && isCancel(action))) throw httpError(notice, 409);
        // Before the checks, which hold for the moment of the click.
        if (type === "click") await pause(Math.max(0, this.lastPressAtMs + CLICK_GAP_MS - performance.now()));
        await this.superviseThenGuard(`${type}${action?.text ? ` "${String(action.text).slice(0, 30)}"` : ""}${action?.key ? ` ${action.key}` : ""}${type === "open-app" ? ` "${String(action.name || "").slice(0, 30)}"` : ""}`, UNGUARDED.has(type) ? null : async (options) => {
          if (!options?.isRehearsal) await recheck?.();
          // Before the last check, so that nothing comes between it and the key.
          if (type === "press" && !options?.isRehearsal) await this.rememberScreen(actor, action);
          verdict = await this.assertNotDenied(action, null, options);
        }, { isMutating: needsPlan(type) });
      }
      this.screen = await this.driver.size();
      const check = () => { if (this.turn !== turn || this.isClosed) throw httpError(actor === "agent" ? TAKEN_OVER : "The agent has the screen again.", 409); };
      try {
        check();
        if (actor === "agent" && MUTATING.has(action?.type)) this.isUnseen = true;
        running.isStarted = true;
        const navigates = actor === "agent" && (action?.type === "click" || (action?.type === "press" && action.key === "Enter"));
        const from = navigates ? await this.noted("entryInFront") : null;
        // Of this action alone, never of its body: an agent's action cannot carry it.
        const detail = await this.perform(actor, action || {}, check, { ...verdict, recheck, isByPerson: actor === "user" && isByPerson === true });
        if (from) await this.noted("followed", from, action);
        if (actor === "agent" && isWriting(action)) await this.noted("typed", this.cardOfWrite?.(action) || null);
        const effect = actor === "agent" && NO_EFFECT[action?.type] && !action.skipsEffect ? await this.effectOf(action.type, check) : null;
        check();
        if (detail.silent) return { done: true };
        const step = this.logStep(actor, detail.action, { ...detail.fields, ...(this.task.permits(action) ? { approval: this.task.approvalId } : {}) });
        const handBack = actor === "agent" && ["read", "windows"].includes(action?.type) && !action.isInternal ? this.takeHandBack() : null;
        return { ...step, ...detail.result, ...effect, ...(handBack ? { handBack } : {}) };
      } catch (error) {
        isRefused = !running.isStarted || error.message === STALE_TARGET;
        // A text cut short is in the page all the same.
        if (actor === "agent" && running.isStarted && isWriting(action)) await this.noted("typed");
        throw error;
      } finally {
        if (!isRefused) this.logUnasked();
        // A person's drag in progress keeps its button down between the pointer actions.
        if (!(action?.type === "pointer" && action.phase !== "up" && this.heldPointer)) await this.driver.releaseAll().catch(() => {});
        if (actor === "agent" && this.confirmations.canPress(action)) this.powerGuard.pressed({ isApproved: this.isSystemApproved });
        this.lastActionAtMs = this.now();
      }
    });
    this.queue = run.catch(() => {});
    // A refusal says what is on the screen, and some of them send the agent to ask at once (a password field, a locked screen).
    return run.catch((error) => {
      if (actor === "agent") {
        this.isUnseen = false;
        const type = String(action?.type || "");
        if ((MUTATING.has(type) || OPENING.has(type)) && running.turn !== null && running.turn !== this.turn) this.noteInterrupted(`${type} ${action.text || action.key || action.url || action.name || ""}`, running.isStarted);
      }
      throw error;
    });
  }

  // Clicks the control of the window in front that shows this text, in any application the accessibility tree covers.
  clickNamed(name, { intent, button, count, recheck } = {}) {
    const label = String(name || "").trim();
    if (!label) throw httpError("Say which text the control shows.");
    if (this.task.isNext({ type: "click", label, intent, button, count })) return this.task.run({ recheck });
    return this.batch(`click "${label}"`, async () => {
      let page;
      let found = [];
      let partialReads = 0;
      let hasClosedList = false;
      for (let attempt = 0; attempt < NAMED_TRIES && partialReads < PARTIAL_TRIES && (!found.length || page.isPartial); attempt += 1) {
        if (attempt) await pause(NAMED_RETRY_MS);
        ({ page } = await this.act("agent", { type: "read", isInternal: true }));
        if (page.withoutPlaces) throw httpError(page.note, 404);
        if (page.isPartial) partialReads += 1;
        found = controlsNamed(page.controls, label);
        if (isUnplaced(page, found, label)) throw httpError(unplacedRefusal(page, label), 409);
        if (found.length && !page.isPartial && isBehindList(page, found[0])) {
          if (hasClosedList) throw httpError(behindListRefusal(label), 409);
          hasClosedList = true;
          await this.act("agent", { type: "press", key: "Escape", skipsEffect: true }, { recheck });
          await pause(NAMED_RETRY_MS);
          found = [];
          attempt -= 1;
        }
      }
            // The control that is meant may be the one that did not answer: a toolbar button of the same name would be clicked instead.
      if (page.isPartial) throw httpError(`${page.note} Nothing was clicked: "${label}" may be in the part that is missing. Take a screenshot and click it by its place.`, 409);
      if (!found.length) throw httpError(`No control shows "${label}" in the window in front (${page.title || "no title"}). ${labelsSeen(page.controls) ? `It has: ${labelsSeen(page.controls)}.` : page.note || "It names no control: use screenshots."}`, 404);
      let same = found.filter((control) => rankOf(control, label) === rankOf(found[0], label));
      // An open menu takes the next click: its entry is meant, not the toolbar button with the same name.
      if (same.some((control) => control.inMenu)) same = same.filter((control) => control.inMenu);
      const [target] = same;
      if (same.length > 1) throw httpError(`${same.length} controls match "${label}": ${same.slice(0, 5).map((control) => `[${control.tag}] ${control.label} at ${centerOf(control).x} ${centerOf(control).y}`).join(" ; ")}. Click the right one by its place.`, 409);
      const step = await this.act("agent", { type: "click", ...centerOf(target), button, count, ...(intent || isSignIn(target, page.controls) ? { intent: intent || "sign-in" } : {}) }, { recheck });
      return { ...step, control: { tag: target.tag, label: target.label } };
    });
  }

  // The picture an action is compared with, taken once the pointer has arrived: what lights up under it is not an effect.
  async rememberScreen(actor, action) {
    this.beforeAction = actor === "agent" && !action.skipsEffect ? await this.captured() : null;
  }

  async captured() {
    try { return await this.driver.capture(); } catch { return null; }
  }

  // {} when something changed, or when the screen could not be compared.
  async effectOf(type, check) {
    const before = this.beforeAction;
    this.beforeAction = null;
    if (!before) return {};
    for (const deadline = this.now() + EFFECT_WAIT_MS; ;) {
      await pause(EFFECT_POLL_MS);
      check();
      const after = await this.captured();
      if (!after || hasChanged(before, after)) return {};
      if (this.now() >= deadline) return { effect: "none", hint: NO_EFFECT[type] };
    }
  }

  async perform(actor, action, check, { isForEnter = false, recheck = null, isByPerson = false } = {}) {
    const view = actor === "agent" ? scaledSize(this.screen) : { ...this.screen, scale: 1 };
    const at = (point) => toScreenPoint(point, this.screen, view);
    const rounded = (point) => ({ x: Math.round(Number(point.x)), y: Math.round(Number(point.y)) });
    const type = String(action.type || "");
    if ((type === "click" || type === "drag") && action.fromShot) await this.assertTargetSteady(at(type === "drag" ? action.from || {} : action));
    if (type === "click") {
      const button = BUTTONS.has(action.button) ? action.button : "left";
      const count = Math.min(MAX_CLICKS, Math.max(1, Math.round(Number(action.count)) || 1));
      await this.driver.move(at(action));
      await pause(CLICK_SETTLE_MS);
      await this.rememberScreen(actor, action);
      check();
      for (let index = 0; index < count; index += 1) {
        check();
        this.lastPressAtMs = performance.now();
        await this.driver.button(button, true, { isByPerson });
        await this.driver.button(button, false);
        if (index < count - 1) await pause(CLICK_SETTLE_MS);
      }
      return { action: "click", fields: { ...rounded(action), ...(button === "left" ? {} : { button }), ...(count > 1 ? { count } : {}) } };
    }
    if (type === "move") {
      await this.driver.move(at(action));
      return { action: "move", fields: rounded(action) };
    }
    // The person's press-drag-release (a slider captcha): down, many moves along the path, up. Never the agent's.
    if (type === "pointer") {
      if (actor !== "user") throw httpError("Only the person at the screen can hold the pointer down.", 403);
      const phase = String(action.phase || "");
      if (!["down", "move", "up"].includes(phase)) throw httpError("Unknown pointer phase.");
      await this.driver.move(at(action));
      if (phase === "down") {
        await pause(CLICK_SETTLE_MS);
        await this.driver.button("left", true, { isByPerson });
        this.heldPointer = { from: rounded(action) };
        return { silent: true };
      }
      if (phase === "move") return { silent: true };
      await this.driver.button("left", false);
      const from = this.heldPointer?.from;
      this.heldPointer = null;
      return { action: "drag", fields: from ? { ...from, toX: rounded(action).x, toY: rounded(action).y } : rounded(action) };
    }
    if (type === "drag") {
      await this.driver.move(at(action.from || {}));
      await pause(CLICK_SETTLE_MS);
      await this.rememberScreen(actor, action);
      check();
      await this.drag(at(action.from || {}), at(action.to || {}), check, { isByPerson });
      return { action: "drag", fields: { ...rounded(action.from), toX: rounded(action.to).x, toY: rounded(action.to).y } };
    }
    if (type === "type") {
      const text = String(action.text ?? "").slice(0, MAX_TYPED_CHARS);
      if (!text) throw httpError("Nothing to type.");
      const before = actor === "agent" ? await this.driver.fieldValue?.() ?? null : null;
      await this.typeParts(actor, text, check, { isSystemApproved: action.intent === "system", isForEnter, recheck });
      // What the user types themselves (a code, a password) is never kept.
      const result = actor === "agent" ? { typed: await this.verifyTyped(text, before, check) } : undefined;
      return { action: "type", fields: actor === "agent" ? { text: text.slice(0, MAX_LOGGED_CHARS), ...(result.typed.check === "retyped" ? { retyped: true } : {}) } : {}, ...(result ? { result } : {}) };
    }
    if (type === "press") {
      // Letters, digits and paste write in a field too.
      const { key } = parseCombo(action.key);
      if (actor === "agent" && ([...key].length === 1 || key === "Insert" || key === "Space")) await this.assertNoPassword(check);
      await this.driver.press(action.key);
      return { action: "press", fields: actor === "agent" ? { key: String(action.key) } : {} };
    }
    if (type === "scroll") {
      const deltaY = Math.round(Number(action.deltaY)) || 0;
      if (!deltaY) throw httpError("Give the distance to scroll in pixels (negative = up).");
      if (action.x !== undefined && action.y !== undefined) await this.driver.move(at(action));
      await this.rememberScreen(actor, action);
      const notches = Math.min(MAX_NOTCHES, Math.max(1, Math.round(Math.abs(deltaY) / NOTCH_PX)));
      for (let index = 0; index < notches; index += 1) {
        if (index) await pause(NOTCH_GAP_MS);
        check();
        await this.driver.wheel(deltaY > 0 ? "down" : "up");
      }
      return { action: "scroll", fields: { deltaY } };
    }
    if (type === "wait") {
      const waitMs = Math.min(MAX_WAIT_MS, Math.max(0, Number(action.ms) || 0));
      const untilMs = this.now() + waitMs;
      while (this.now() < untilMs) {
        await pause(Math.min(WAIT_SLICE_MS, Math.max(1, untilMs - this.now())));
        check();
      }
      return { action: "wait", fields: { waitMs } };
    }
    if (actor === "agent" && type === "read") {
      // The places it gives are of this moment: a click on one is compared with this picture, not with an older screenshot.
      if (!action.isInternal) await this.lookAgain();
      const page = noteShown(this, await this.driver.readPage?.()) || { note: "Reading pages is not available on this computer: use screenshots." };
      const controls = (page.controls || []).map((control) => ({ ...control, ...toViewBox({ x: control.x - control.width / 2, y: control.y - control.height / 2, width: control.width, height: control.height }, view) }));
      return { action: "read", fields: {}, result: { page: action.isInternal ? { ...page, controls } : shownPage({ ...page, controls }) } };
    }
    if (actor === "agent" && type === "windows") {
      const windows = (await this.driver.windows()).map((window) => ({ ...window, ...toViewBox(window, view) }));
      this.noteFront(windows.find((window) => window.isActive));
      return { action: "windows", fields: {}, result: { windows } };
    }
    if (actor === "agent" && type === "focus") {
      const window = (await this.driver.windows()).find((item) => item.id === Number(action.id));
      const gone = () => httpError("This window is not open any more, or is minimized or on another desktop: list the windows again.", 404);
      if (!window) throw gone();
      if (!await this.driver.focusWindow(window.id)) {
        if (!(await this.driver.windows()).some((item) => item.id === window.id)) throw gone();
        throw httpError("This window is still open, but the system refused to bring it to the front. Take a screenshot and click on it, or on its button in the taskbar.", 409);
      }
      return { action: "focus", fields: { title: window.title.slice(0, MAX_LOGGED_CHARS) } };
    }
    if (actor === "agent" && type === "open") {
      if (!this.openPage) throw httpError("Opening a page is not available here.", 503);
      if (deniedSite(String(action.url || ""))) { this.logStep("agent", "denied", { reason: "site" }); throw httpError(DENIED_SITE, 403); }
      // A browser the person names, else the one this computer uses.
      const browser = action.browser ? await this.allowedApp(action.browser) : null;
      if (browser && !BROWSERS.test(`${browser.name} ${browser.bundleId}`)) throw httpError(`${browser.name} is not a web browser.`, 400);
      // Noyau's own windows beside a page are closed by the flow that opens them.
      const isOwn = !action.isNewWindow && !action.skipsEffect;
      const url = String(action.url || "");
      const isProjects = isOwn && Boolean(await this.browserOfPage?.(url));
      if (isOwn && !isProjects && this.driver.newWindow) {
        const isThere = await this.noted("openOwn", url, browser, { reason: String(action.second || "").trim(), check });
        check();
        if (isThere === true) return { action: "open", fields: { site: new URL(url).origin } };
      }
      const before = isOwn ? await this.noted("front") : null;
      // noted() swallows what tidying throws: a person who took the screen meanwhile still stops the action.
      check();
      const since = this.now();
      const isBack = isOwn && !browser && await this.noted("reopen", url, check) === true;
      check();
      const site = isBack ? new URL(url).origin : await this.openPage(url, browser, { isNewWindow: action.isNewWindow === true });
      if (isOwn && !isBack) await this.noted("opened", url, before, since);
      return { action: "open", fields: { site }, ...(this.driver.id === "windows" ? { result: { hint: OPEN_UNCHECKED } } : {}) };
    }
    if (actor === "agent" && type === "open-app") {
      const app = await this.allowedApp(action.name);
      const before = new Set((await this.driver.windows?.() || []).map((window) => window.id));
      const wasRunning = await this.driver.isAppRunning?.(app).catch(() => undefined);
      await this.driver.openApp(app);
      await this.noted("openedApp", app, before, wasRunning);
      return { action: "open-app", fields: { title: app.name.slice(0, MAX_LOGGED_CHARS) } };
    }
    // The remote view lost focus mid-shortcut: releaseAll runs after every action.
    if (type === "release") return { silent: true };
    throw httpError("Unknown screen action.");
  }

  // "name<Tab>secret" reaches the next field on the way: each part is checked where it lands. Long or non-ASCII text goes through
  // the clipboard (typed key by key it loses or doubles characters); the keys are for short text and for Tab and Enter.
  // An approval declared with the text is for its first Enter.
  async typeParts(actor, text, check, { isSystemApproved = false, isForEnter = false, recheck = null } = {}) {
    let enterAtMs = 0;
    let typed = "";
    for (const part of text.match(/\t+|\n|[^\t\n]+/g)) {
      const isSeparator = /[\t\n]/.test(part);
      if (actor === "agent" && !isSeparator) await this.assertNoPassword(check);
      if (actor === "agent" && (enterAtMs || part === "\n")) {
        if (enterAtMs) {
          await pause(Math.max(0, enterAtMs + ENTER_SETTLE_MS - Date.now()));
          // That Enter can have opened another page.
          await recheck?.();
        }
        await this.assertNoPowerOffered(check, { typed, rest: text.slice(typed.length), isApprovedEnter: isSystemApproved && !enterAtMs, isForEnter });
      }
      // A clipboard that does not answer is no reason to fail: the keys type the same text.
      const isPasted = !isSeparator && this.driver.paste && (part.length > PASTE_FROM_CHARS || /[^\x20-\x7e]/.test(part)) && await this.driver.paste(part).then(() => true, () => false);
      if (!isPasted) await this.driver.type(part, check);
      if (part === "\n") enterAtMs = Date.now();
      typed += part;
    }
  }

  // Reads the field back: what was typed must be there. A mismatch is retyped once through the clipboard over an empty field,
  // then reported; a field nobody can read back is said to be unchecked, never claimed right.
  async verifyTyped(text, before, check) {
    // A text that ends with Enter submits the field: what it showed is gone, there is nothing to compare with.
    if (before === null || /\t/.test(text) || /\n\s*$/.test(text) || !this.driver.fieldValue) return { check: "unchecked" };
    const flat = (value) => String(value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
    let shown = "";
    const matches = async () => {
      await pause(VERIFY_SETTLE_MS);
      const after = await this.driver.fieldValue();
      shown = flat(after);
      return after === null ? null : shown.includes(flat(text));
    };
    const first = await matches();
    if (first === null) return { check: "unchecked" };
    if (first) return { check: "matched" };
    if (!flat(before) && this.driver.paste) {
      check();
      await this.driver.press(this.shortcut("selectAll"));
      if (await this.driver.paste(text).then(() => true, () => false) && await matches()) return { check: "retyped" };
    }
    const wanted = flat(text);
    let at = 0;
    while (at < wanted.length && wanted[at] === shown[at]) at += 1;
    throw httpError(`The field does not show exactly what was typed (it has ${shown.length} characters, ${wanted.length} expected; first difference at ${at}: "${shown.slice(at, at + 12)}" instead of "${wanted.slice(at, at + 12)}"). Take a screenshot, look at the field, then clear it and type again in shorter parts, or run ask \"<what to fix>\".`, 409);
  }

  // What a later click is compared with becomes the screen of this moment. Nothing to refresh before a first screenshot.
  async lookAgain() {
    if (this.looked) this.looked = { capture: await this.driver.capture(), area: null };
  }

  // A click or drag start made from a screenshot: the region under it must still look like the screenshot (a page that shifted
  // while the agent was thinking would send the click to something else). No screenshot taken, nothing to compare with.
  async assertTargetSteady(point) {
    const looked = this.looked;
    if (!looked) return;
    const box = targetBox(point, this.screen, looked);
    if (!box) return;
    const fresh = await this.driver.capture(box);
    if (changedFraction(looked, fresh, box) <= CHANGED_FRACTION) return;
    this.staleRefusals += 1;
    this.logStep("agent", "stale-target", {});
    throw httpError(STALE_TARGET, 409);
  }

  // Browser windows of every process, and bringing the one with a given title to the front: a page is never "missing"
  // because it sits in another window.
  async browserWindows() {
    this.assertCanAct("agent");
    // null: this computer cannot tell (no accessibility service), the caller works on what is in front.
    if (!this.driver.chromeWindows) return null;
    const listed = await this.driver.chromeWindows().catch(() => null);
    if (listed?.length > 1 || listed?.[0]?.url) return listed;
    // None, or one without its address: the accessibility service may not have answered in time. Opening the page again would lose
    // what was typed, and the one it lists may not be the agent's: the window system tells how many there are.
    const windows = await this.driver.windows().catch(() => null);
    if (!windows) return null;
    const open = windows.filter((window) => BROWSERS.test(`${window.app} ${window.appId || ""}`));
    return open.length <= 1 && listed?.length ? listed : open.map((window) => ({ title: window.title, url: "", active: window.isActive }));
  }

  // Every browser window a click or a key can reach. One that the window system shows and the accessibility service does not list counts
  // too, without an address. null: this computer cannot tell.
  async shownBrowsers() {
    const listed = await this.browserWindows();
    const windows = listed && await this.driver.windows().catch(() => null);
    if (!windows) return null;
    const browsers = windows.filter((window) => BROWSERS.test(`${window.app} ${window.appId || ""}`));
    const minimized = new Set(browsers.filter((window) => window.isMinimized).map((window) => window.title));
    const known = listed.filter(({ title }) => !minimized.has(title)).length;
    return [...listed, ...browsers.filter((window) => !window.isMinimized).slice(known).map(({ title }) => ({ title, url: "", active: false }))];
  }

  async focusTitled(title) {
    this.assertCanAct("agent");
    this.task.end("action");
    const windows = await this.driver.windows();
    const match = windows.find((window) => window.title === title) || windows.find((window) => title && window.title.startsWith(title.slice(0, 40)));
    if (!match || !await this.driver.focusWindow(match.id)) return false;
    this.logStep("agent", "focus", { title: String(title).slice(0, MAX_LOGGED_CHARS) });
    await pause(FOCUS_SETTLE_MS * 2);
    return true;
  }

  // Where projects have browsers of their own, a page is looked for in its own browser only: two of them can show the same
  // title and address. -> the windows it can be in, null when no browser is told apart.
  async windowsOfPage(url) {
    if (!this.driver.marksProjects) return null;
    const browsers = (await this.openWindows()).filter((window) => BROWSERS.test(`${window.app} ${window.appId || ""}`));
    const project = await this.browserOfPage?.(url) || "";
    if (!project && !browsers.some((window) => window.project)) return null;
    return browsers.filter((window) => (window.project || "") === project);
  }

  // By its number only, and true once the list read again says this very window is in front.
  async focusOwn(window) {
    this.assertCanAct("agent");
    this.task.end("action");
    this.logStep("agent", "focus", { title: String(window.title).slice(0, MAX_LOGGED_CHARS) });
    if (!await this.showWindow(window.id)) return false;
    await pause(FOCUS_SETTLE_MS);
    return true;
  }

  // ---------- for Noyau's own checks, never an action of the agent ----------

  // The whole web page in front, in its own order. Anything that says it is not whole proves nothing.
  async readDocument() {
    this.assertCanAct("agent");
    await this.assertUnlocked();
    await this.assertNotDenied();
    const whole = await this.driver.readDocument?.();
    if (!whole) return { note: "This computer cannot read a page to its end.", hasGap: true };
    const view = scaledSize(this.screen);
    // center: where a button that shows, or a field of a window open over the page, is clicked, in the same measure as the controls of a page.
    const placed = (items) => items.map(({ box, ...item }) => (box ? { ...item, center: centerOf(toViewBox(box, view)) } : item));
    return { ...whole, ...(whole.lines ? { lines: placed(whole.lines) } : {}), ...(whole.fields ? { fields: placed(whole.fields) } : {}) };
  }

  // What the field that has the keyboard holds; null when nothing can say.
  async focusedText() {
    this.assertCanAct("agent");
    await this.assertNotDenied();
    return await this.driver.fieldValue?.() ?? null;
  }

  get closesWindows() { return Boolean(this.driver.closeWindow); }

  async openWindows() {
    this.assertCanAct("agent");
    return this.driver.windows();
  }

  // true once this very window is the one in front.
  async showWindow(id) {
    for (let turn = 0; turn < SHOW_TURNS; turn += 1) {
      const window = (await this.openWindows()).find((item) => item.id === id);
      if (!window) return false;
      if (window.isActive) return true;
      await this.driver.focusWindow(id);
      await pause(FOCUS_SETTLE_MS);
    }
    return false;
  }

  // id: a window Noyau opened, known by nothing else than its id.
  async closeWindow(id) {
    this.assertCanAct("agent");
    this.task.end("action");
    this.logStep("agent", "close-window", {});
    return this.driver.closeWindow(id);
  }

  // The text shown under a point (a key a console displays); only used to store it in the vault.
  async readValueAt(point) {
    this.assertCanAct("agent");
    await this.assertNotDenied();
    const screen = await this.driver.size();
    return this.driver.readValueAt?.(point ? toScreenPoint(point, screen, scaledSize(screen)) : { x: 0, y: 0 }) || "";
  }

  // The agent's own `fill-secret`: the server types a vault value (or a generated password) into the field under `point`,
  // even a password field. The value never enters the log, a step or a reply. Same guards as any other action.
  // isPasswordOnly: nothing is typed unless the field that has the focus is a password field.
  // assertPlace(address): throws when this page may not get the value; asked last, for the click or the wait can change the page.
  // isCode: a sign-in code, only into a field of one line, in a browser where the focused field has been proven to read right.
  // note: the entry and its site, for the log.
  fillSecretAt(point, value, { isPasswordOnly = false, isCode = false, assertPlace = null, note = "" } = {}) {
    const run = this.queue.then(async () => {
      this.assertCanAct("agent");
      this.assertResumed();
      if (isCode && !(assertPlace && await this.isFieldProven())) throw httpError(CODE_FIELD_UNSEEN, 409);
      this.task.end("action");
      const turn = this.turn;
      this.screen = await this.driver.size();
      await this.superviseThenGuard("fill-secret", (options) => this.assertNotDenied({ type: "fill-secret" }, point ? [toScreenPoint(point, this.screen, scaledSize(this.screen))] : [], options));
      const check = () => { if (this.turn !== turn || this.isClosed) throw httpError(TAKEN_OVER, 409); };
      try {
        check();
        if (point) {
          const view = scaledSize(this.screen);
          await this.driver.move(toScreenPoint(point, this.screen, view));
          await pause(CLICK_SETTLE_MS);
          await this.driver.button("left", true);
          await this.driver.button("left", false);
          await pause(FOCUS_SETTLE_MS);
        }
        if (isPasswordOnly && !await this.driver.isPasswordFocused().catch(unreadable)) throw httpError(NOT_A_PASSWORD_FIELD, 403);
        if (assertPlace) {
          const url = (await this.driver.readPage?.().catch(() => null))?.url || "";
          assertPlace(url);
          await this.assertFieldPlace(url, assertPlace, { isCode });
        }
        check();
        await this.driver.type(String(value), async () => check());
        this.logStep("agent", "fill-secret", note ? { note } : {});
        await this.noted("typed");
        this.logUnasked();
      } finally {
        await this.driver.releaseAll().catch(() => {});
        this.powerGuard.pressed({ isApproved: this.isSystemApproved });
        this.lastActionAtMs = this.now();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  // Whether the driver's word on the focused field was checked in the browser in front.
  async isFieldProven() {
    return Boolean(this.driver.focusedField && await this.driver.isFieldProven?.().catch(unreadable));
  }

  // The address of the page says nothing of a frame of another site inside it: every document around the field is held to the entry's site.
  // In a browser not proven yet a value of the vault keeps the check of the page alone, unless a frame of another site is seen.
  async assertFieldPlace(url, assertPlace, { isCode }) {
    const isProven = await this.isFieldProven();
    if (isCode && !isProven) throw httpError(CODE_FIELD_UNSEEN, 409);
    const field = await this.driver.focusedField?.().catch(() => null);
    const sites = Array.isArray(field?.sites) ? field.sites : [];
    for (const site of sites) {
      try { assertPlace(site); } catch { throw httpError(NOT_IN_FRAME, 403); }
    }
    if (!isProven) return;
    // Nothing focused, a field outside the page, or another page than the one just read.
    if (sites.at(-1) !== new URL(url).origin) throw httpError(ADDRESS_LOST, 409);
    // The page chooses what its field is called: this comes on top of the site check, never instead.
    if (isCode && !CODE_FIELD_KINDS.has(field.kind)) throw httpError(NOT_A_CODE_FIELD, 403);
  }

  async assertNoPassword(check) {
    await pause(FOCUS_SETTLE_MS);
    const isPassword = await this.driver.isPasswordFocused().catch(unreadable);
    check();
    if (!isPassword) return;
    this.logStep("agent", "password-refused");
    throw httpError(PASSWORD_FIELD, 403);
  }

  async drag(from, to, check, { isByPerson = false } = {}) {
    await this.driver.move(from);
    await pause(CLICK_SETTLE_MS);
    check();
    await this.driver.button("left", true, { isByPerson });
    for (let index = 1; index <= DRAG_STEPS; index += 1) {
      check();
      await this.driver.move({ x: Math.round(from.x + (to.x - from.x) * index / DRAG_STEPS), y: Math.round(from.y + (to.y - from.y) * index / DRAG_STEPS) });
      await pause(DRAG_STEP_MS);
    }
    await this.driver.button("left", false);
  }

  // The application that goes by this name, judged as its windows would be: by what was found, not by what was typed.
  async allowedApp(name) {
    const wanted = String(name || "").trim();
    if (!this.driver.findApps) throw httpError("Opening an application by name is not available on this computer: use its launcher.", 503);
    if (!wanted) throw httpError("Say which application to open.");
    const apps = await this.driver.findApps(wanted);
    if (!apps.length) throw httpError(`No application is called "${wanted}" on this computer.`, 404);
    const isDenied = apps.some((app) => app.isScript || [app.name, ...(app.aliases || [])].some((title) => deniedWindow({ app: title, appId: app.bundleId, title })));
    if (isDenied) {
      this.logStep("agent", "denied", { reason: "app" });
      throw httpError(DENIED_APP, 403);
    }
    if (apps.length > 1) throw httpError(`Several applications are called "${wanted}": ${apps.map((app) => app.bundleId).join(", ")}. Use one of these ids.`, 409);
    return apps[0];
  }

  // The chord that does this on the system being controlled.
  shortcut(name) {
    return this.driver.shortcuts?.[name] || SHORTCUTS[name];
  }

  // What to type in the system's file dialog once it is open.
  fileDialogHint() {
    return this.driver.fileDialogHint || "in the dialog press Control+l, type the file's full path and press Enter";
  }

  // The agent's eyes: refused while the user drives (they may be typing a password) and on the lock screen.
  async screenshot({ region } = {}) {
    this.assertCanAct("agent");
    this.noteLook();
    await this.queue;
    await pause(Math.max(0, this.lastActionAtMs + SCREENSHOT_SETTLE_MS - this.now()));
    await this.assertUnlocked();
    await this.assertNotDenied();
    this.assertCanAct("agent");
    this.screen = await this.driver.size();
    const view = scaledSize(this.screen);
    const area = region ? toScreenRegion(region, this.screen, view) : null;
    const [capture, pointer] = await Promise.all([this.driver.capture(area), this.driver.pointer()]);
    // The screen may have been locked meanwhile: the picture can then show what was there just before.
    await this.assertUnlocked();
    await this.assertNoPasswordAsked(await this.driver.windows?.().catch(unreadable) || []);
    this.assertCanAct("agent");
    const image = await encodeScreen(capture, { maxWidthPx: AGENT_MAX_WIDTH_PX, pointer: { x: pointer.x - (area?.x || 0), y: pointer.y - (area?.y || 0) }, format: "png" });
    this.assertCanAct("agent");
    this.lastShot = crypto.createHash("sha256").update(image.data).digest("hex");
    this.looked = { capture, area };
    this.logStep("agent", "screenshot", region ? { region: true } : {});
    return image;
  }

  // ---------- what the user watches ----------

  async frame(maxWidthPx) {
    const widthPx = Math.max(MIN_FRAME_WIDTH_PX, Math.min(MAX_FRAME_WIDTH_PX, Number(maxWidthPx) || AGENT_MAX_WIDTH_PX));
    const [capture, pointer] = await Promise.all([this.driver.capture(), this.driver.pointer()]);
    this.screen = { widthPx: capture.widthPx, heightPx: capture.heightPx };
    const { data } = await encodeScreen(capture, { maxWidthPx: widthPx, pointer });
    return { data: data.toString("base64"), ...this.screen, atMs: this.now() };
  }

  // hasFrames false: only what happens, for a banner; pictures are taken only while someone looks at them.
  subscribe(listener, { maxWidthPx, hasFrames = true } = {}) {
    this.subscribers.set(listener, hasFrames ? Number(maxWidthPx) || AGENT_MAX_WIDTH_PX : 0);
    listener("state", this.state());
    if (hasFrames && this.lastFrame) listener("frame", this.lastFrame);
    if (hasFrames && !this.frameTimer) this.scheduleFrame(0);
    return () => {
      this.subscribers.delete(listener);
      if (this.isWatched()) return;
      clearTimeout(this.frameTimer);
      this.frameTimer = null;
      this.lastFrame = null;
      this.isScreenLocked = false;
    };
  }

  scheduleFrame(delayMs) {
    this.frameTimer = setTimeout(async () => {
      const next = await this.frame(Math.max(...this.subscribers.values())).catch(() => null);
      // Where the system refuses a picture of its lock screen, the last one still shows the desktop from before the lock.
      const isLocked = next ? false : await this.driver.isLocked().catch(() => null);
      if (this.isClosed || !this.isWatched()) return;
      if (isLocked !== false) this.lastFrame = null;
      if (this.isScreenLocked !== (isLocked === true)) {
        this.isScreenLocked = isLocked === true;
        this.broadcast("state", this.state());
      }
      if (next && next.data !== this.lastFrame?.data) {
        this.lastFrame = next;
        this.broadcast("frame", next, { isFrame: true });
      }
      this.scheduleFrame(this.controller === "user" ? USER_FRAME_INTERVAL_MS : FRAME_INTERVAL_MS);
    }, delayMs);
    this.frameTimer.unref?.();
  }

  // ---------- what the agent asks ----------

  // What an ask of the agent must meet; the captcha card, which Noyau raises itself, does not come through here.
  async assertAskable(reason) {
    const text = String(reason || "");
    const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
    if (words.length < MIN_ASK_WORDS && (text.match(UNSPACED) || []).length < MIN_ASK_UNSPACED_CHARS) throw httpError(VAGUE_ASK);
    if (TAB_WORDS.test(text)) throw httpError(TAB_ASK);
    if (this.isUnseen && !await this.isUpToPerson()) throw httpError(LOOK_FIRST, 409);
  }

  // Locked, or asking to shut down: looking first would tell the agent nothing more. What cannot be read counts too.
  async isUpToPerson() {
    try {
      return await this.driver.isLocked() || await this.isPowerOffered(await this.driver.windows?.() || []);
    } catch { return true; }
  }

  requestUser(reason) {
    if (this.controller === "user" && !this.ask) throw this.refuseTaken();
    const ask = this.asks.request(reason);
    void this.noted("asked");
    this.setController("user", { takenBy: "ask" });
    this.logStep("agent", "ask", { note: ask.reason });
    return this.askView();
  }

  // The agent asks the founder to approve one irreversible action; the card shows it, the answer unlocks one action.
  requestConfirm(kind, summary, short) {
    const grant = this.grant();
    if (grant && (kind === "plan" || isWaived(grant, kind))) {
      if (kind === "accept" && !String(summary || "").trim()) throw httpError("Say what you accept, and on which site: the log keeps it.");
      this.noteUnasked(kind, summary);
      return this.confirmations.waive(kind);
    }
    if (kind === "accept") throw httpError(ACCEPT_IS_YOURS, 403);
    const confirmation = this.confirmations.request(kind, summary, short);
    this.logStep("agent", "confirm", { kind, note: confirmation.summary });
    this.broadcast("state", this.state());
    return confirmation;
  }

  // One card for the few steps of a small task in a system panel (task-approval.js).
  async requestTask(kind, summary, lines) {
    if (kind !== "system") throw httpError("Steps are only for confirm system: any other kind is approved one action at a time.");
    if (isWaived(this.grant(), kind)) return this.requestConfirm(kind, summary);
    if (this.confirmations.view()) throw httpError("Another request is waiting for an answer: wait for it, or let it time out.", 409);
    this.assertResumed();
    if (this.mode === "supervised" && !this.planApproved) throw httpError(PLAN_NEEDED, 409);
    const { steps, seen } = await this.task.prepare(lines);
    this.assertCanAct("agent");
    // An approval left from before would mix with this one.
    this.task.end("action");
    const confirmation = this.confirmations.request(kind, summary, "", { steps });
    this.taskSeen = { id: confirmation.id, seen };
    this.logStep("agent", "confirm", { kind, note: confirmation.summary, approval: confirmation.id });
    return confirmation;
  }

  noteUnasked(kind, summary) {
    if (kind !== "plan") this.unaskedNotes.set(kind, { summary: String(summary || "").trim().slice(0, MAX_LOGGED_CHARS), atMs: this.now() });
  }

  setMode(mode) {
    if (!MODES.includes(mode)) throw httpError(`Mode is one of: ${MODES.join(", ")}.`);
    this.task.end("mode");
    this.mode = mode;
    this.planApproved = false;
    this.onMode(mode);
    this.logStep("user", "mode", { note: mode });
    this.showBanner();
    this.broadcast("state", this.state());
    return mode;
  }

  // The owner's default changed, or "Full autonomy" was given or has ended: not this agent's own choice, so nothing is kept for it.
  followMode(mode, { isEnded = false } = {}) {
    if (mode === this.mode) return;
    this.task.end("mode");
    this.mode = mode;
    this.planApproved = false;
    const card = mode === UNATTENDED ? this.confirmations.view() : null;
    if (card && (card.kind === "plan" || isWaived(this.getGrant(), card.kind))) {
      this.noteUnasked(card.kind, card.summary);
      this.confirmations.waiveCurrent();
    }
    this.logStep("user", "mode", { note: mode, ...(isEnded ? { isEnded } : {}) });
    this.showBanner();
    this.broadcast("state", this.state());
  }

  // The checks hold for the moment of the action: during the 3 s the screen can lock, or another window can come. The first
  // round spares the founder the announcement of an action that would be refused; it uses up no approval.
  async superviseThenGuard(label, guard, options) {
    const batch = this.currentBatch();
    if (batch && this.turn !== batch.turn) throw httpError(TAKEN_OVER, 409);
    await this.assertUnlocked();
    if (this.mode === "supervised" && !batch && options?.isMutating !== false) {
      await guard?.({ isRehearsal: true });
      await this.supervise(label, options);
      await this.assertUnlocked();
    }
    await guard?.();
    this.assertCanAct("agent");
  }

  // Supervised: nothing changes on screen before the plan is approved, then each action shows for 3 s with a Stop.
  async supervise(label, { isMutating = true } = {}) {
    if (this.mode !== "supervised" || !isMutating || this.currentBatch()) return;
    const turn = this.turn;
    // One announcement at a time: the founder sees each one, and Stop is for the one shown.
    const run = this.announcements.then(() => this.announce(label, turn));
    this.announcements = run.catch(() => {});
    await run;
  }

  async announce(label, turn) {
    this.assertCanAct("agent");
    if (this.turn !== turn) throw httpError(TAKEN_OVER, 409);
    if (!this.planApproved) throw httpError(PLAN_NEEDED, 409);
    const isStopped = await this.stopWindow.run(label, () => this.turn !== turn || this.isClosed);
    if (isStopped) { this.planApproved = false; this.keepDisplayOn(); this.onActionStopped(); }
    this.broadcast("state", this.state());
    this.assertCanAct("agent");
    if (this.turn !== turn) throw httpError(TAKEN_OVER, 409);
    if (isStopped) throw httpError("The founder stopped this action in its 3-second window. Do not repeat it: ask what they want, or show a new plan.", 409);
  }

  // The batch this call belongs to, while it runs.
  currentBatch() {
    const batch = this.batchScope.getStore();
    return batch?.isOpen ? batch : null;
  }

  // One announced step made of several small actions (a dropdown: open, pick, check) shows once.
  async batch(label, work, options) {
    const isMutating = options?.isMutating !== false;
    if (isMutating) this.assertResumed();
    const { turn } = this;
    const batch = { turn, isOpen: true };
    let isStarted = false;
    try {
      await this.supervise(label, options);
      isStarted = true;
      batch.turn = this.turn;
      return await this.batchScope.run(batch, work);
    } catch (error) {
      // The whole step, rather than the small action that was cut.
      if (isMutating && this.turn !== turn) this.noteInterrupted(label, isStarted);
      throw error;
    } finally { batch.isOpen = false; }
  }

  stopPending() {
    if (!this.pendingStop) throw httpError("Too late to stop only this action: it has started. Stop or Take back ends the agent's control.", 404);
    this.logStep("user", "stop-action", { note: this.pendingStop.label });
    this.stopWindow.stop();
    return { ok: true };
  }

  // Reaching to answer takes the screen: the answer gives it back. "Take back", pressed on purpose, stays.
  giveBackIfTouched() {
    if (this.isClosed || this.controller !== "user" || this.takenBy !== "input") return;
    this.setController("agent");
    this.graceUntilMs = this.now() + ANSWER_GRACE_MS;
  }

  answerConfirm(id, isApproved) {
    const confirmation = this.confirmations.settle(id, isApproved);
    this.giveBackIfTouched();
    if (confirmation.kind === "plan") {
      this.planApproved = isApproved;
      this.planWaitsSinceMs = this.lastActiveAtMs = this.now();
      this.keepDisplayOn();
      this.broadcast("state", this.state());
    }
    if (isApproved && confirmation.steps && this.taskSeen?.id === id) this.task.begin({ id, steps: confirmation.steps, seen: this.taskSeen.seen });
    this.taskSeen = null;
    this.logStep("user", isApproved ? "approve" : "decline", { kind: confirmation.kind, ...(confirmation.steps ? { approval: id } : {}) });
    return confirmation;
  }

  // A bot check the person must solve: the card knows it is one (and which), so it opens on the check.
  requestCaptcha(reason, kind, region = null) {
    this.requestUser(reason);
    this.asks.current.captcha = String(kind || "captcha");
    this.asks.current.region = region;
    return this.askView();
  }

  // The desktop asks for a password of its own: the page waits for the person's answer.
  async isPasswordAsked() {
    const windows = await this.driver.windows?.() || [];
    return windows.some(isPasswordPrompt) || Boolean(await this.driver.isPasswordAsked?.());
  }

  requestUnlock(reason) {
    this.requestUser(reason);
    this.asks.current.unlock = true;
    this.hasAskedUnlock = true;
    return this.askView();
  }

  setCaptchaRegion(region) {
    const ask = this.asks.current;
    if (!ask || ask.captcha === undefined) return;
    const moved = JSON.stringify(ask.region) !== JSON.stringify(region);
    ask.region = region;
    if (moved) this.broadcast("state", this.state());
  }

  // The accessibility tree as it is, whoever holds the screen: reading moves nothing.
  async readPageQuiet() {
    this.screen = await this.driver.size();
    const page = noteShown(this, await this.driver.readPage?.()) || { controls: [] };
    return { ...page, controls: page.controls || [] };
  }

  settleAsk(status, extra = {}) {
    const outcome = this.asks.settle(status, extra);
    if (outcome) this.broadcast("state", this.state());
    return outcome;
  }

  waitForAsk(id, waitMs) {
    return this.asks.wait(id, waitMs);
  }

  // Withdrawn by the agent (it timed out): the user keeps the screen until they give it back.
  cancelAsk(id) {
    this.asks.assertWaiting(id);
    this.takenBy = "noyau";
    return this.settleAsk("cancelled");
  }

  async close() {
    if (this.isClosed) return;
    this.task.end("closed");
    if (this.unaskedCount) this.logStep("agent", "unasked-summary", { count: this.unaskedCount });
    this.isClosed = true;
    this.driver.banner?.(null);
    this.driver.keepAwake?.(false);
    this.turn += 1;
    clearTimeout(this.frameTimer);
    const hadAsk = Boolean(this.ask);
    this.settleAsk("closed");
    this.broadcast("closed", { hadAsk });
    this.subscribers.clear();
    await this.driver.releaseAll().catch(() => {});
    // The running action stops at its next step: what it pressed until then counts too.
    await Promise.race([this.queue, pause(LAST_ACTION_MS)]);
    await this.powerGuard.finish();
    this.driver.close();
  }
}
