// SPDX-License-Identifier: AGPL-3.0-only
// Screen control: one real screen, so one agent at a time, and only agents the computer owner allowed.
import fs from "node:fs/promises";
import path from "node:path";
import { AdminAudit } from "../admin-audit.js";
import { pickDriver, UNAVAILABLE, DRIVERS } from "./drivers.js";
import { AgentWindows, canSweep, isForgotten, isTold, leftOpen, leftView, tabCount, TOLD_AFTER_TRIES } from "./agent-windows.js";
import { Tidy } from "./tidy.js";
import { MODES, PLAN_NEEDED, ScreenSession } from "./session.js";
import { memoryPauses, OFF_MESSAGE, pausedMessage } from "./pause.js";
import { UNATTENDED, isGrantValid, memoryGrants, newDefaultGrant, newGrant, validDefaultGrant } from "./unattended.js";
import { httpError } from "../http-error.js";

const IDLE_CLOSE_MS = 2 * 60_000;
// A screen taken back and left alone no longer keeps other agents out; its agent still waits for "Give back".
const TAKEN_RELEASE_MS = 15 * 60_000;
// How long what a person left is still told to an agent whose screen was closed meanwhile.
const HAND_BACK_KEPT_MS = 30 * 60_000;
const SWEEP_INTERVAL_MS = 10_000;
// How often Noyau tries again to close what a gone agent left.
const TIDY_RETRY_MS = 5 * 60_000;
const TIDY = "noyau-tidy";
const TOLD_LOOK_MS = 30_000;
const ASKED_GRACE_MS = 2000;
// The server's own looks at who is signed in (account-browser.js): their tab closes only when the check asks for it.
const ACCOUNT_CHECK = "noyau-check-";
// How long the next session waits for a tidy to end before the tidy is stopped and gives up the screen.
const TIDY_WAIT_MS = 15_000;
// Then how long a stopped tidy gets to let go (a driver that does not answer) before the next session is refused.
const TIDY_STOP_MS = 25_000;
const SCREEN_BUSY = "Another agent has the screen. Wait for it to finish, then try again.";
// How long an approved plan waits for a screen that another agent has; each try starts it again.
const PLAN_KEPT_MS = 15 * 60_000;
// Tries do not move this one, counted from the approval or from the loss of the screen: hours later, the person no longer
// expects the agent to act.
const PLAN_MAX_WAIT_MS = 60 * 60_000;
const PLAN_ENDED = "The approval of your plan has ended: it waited too long for the screen.";
// How long a card or an ask may wait for the person while another agent wants the screen.
const UNANSWERED_MS = 5 * 60_000;
// The driver of an agent whose plan is waiting: it reaches no screen.
const NO_SCREEN = Object.freeze({ id: "none", releaseAll: async () => {}, close: () => {} });
// Before starting: is someone using this computer right now?
const PRESENCE_CHECK_MS = 600;
// How long a screen that did not answer counts as silent, and how long an answer is waited for.
const SILENT_KEPT_MS = 60_000;
const PROBE_TIMEOUT_MS = 60_000;
const MAX_HISTORY = 100;

export const NEEDS_ENABLE = "Screen control is off. The founder must turn it on: the Noyau client asks them for you and waits; do not work around it.";
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const REAL_INPUT = ["move", "button", "wheel", "press", "type", "paste", "openApp"];
const AGENT_INPUT_QUIET_MS = 3000;
export class ScreenControl {
  // isEnabled(sessionId): the owner turned screen control on for this agent; pauses: who the owner stopped (pause.js),
  // whose set() applies at once, before its promise settles (the write to disk); onStopped(sessionId): a Stop happened;
  // chromeHolder(): the agent driving Chrome now, which owns the same mouse; openPage(sessionId, url): see ScreenSession.
  // isMasterOn(): the computer owner's global "Computer control" option (off by default); canRequest(sessionId): this
  // agent may ask for it (an agent the owner stopped may not).
  // getDefaultGrant, setDefaultGrant(grant): "Full autonomy" as the default mode; isCovered(sessionId): the default may reach this agent.
  // forgetModes(sessionIds): these agents have no mode of their own any more.
  constructor({ dataDir, isEnabled, isMasterOn = () => true, canRequest = () => true, pauses = memoryPauses(), grants = memoryGrants(), onStopped = () => {}, chromeHolder = () => null, openPage = null, browserOfPage = null, postOf = null, pick = pickDriver, nameOf = () => "", getMode = null, saveMode = () => {}, forgetModes = async () => {}, getDefaultMode = () => null, getDefaultGrant = () => null, setDefaultGrant = async () => {}, isCovered = () => false, setupNeed = null, onKept = null, onActionStopped = () => {}, markWindows = null, isOpenedAddress = (entry, shown) => entry === shown, refuseWindow = null, cardOfWrite = () => null, onReleased = () => {}, now = () => Date.now(), presenceCheckMs = PRESENCE_CHECK_MS, probeTimeoutMs = PROBE_TIMEOUT_MS, isAgentGone = () => false, isAgentWorking = async () => false, tidyPacing = {}, tidyWaitMs = TIDY_WAIT_MS, tidyStopMs = TIDY_STOP_MS }) {
    Object.assign(this, { root: path.join(dataDir, "screen-control"), isEnabled, isMasterOn, canRequest, pauses, grants, onStopped, chromeHolder, openPage, browserOfPage, postOf, pick, nameOf, saveMode, forgetModes, getDefaultMode, getDefaultGrant, setDefaultGrant, isCovered, setupNeed, now, presenceCheckMs, probeTimeoutMs, onKept, onActionStopped, refuseWindow, onReleased, isOpenedAddress, cardOfWrite });
    // Every listed window says whose browser it is (project-browser.js).
    if (markWindows) this.pick = () => {
      const found = pick();
      const driver = found.driver;
      if (driver?.windows && !driver.marksProjects) {
        const listed = driver.windows.bind(driver);
        Object.assign(driver, { marksProjects: true, windows: async () => markWindows(await listed()) });
      }
      return found;
    };
    this.alerted = new Set();
    Object.assign(this, { isAgentGone, isAgentWorking, tidyPacing, tidyWaitMs, tidyStopMs, tidying: new Set(), tidiedAtMs: -Infinity, forgotAtMs: -Infinity, toldGoneAtMs: -Infinity, agentInputAtMs: -Infinity, ledger: new AgentWindows({ file: path.join(this.root, "windows.json"), now }) });
    // Agents whose old summary is getting its date now.
    this.dating = new Set();
    // Pauses the disk refused: they hold in memory, and the person is told until they are saved.
    this.unsaved = new Set();
    this.silent = null;
    this.probing = null;
    this.modes = new Map();
    this.getMode = getMode || ((sessionId) => this.modes.get(sessionId));
    this.requests = new Map();
    this.sessions = new Map();
    // Agents whose plan waits for its answer, or for the screen once approved: a card, and no screen.
    this.planning = new Map();
    // The screen of an agent that has just shown its plan, while it closes.
    this.parking = null;
    this.unread = new Map();
    this.opening = null;
    this.logs = new Map();
    this.sweeper = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweeper.unref?.();
  }

  // Supervised: a plan the founder approves, then every action shows with a 3 s Stop. Autonomous: no plan, no wait.
  // The agent's own choice wins over the owner's default, itself Supervised until they change it.
  modeOf(sessionId) {
    if (this.grantOf(sessionId)) return UNATTENDED;
    return (this.getMode(sessionId) || this.defaultMode()) === "autonomous" ? "autonomous" : "supervised";
  }

  defaultMode() {
    return this.getDefaultMode() === "autonomous" ? "autonomous" : "supervised";
  }

  // The default changed: open screens of agents without their own choice follow it.
  followDefaultMode() {
    for (const sessionId of this.sessionIds()) this.cardsOf(sessionId).followMode(this.modeOf(sessionId));
  }

  // "Full autonomy" while it lasts, else null: given to this agent, or the owner's default for an agent without a mode of its own.
  grantOf(sessionId) {
    return this.ownGrantOf(sessionId) || (this.getMode(sessionId) ? null : this.defaultGrantFor(sessionId));
  }

  ownGrantOf(sessionId) {
    const grant = this.grants.get(sessionId);
    return isGrantValid(grant, sessionId, this.now()) ? grant : null;
  }

  defaultGrant() {
    return validDefaultGrant(this.getDefaultGrant(), this.now());
  }

  // Looked up at each action: an agent that loses the screen, or that others can now write to, loses it at once.
  defaultGrantFor(sessionId) {
    const grant = this.defaultGrant();
    return grant && this.isMasterOn() && this.isEnabled(sessionId) && this.isCovered(sessionId) ? grant : null;
  }

  async allowDefaultUnattended(choice) {
    const grant = newDefaultGrant(choice, this.now());
    if (!this.isMasterOn()) throw httpError("Turn on computer control first.", 409);
    await this.setDefaultGrant(grant);
    this.followDefaultMode();
    return this.defaultGrant();
  }

  /** Those a mode of their own keeps out of the default, and that nobody stopped. */
  canJoinDefault(sessionId) {
    return Boolean(this.getMode(sessionId)) && this.isEnabled(sessionId) && this.isCovered(sessionId) && !this.isPaused(sessionId);
  }

  // The owner's click only: these agents lose their own mode and follow the default "Full autonomy".
  async joinDefault(sessionIds) {
    if (!this.isMasterOn() || !this.defaultGrant()) throw httpError("Full autonomy is not the default mode any more.", 409);
    const joining = sessionIds.filter((id) => this.canJoinDefault(id));
    for (const id of joining) this.modes.delete(id);
    const saved = this.forgetModes(joining);
    this.followDefaultMode();
    await saved;
    return joining;
  }

  async endDefaultUnattended() {
    if (!this.getDefaultGrant()) return;
    const saved = this.setDefaultGrant(null);
    this.followDefaultMode();
    await saved;
  }

  // One tap: the default and every agent it was given to one by one.
  async endUnattendedEverywhere() {
    await Promise.all([this.endDefaultUnattended(), this.endEveryUnattended()]);
  }

  // Never through setMode(), which voice, playbooks and the default mode use: only the owner's confirmed choice comes here.
  async allowUnattended(sessionId, choice) {
    const grant = newGrant(sessionId, choice, this.now());
    if (!this.isMasterOn() || !this.isEnabled(sessionId)) throw httpError("Turn on screen control for this agent first.", 409);
    await this.grants.clearDone(sessionId);
    await this.grants.set(sessionId, grant);
    const session = this.cardsOf(sessionId);
    if (session && !session.isClosed) {
      session.unaskedCount = 0;
      session.followMode(UNATTENDED);
    }
    return grant;
  }

  async endUnattended(sessionId) {
    const saved = this.grants.set(sessionId, null);
    const session = this.cardsOf(sessionId);
    if (session && !session.isClosed) session.followMode(this.modeOf(sessionId));
    await saved;
  }

  async endEveryUnattended(isEnding = () => true) {
    await Promise.all(this.grants.ids().filter(isEnding).map((id) => this.endUnattended(id)));
  }

  // What each agent did without asking, once its screen is closed.
  unaskedOf(sessionId) {
    if (this.sessions.has(sessionId)) return null;
    const done = this.grants.done(sessionId);
    if (!done || done.atMs) return done;
    void this.dateUnasked(sessionId);
    return { ...done, atMs: this.now() };
  }

  // A summary from before summaries had a date: the log knows when its last action was done; without it, now.
  async dateUnasked(sessionId) {
    if (this.dating.has(sessionId)) return;
    this.dating.add(sessionId);
    const readAtMs = this.now();
    try {
      const steps = (await this.history(sessionId).catch(() => [])).filter((step) => step.action === "unasked" && step.atMs);
      await this.grants.date(sessionId, steps.length ? Math.max(...steps.map((step) => step.atMs)) : readAtMs);
    } catch (error) {
      console.warn(`[screen-control] summary of ${sessionId} not dated: ${error.message}`);
    } finally {
      this.dating.delete(sessionId);
    }
  }

  // These agents no longer follow the default "Full autonomy": the mode under it becomes their own.
  leaveDefault(sessionIds) {
    for (const id of sessionIds.filter((item) => !this.getMode(item) && this.defaultGrantFor(item))) {
      this.modes.set(id, this.defaultMode());
      this.saveMode(id, this.defaultMode());
    }
  }

  setMode(sessionId, mode) {
    if (!MODES.includes(mode)) throw httpError(`Mode is one of: ${MODES.join(", ")}.`);
    void this.grants.set(sessionId, null).catch((error) => console.warn(`[screen-control] end of full autonomy of ${sessionId} not saved: ${error.message}`));
    this.modes.set(sessionId, mode);
    this.saveMode(sessionId, mode);
    const session = this.cardsOf(sessionId);
    if (session && !session.isClosed) session.setMode(mode);
    return mode;
  }

  availability() {
    const { driver, reason } = this.pick();
    // keys: what an agent must know before it presses anything on this system.
    const keys = driver ? DRIVERS.find((module) => module.info.id === driver.id)?.info.keys : undefined;
    return { available: Boolean(driver), reason, message: reason ? UNAVAILABLE[reason] : "", masterEnabled: this.isMasterOn(), ...(keys ? { keys } : {}) };
  }

  // Whether the screen really answers, not only that a driver exists: opens it, reads its size and closes it again.
  async probe() {
    if ([...this.sessions.values()].some((session) => !session.isClosed)) return { ok: true };
    this.probing ||= this.tryScreen().finally(() => { this.probing = null; });
    return this.probing;
  }

  async tryScreen() {
    const { driver, reason } = this.pick();
    if (!driver) return { ok: false, message: UNAVAILABLE[reason] };
    let timer;
    try {
      await Promise.race([
        (async () => { await driver.open(() => {}); await driver.size(); })(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("It did not answer in time.")), this.probeTimeoutMs); }),
      ]);
      this.silent = null;
      return { ok: true };
    } catch (error) {
      this.silent = { message: error.message, atMs: this.now() };
      return { ok: false, message: error.message };
    } finally {
      clearTimeout(timer);
      driver.close();
    }
  }

  // The reason of a screen that just failed to answer, or null.
  silence() {
    return this.silent && this.now() - this.silent.atMs < SILENT_KEPT_MS ? this.silent.message : null;
  }

  // Whether a page can be read to its end here (somebody's comment).
  readsDocuments() { return Boolean(this.pick().driver?.readDocument); }

  // Whether Noyau can open a window of its own beside a page, and close that very one.
  closesWindows() { return Boolean(this.pick().driver?.closeWindow); }

  // Whether this agent drives the owner's Chrome through the screen, and so gets no other way to it: Claude in Chrome would
  // bypass the sites off limits, the confirmation cards and the live view. launching: an agent whose record is not saved yet.
  replacesChrome(sessionId, launching = null) {
    return Boolean(this.isMasterOn() && this.isEnabled(sessionId, launching) && this.availability().available);
  }

  // The agent asks the owner to turn computer control on. Headless servers have nothing to turn on: refused with why.
  requestEnable(sessionId) {
    const { available, reason, message } = this.availability();
    // A missing helper is something the person can give: the agent waits for it like for the switch.
    if (!available && reason !== "macos-helper") throw httpError(message, 503);
    const paused = this.pauses.get(sessionId);
    if (!paused && !this.canRequest(sessionId)) throw httpError(OFF_MESSAGE, 403);
    const existing = this.requests.get(sessionId);
    if (existing?.status === "pending") return existing;
    if (paused) {
      if (paused.card !== "ready") throw httpError(pausedMessage(sessionId), 403);
      void this.pause(sessionId, { ...paused, card: "asked" });
    }
    const request = { id: `enable-${this.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`, sessionId, status: "pending", atMs: this.now(), ...(paused ? { paused: true } : {}) };
    this.requests.set(sessionId, request);
    return request;
  }

  pendingRequests() {
    return [...this.requests.values()].filter((request) => request.status === "pending");
  }

  // Long-polls until the owner answers or waitMs passes.
  async waitForRequest(sessionId, id, waitMs = 25_000) {
    const deadline = this.now() + waitMs;
    for (;;) {
      const request = this.requests.get(sessionId);
      if (!request || request.id !== id) throw httpError("No such request is waiting.", 404);
      // Allowed already, and what was missing has been given: the agent goes on by itself.
      if (request.status === "pending" && request.need && this.isMasterOn() && this.isEnabled(sessionId) && !this.isPaused(sessionId) && !(await this.need())) request.status = "enabled";
      if (request.status !== "pending" || this.now() >= deadline) return { id, status: request.status };
      await pause(Math.min(250, Math.max(1, deadline - this.now())));
    }
  }

  // What this computer still misses before the screen can be used (the macOS helper and its permissions). null: nothing.
  async need() {
    const need = this.setupNeed ? await this.setupNeed() : null;
    if (!need) this.alerted.clear();
    return need;
  }

  // Whether the person has yet to be told about this missing thing: one alert each, not one per attempt.
  isNewNeed(need) {
    if (this.alerted.has(need)) return false;
    this.alerted.add(need);
    return true;
  }

  settleRequest(sessionId, status) {
    const request = this.requests.get(sessionId);
    const paused = status === "denied" && request?.status === "pending" && this.pauses.get(sessionId);
    if (paused) void this.pause(sessionId, { ...paused, card: "refused" });
    if (request?.status === "pending") request.status = status;
    return request || null;
  }

  withdrawRequest(sessionId, id) {
    if (this.requests.get(sessionId)?.id === id) this.requests.delete(sessionId);
  }

  // Only an agent whose screen is open.
  get(sessionId) {
    return this.sessions.get(sessionId) || null;
  }

  // Where the cards of this agent are: its screen, or its plan that waits without one.
  cardsOf(sessionId) {
    return this.sessions.get(sessionId) || this.planning.get(sessionId) || null;
  }

  sessionIds() { return [...new Set([...this.sessions.keys(), ...this.planning.keys()])]; }

  waitingPlans() {
    return [...this.planning.values()].map((session) => ({ sessionId: session.sessionId, confirm: session.confirmations.view() })).filter(({ confirm }) => confirm);
  }

  // What every Noyau window shows: the agent on the screen now, if any.
  active() {
    const open = [...this.sessions.values()].sort((a, b) => Number(b.controller === "agent") - Number(a.controller === "agent") || b.lastActiveAtMs - a.lastActiveAtMs);
    const session = open[0];
    if (!session) return null;
    return { sessionId: session.sessionId, since: session.openedAtMs, controller: session.controller, takenBy: session.takenBy, isKeptWaiting: session.isKeptWaiting, ask: session.askView(), confirm: session.confirmations.view(), mode: session.mode, unattended: session.unattendedView(), planApproved: session.planApproved, pendingStop: session.pendingStop && { label: session.pendingStop.label, untilMs: session.pendingStop.untilMs }, step: session.steps.at(-1) || null };
  }

  logOf(sessionId) {
    let log = this.logs.get(sessionId);
    if (!log) this.logs.set(sessionId, log = new AdminAudit({ file: path.join(this.root, `${sessionId}.jsonl`), now: this.now }));
    return log;
  }

  async history(sessionId) {
    const entries = await this.logOf(sessionId).list({ limit: MAX_HISTORY });
    return entries.map(({ at, actorId, action, details }) => ({ ...details, atMs: Date.parse(at), actor: actorId, action }));
  }

  assertEnabled(sessionId) {
    const refusal = this.pauseRefusal(sessionId);
    if (refusal) throw refusal;
    if (this.isMasterOn() && this.isEnabled(sessionId)) return;
    throw httpError(this.canRequest(sessionId) ? NEEDS_ENABLE : OFF_MESSAGE, 403);
  }

  isPaused(sessionId) {
    return Boolean(this.pauses.get(sessionId));
  }

  // What a paused agent is told, null when it is not paused. NEEDS_ENABLE makes its command ask with the one-tap card.
  pauseRefusal(sessionId) {
    const paused = this.pauses.get(sessionId);
    if (!paused) return null;
    const isAsking = this.requests.get(sessionId)?.status === "pending";
    return httpError(paused.card === "ready" || isAsking ? NEEDS_ENABLE : pausedMessage(sessionId), 403);
  }

  // Never rejects: a pause the disk refused still holds, and is tried again.
  pause(sessionId, record) {
    return Promise.resolve(this.pauses.set(sessionId, record)).then(
      () => { this.unsaved.delete(sessionId); },
      (error) => {
        this.unsaved.add(sessionId);
        console.warn(`[screen-control] pause of ${sessionId} not saved: ${error.message}`);
      },
    );
  }

  // The person wrote to a paused agent: if its task needs the screen, it may ask once.
  personWrote(sessionId) {
    const paused = this.pauses.get(sessionId);
    if (!paused) return;
    const { notice, ...kept } = paused;
    const mayAsk = (kept.card === null || kept.card === "asked") && this.requests.get(sessionId)?.status !== "pending";
    // What the Stop had to say has been seen.
    if (notice || mayAsk) void this.pause(sessionId, mayAsk ? { ...kept, card: "ready" } : kept);
  }

  // The person closes what their Stop said in the conversation: the pause stays.
  async hideNotice(sessionId) {
    const paused = this.pauses.get(sessionId);
    if (!paused?.notice) return;
    const { notice: _notice, ...kept } = paused;
    await this.pause(sessionId, kept);
  }

  // The person lets it go on, and the agents its Stop had paused with it.
  async resume(sessionId) {
    if (!this.isPaused(sessionId)) return { resumed: false, wasAsking: false };
    const names = this.pauses.namesOf?.(sessionId) || new Set([sessionId]);
    const children = (this.pauses.childrenOf?.(sessionId) || []).filter((child) => names.has(this.pauses.get(child)?.by));
    const lifted = await this.lift(sessionId);
    for (const child of children) await this.lift(child);
    return lifted;
  }

  // A card it was waiting on is answered, unless this computer still misses something.
  async lift(sessionId) {
    // Lifted in memory whatever the disk says; unsaved, a restart only brings the pause back, and one failure must not
    // keep the other agents of this Stop paused.
    await Promise.resolve(this.pauses.set(sessionId, null)).catch((error) => console.warn(`[screen-control] lifted pause of ${sessionId} not saved: ${error.message}`));
    this.unsaved.delete(sessionId);
    const request = this.requests.get(sessionId);
    if (request?.status !== "pending") return { resumed: true, wasAsking: false };
    const need = await this.need();
    if (need || !this.isMasterOn()) request.need = need;
    else request.status = "enabled";
    return { resumed: true, wasAsking: true };
  }

  busyWith(sessionId) {
    const isKept = (session) => (session.controller === "agent" ? session.holdsScreen : session.ask || this.now() - session.lastActiveAtMs < TAKEN_RELEASE_MS);
    return [...this.sessions.values()].find((session) => session.sessionId !== sessionId && isKept(session)) || null;
  }

  // The owner watches and drives this computer from the page: an agent on the screen is stopped, none takes it meanwhile.
  async takeForOwner() {
    this.isOwnerDriving = true;
    await Promise.all([...new Set([...this.sessions.keys(), this.opening?.sessionId].filter(Boolean))].map((id) => this.stop(id)));
  }

  giveBackFromOwner() { this.isOwnerDriving = false; }

  // The agent on the screen waits for an answer that does not come, and this one would get the screen: that card ends now. In one
  // step with taking the screen, so that an answer comes either before, and counts, or after, and is refused.
  endUnanswered(sessionId) {
    const chromeHolder = this.chromeHolder();
    if (this.opening || (chromeHolder && chromeHolder !== sessionId)) return;
    const other = this.busyWith(sessionId);
    if (!other || other.unansweredSinceMs === null || this.now() - other.unansweredSinceMs < UNANSWERED_MS) return;
    other.endUnanswered();
    this.park(other.sessionId);
  }

  // An agent that would be refused for lack of an approved plan must be before the screen is opened, or kept, for it.
  assertPlanned(sessionId) {
    if (this.modeOf(sessionId) !== "supervised") return;
    const session = this.cardsOf(sessionId);
    if (!session?.planApproved && session?.controller !== "user") throw httpError(session?.hasPlanEnded ? `${PLAN_ENDED} ${PLAN_NEEDED}` : PLAN_NEEDED, 409);
  }

  // An approval that has waited too long for the screen; the agent is told why for as long as one is kept.
  endLatePlan(sessionId) {
    const session = this.planning.get(sessionId);
    if (!session?.planApproved) return;
    const nowMs = this.now();
    if (nowMs - session.planWaitsSinceMs < PLAN_MAX_WAIT_MS && nowMs - session.lastActiveAtMs <= PLAN_KEPT_MS) return;
    Object.assign(session, { planApproved: false, hasPlanEnded: true, lastActiveAtMs: nowMs });
  }

  // The card of a plan. Nobody knows when it will be answered: the screen is left to the others meanwhile.
  async requestPlan(sessionId, summary, short) {
    this.assertEnabled(sessionId);
    if (this.modeOf(sessionId) !== "supervised" || this.get(sessionId)?.controller === "user") return (await this.acquire(sessionId)).requestConfirm("plan", summary, short);
    const { available, message } = this.availability();
    if (!available) throw httpError(message, 503);
    if (await this.need()) throw httpError(NEEDS_ENABLE, 403);
    await this.opening?.promise.catch(() => {});
    this.assertEnabled(sessionId);
    const session = this.planning.get(sessionId) || this.park(sessionId);
    Object.assign(session, { planApproved: false, hasPlanEnded: false });
    return session.requestConfirm("plan", summary, short);
  }

  // Closes this agent's screen, if it has one, and keeps its cards.
  park(sessionId) {
    const open = this.sessions.get(sessionId);
    const session = this.newSession(sessionId, NO_SCREEN);
    // An approved plan waits from now: the time it was at work does not count.
    if (open) Object.assign(session, open.carried(), { planWaitsSinceMs: this.now() });
    this.planning.set(sessionId, session);
    this.sessions.delete(sessionId);
    if (open) this.parking = Promise.all([this.parking, open.close()]);
    return session;
  }

  // Another agent needs the screen of this one, or it does nothing with it.
  async leaveScreen(session) {
    if (session.confirmations.view()) {
      this.park(session.sessionId);
      return this.parking;
    }
    this.keepHandBack(session);
    return this.close(session.sessionId);
  }

  keepHandBack({ sessionId, handBack, interrupted, mustLook }) {
    if (handBack) this.unread.set(sessionId, { handBack, interrupted, mustLook });
  }

  // The agent's session, started by its first command. isActing: the command changes something on the screen.
  async acquire(sessionId, { isActing = false } = {}) {
    if (this.tidying.size && !await this.afterTidying()) throw httpError(SCREEN_BUSY, 409);
    this.assertEnabled(sessionId);
    if (this.isOwnerDriving) throw httpError("The owner is controlling this computer from Noyau. Wait until they leave, then try again.", 409);
    this.endLatePlan(sessionId);
    if (isActing) this.assertPlanned(sessionId);
    const existing = this.sessions.get(sessionId);
    if (existing && !existing.isClosed) return existing;
    if (await this.need()) throw httpError(NEEDS_ENABLE, 403);
    if (this.probing) await this.probing;
    this.endUnanswered(sessionId);
    if (this.busyWith(sessionId) || (this.opening && this.opening.sessionId !== sessionId)) {
      const planned = this.planning.get(sessionId);
      if (planned) planned.lastActiveAtMs = this.now();
      const minutes = planned?.planApproved ? Math.max(1, Math.ceil((planned.planWaitsSinceMs + PLAN_MAX_WAIT_MS - this.now()) / 60_000)) : 0;
      throw httpError(`Another agent has the screen. Wait for it to finish, then try again.${minutes ? ` Your plan stays approved for ${minutes} more minute${minutes > 1 ? "s" : ""}, then you need a new one.` : ""}`, 409);
    }
    const chromeHolder = this.chromeHolder();
    if (chromeHolder && chromeHolder !== sessionId) throw httpError("Another agent is using Chrome on this screen. Wait for it to finish, then try again.", 409);
    this.opening ||= { sessionId, promise: this.open(sessionId).finally(() => { this.opening = null; }) };
    return this.opening.promise;
  }

  // Real input that is not the person's: what reaches the driver while they are not the one driving, and pages opened for an agent.
  stampAgentInput() { this.agentInputAtMs = this.now(); }

  markAgentInput(session) {
    const { driver } = session;
    for (const name of REAL_INPUT) {
      const send = driver?.[name];
      if (!send) continue;
      driver[name] = async (...args) => {
        const isPersons = session.controller === "user";
        if (!isPersons) this.stampAgentInput();
        try { return await send.apply(driver, args); } finally { if (!isPersons) this.stampAgentInput(); }
      };
    }
    return session;
  }

  // Why a click of the person may not count as theirs, so that it cannot answer a window of macOS; null when it does.
  // An agent that clicks in a browser signed in to Noyau sends a "person's" click right after its own real one.
  personClickRefusal(sessionId) {
    const chromeHolder = this.chromeHolder();
    if (this.busyWith(sessionId) || (chromeHolder && chromeHolder !== sessionId) || (this.opening && this.opening.sessionId !== sessionId)) return "busy";
    if (this.tidying.size || this.now() - this.agentInputAtMs < AGENT_INPUT_QUIET_MS) return "later";
    return null;
  }

  newSession(sessionId, driver, { isLogged = () => true, onStop = () => {} } = {}) {
    return this.markAgentInput(new ScreenSession({
      sessionId, driver, now: this.now, mode: this.modeOf(sessionId), getMode: () => this.modeOf(sessionId), getGrant: () => this.grantOf(sessionId),
      onUnasked: (kind) => { void this.grants.add(sessionId, kind, this.now()).catch((error) => console.warn(`[screen-control] unasked action of ${sessionId} not counted: ${error.message}`)); },
      onMode: (mode) => { this.modes.set(sessionId, mode); this.saveMode(sessionId, mode); },
      onStop: () => { onStop(); void this.stop(sessionId); },
      onKept: () => this.onKept?.(sessionId),
      onActionStopped: () => this.onActionStopped(sessionId),
      openPage: this.openPage && (async (url, browser, options) => {
        this.stampAgentInput();
        try { return await this.openPage(sessionId, url, browser, options); } finally { this.stampAgentInput(); }
      }),
      browserOfPage: this.browserOfPage && ((url) => this.browserOfPage(sessionId, url)),
      cardOfWrite: (action) => this.cardOfWrite(sessionId, action),
      postOf: this.postOf,
      refuseWindow: this.refuseWindow && ((targets, action) => this.refuseWindow(sessionId, targets, action)),
      onStep: ({ atMs: _atMs, actor, action, ...details }) => { if (isLogged()) void this.logOf(sessionId).record({ actorId: actor, action, details }); },
    }));
  }

  async open(sessionId) {
    const { driver, reason } = this.pick();
    if (!driver) throw httpError(UNAVAILABLE[reason], 503);
    await this.parking;
    for (const other of [...this.sessions.values()]) if (other.sessionId !== sessionId && !other.holdsScreen) await this.leaveScreen(other);
    let isStarted = false;
    let isStopHeard = false;
    const session = this.newSession(sessionId, driver, { isLogged: () => isStarted, onStop: () => { isStopHeard = true; } });
    try {
      await session.start();
      this.silent = null;
      await pause(this.presenceCheckMs);
    } catch (error) {
      this.silent = { message: error.message, atMs: this.now() };
      await session.close();
      throw httpError(`Noyau cannot reach this computer's screen: ${error.message}`, 503);
    }
    if (session.controller === "user") {
      await session.close();
      throw httpError("The user is using this computer right now. Wait a minute, then try again.", 409);
    }
    // Turned off while it was opening.
    if (!this.isEnabled(sessionId) || this.isPaused(sessionId)) {
      await session.close();
      this.assertEnabled(sessionId);
    }
    // Heard the stop shortcut while opening: a host that did refuses input from then on, so this session is never kept,
    // even if the person has already let the agent go on.
    if (isStopHeard) {
      await session.close();
      this.assertEnabled(sessionId);
      throw httpError("The person pressed the stop shortcut while the screen was opening: nothing was done. Go on only if they tell you to.", 409);
    }
    isStarted = true;
    const planned = this.planning.get(sessionId);
    this.planning.delete(sessionId);
    if (planned) Object.assign(session, planned.carried());
    const left = this.unread.get(sessionId);
    this.unread.delete(sessionId);
    if (left && this.now() - left.handBack.atMs < HAND_BACK_KEPT_MS) Object.assign(session, left);
    session.tidy = new Tidy({ ledger: this.ledger, session, report: this.tidyReport("done"), ...this.tidyPacing });
    this.sessions.set(sessionId, session);
    session.showBanner(this.nameOf(sessionId) || "");
    return session;
  }

  async close(sessionId) {
    const closing = [this.sessions, this.planning].flatMap((sessions) => {
      const session = sessions.get(sessionId);
      sessions.delete(sessionId);
      return session ? [session.close()] : [];
    });
    await Promise.all(closing);
    return closing.length > 0;
  }

  // The user's Stop: the running action ends, the screen closes and this agent is paused, with those it created. No setting
  // is touched.
  async stop(sessionId) {
    // Someone who stops an agent does not expect it to come back acting without asking.
    const stopped = [sessionId, ...(this.pauses.childrenOf?.(sessionId) || [])];
    this.leaveDefault(stopped);
    const ended = this.endEveryUnattended((id) => stopped.includes(id));
    const others = (this.pauses.childrenOf?.(sessionId) || []).filter((child) => !this.isPaused(child));
    const atMs = this.now();
    const saved = [sessionId, ...others].map((id) => {
      const kept = this.pause(id, { atMs, card: null, ...(id === sessionId ? { notice: true } : { by: sessionId }) });
      // A card it was waiting on goes: that is no refusal, the person's next message may still bring one.
      const request = this.requests.get(id);
      if (request?.status === "pending") request.status = "denied";
      this.onStopped(id);
      const session = this.cardsOf(id);
      if (session && !session.isClosed) session.logStep("user", "stop");
      return kept;
    });
    await Promise.all([sessionId, ...others].map((id) => this.close(id)));
    await Promise.all(saved);
    await ended;
  }

  // After a setting changed: nobody keeps a screen they are no longer allowed to use.
  async closeDisabled() {
    await this.endEveryUnattended((id) => !this.isEnabled(id));
    await Promise.all(this.sessionIds().filter((id) => !this.isEnabled(id)).map((id) => this.close(id)));
  }

  // The agent finished. A screen the user took back stays theirs: closing must not be a way around it.
  async release(sessionId, { isKeeping = false, why = "" } = {}) {
    const session = this.get(sessionId);
    if (session?.controller === "user") return { closed: false };
    // Taken while tidying: the screen stays the person's.
    return this.whileTidying(() => { session.isTidyOver = true; }, async () => {
      let note = "";
      // A check's tab that was not closed by tidySession is the person's from now on: no later tidy knows it.
      if (sessionId.startsWith(ACCOUNT_CHECK)) for (const entry of await this.ledger.of(sessionId)) await this.ledger.forget(entry.id);
      else if (session) note = await session.tidyUp({ isKeeping, why });
      // The screen was given back before: what it left is still its own to keep for the person.
      else if (isKeeping) for (const entry of await this.ledger.of(sessionId)) await this.ledger.update(entry.id, { isKept: true, why });
      if (this.get(sessionId)?.controller === "user") return { closed: false };
      const closed = await this.close(sessionId);
      await Promise.resolve(this.onReleased(sessionId)).catch((error) => console.warn(`[screen-control] after ${sessionId}: ${error.message}`));
      return { closed, ...(note ? { note } : {}) };
    });
  }

  // The answer typed by this agent was read on the page (comments/claim-press.js): see Tidy.confirmed.
  async confirmWrite(sessionId, cardId) {
    const session = this.get(sessionId);
    if (session && !session.isClosed) await session.noted("confirmed", cardId);
  }

  // Whether the page in front of this window of a project's browser is one this agent opened.
  async hasOpened(sessionId, window) {
    const shown = (await this.pick().driver?.chromeWindows?.().catch(() => []) || []).find((one) => one.active);
    const browser = `${window.appId || window.app}#${window.project}`;
    return Boolean(shown?.url) && (await this.ledger.of(sessionId)).some((entry) => entry.kind === "page" && entry.browser === browser && this.isOpenedAddress(entry.url, shown.url));
  }

  // The tab an account check opened, closed under the same rules as at `done`, and awaited by the check itself.
  async tidySession(sessionId) {
    const session = this.get(sessionId);
    if (!session || session.controller === "user") return;
    await this.whileTidying(() => { session.isTidyOver = true; }, () => session.tidyUp());
  }

  // Nothing else takes the screen while a tidy runs: the next session waits for its end, or stops it (afterTidying).
  whileTidying(stop, work) {
    const done = work();
    const running = { stop, ended: done.then(() => {}, () => {}).finally(() => { this.tidying.delete(running); }) };
    this.tidying.add(running);
    return done;
  }

  // -> false when a tidy told to stop still has not let go: nothing else may act beside it.
  async afterTidying() {
    const over = async (ms) => {
      let timer;
      const ended = (async () => { while (this.tidying.size) await Promise.all([...this.tidying].map((one) => one.ended)); return true; })();
      const isOver = await Promise.race([ended, new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); })]);
      clearTimeout(timer);
      return isOver;
    };
    if (await over(this.tidyWaitMs)) return true;
    for (const one of this.tidying) one.stop();
    return over(this.tidyStopMs);
  }

  // The journal of what was closed and what stayed (screen-control/tidy.jsonl): the site only, never an address or a title.
  tidyReport(by) {
    return (entry, reason) => {
      const address = entry.url || entry.tabs?.find((tab) => !tab.isPersons && tab.url)?.url;
      const site = address && URL.canParse(address) ? new URL(address).origin : entry.appId;
      const action = reason === null ? "closed" : reason === "gone" ? "gone" : "kept";
      void this.logOf("tidy").record({ actorId: "noyau", action, targetId: entry.agentId, details: { by, browser: entry.browser || entry.appId, site, ...(action === "kept" ? { reason } : {}) } });
    };
  }

  // A window the person closed leaves the ledger at once, without taking the screen. A locked screen lists nothing.
  async forgetClosed() {
    const own = (await this.ledger.load()).filter((entry) => entry.kind === "own");
    const { driver } = own.length ? this.pick() : {};
    if (!driver || await driver.isLocked()) return;
    const tidy = new Tidy({ ledger: this.ledger, session: { driver } });
    for (const entry of own) if (!await tidy.own.isThere(entry)) await this.ledger.forget(entry.id);
  }

  // What the app says of the pages agents left: those that would not close, those kept for the person.
  async leftTabs() { return leftOpen(await this.ledger.load()); }

  // The person asked for it: at once, whatever was tried before, and although they are at the computer. -> also what came of it:
  // tabs closed, tabs that were gone already, those left and why, and what cut it short ("locked", "taken").
  async closeLeftTabs() {
    if (this.opening || this.sessions.size || this.chromeHolder()) throw httpError("An agent has the screen. Try again when it is done.", 409);
    const entries = (await this.ledger.load()).filter((entry) => !entry.isKept && !entry.isAsked && !entry.isMuted && (entry.tries || 0) > 0);
    const counts = new Map(entries.map((entry) => [entry.id, tabCount(entry)]));
    const gone = new Set();
    let stopped = null;
    if (await this.pick().driver?.isLocked()) stopped = "locked";
    else if (entries.length) await this.tidyNow(entries, { isAsked: true, onGone: (entry) => gone.add(entry.id) }).catch((error) => { console.warn(`[screen-control] tabs the person asked to close: ${error.message}`); stopped = "taken"; });
    const now = await this.ledger.load();
    const result = { closed: 0, gone: 0, left: [], stopped };
    for (const [id, count] of counts) {
      const entry = now.find((one) => one.id === id);
      if (!entry && gone.has(id)) result.gone += count;
      else result.closed += Math.max(0, count - (entry ? tabCount(entry) : 0));
      if (entry) result.left.push(entry);
    }
    // At least one tab is still there: said until it goes, or the person wants to hear no more of it.
    for (const entry of result.left) if (!isTold(entry)) await this.ledger.update(entry.id, { tries: TOLD_AFTER_TRIES }, { isQuiet: true });
    return { ...leftOpen(now), result: { ...result, left: result.left.map(leftView) } };
  }

  async leftEntry(id) {
    const entry = (await this.ledger.load()).find((one) => one.id === id);
    if (!entry) throw httpError("This tab is no longer open.", 404);
    return entry;
  }

  // "Show the tab": in front of the person, on this computer.
  async showLeftTab(id) {
    if (this.opening || this.sessions.size || this.chromeHolder()) throw httpError("An agent has the screen. Try again when it is done.", 409);
    const entry = await this.leftEntry(id);
    let isShown = false;
    await this.tidyNow([], { isAsked: true, work: async (tidy, check) => { isShown = await tidy.reveal(entry, check); if (!isShown && entry.kind === "page") await tidy.recount([entry], new Map([[entry.id, ""]]), check); } });
    if (!isShown) throw httpError((await this.ledger.load()).includes(entry) ? "This tab could not be shown." : "This tab is no longer open.", 409);
  }

  async muteLeftTab(id) { await this.ledger.update((await this.leftEntry(id)).id, { isMuted: true }, { isQuiet: true }); return this.leftTabs(); }

  // Told to the person, and gone since: seen in the window they have in front, without touching it.
  async forgetToldGone() {
    if (this.opening || this.sessions.size || this.now() - this.toldGoneAtMs < TOLD_LOOK_MS) return;
    const told = (await this.ledger.load()).filter((entry) => entry.kind === "page" && isTold(entry));
    const { driver } = told.length ? this.pick() : {};
    if (!driver) return;
    this.toldGoneAtMs = this.now();
    if (!await driver.isLocked()) await new Tidy({ ledger: this.ledger, session: { driver }, report: this.tidyReport("sweep") }).forgetGone(told);
  }

  // What an agent that is gone, or whose turn ended ten minutes ago, left open: closed only on a free screen with nobody
  // at the computer, and tried again at later passes.
  async tidyForgotten() {
    if (this.opening || this.sessions.size || this.now() - this.tidiedAtMs < TIDY_RETRY_MS || !this.isMasterOn()) return;
    if (this.now() - this.forgotAtMs >= TIDY_RETRY_MS) {
      this.forgotAtMs = this.now();
      await this.forgetClosed();
    }
    const known = await this.ledger.load();
    if (!known.length) return;
    const ids = [...new Set(known.map((entry) => entry.agentId))];
    const working = await Promise.all(ids.map((id) => Promise.resolve(this.isAgentWorking(id)).catch(() => true)));
    const facts = { isAgentGone: this.isAgentGone, workingIds: new Set(ids.filter((_id, at) => working[at])), now: this.now() };
    const entries = known.filter((entry) => isForgotten(entry, facts) && !this.isPaused(entry.agentId));
    if (!entries.length || this.opening || this.sessions.size || this.chromeHolder()) return;
    await this.tidyNow(entries);
  }

  async tidyNow(entries, options = {}) {
    this.tidiedAtMs = this.now();
    let isOver = false;
    this.opening = { sessionId: TIDY, promise: this.whileTidying(() => { isOver = true; }, () => this.tidyWith(entries, () => isOver, options)).finally(() => { this.opening = null; }) };
    await this.opening.promise;
  }

  async tidyWith(entries, isOver = () => false, { isAsked = false, onGone = () => {}, work = (tidy, check) => tidy.close(entries, check) } = {}) {
    const { driver } = this.pick();
    if (!driver) return;
    const session = this.newSession(TIDY, driver, { isLogged: () => false });
    try {
      // A driver that cannot tell how long the person has been away leaves everything open.
      if (!driver.personIdleMs) return;
      await session.start();
      if (!isAsked && (await driver.isLocked() || !canSweep({ isScreenHeld: false, personIdleMs: await driver.personIdleMs() }))) return;
      const turn = session.turn;
      const check = () => { if (session.turn !== turn || session.controller !== "agent" || isOver()) throw new Error("The person or another session took the screen."); };
      // The hand that pressed the button is still on the mouse.
      if (isAsked) session.graceUntilMs = this.now() + ASKED_GRACE_MS;
      session.showBanner("Noyau");
      const write = this.tidyReport("sweep");
      const report = (entry, reason) => { if (reason === "gone") onGone(entry); write(entry, reason); };
      await work(new Tidy({ ledger: this.ledger, session, report, isSweep: true, isForced: isAsked, ...this.tidyPacing }), check);
    } finally {
      await session.close();
    }
  }

  async purge(sessionId) {
    this.unread.delete(sessionId);
    await this.close(sessionId);
    await this.logs.get(sessionId)?.queue;
    this.logs.delete(sessionId);
    await fs.rm(path.join(this.root, `${sessionId}.jsonl`), { force: true });
  }

  sweep() {
    void this.forgetToldGone().catch((error) => console.warn(`[screen-control] tabs already gone: ${error.message}`));
    void this.tidyForgotten().catch((error) => console.warn(`[screen-control] tidy of what agents left: ${error.message}`));
    for (const id of this.unsaved) void this.pause(id, this.pauses.get(id));
    // Also when the permission itself was taken back: given again later, it must not bring this mode with it.
    const warn = (error) => console.warn(`[screen-control] end of full autonomy not saved: ${error.message}`);
    void this.endEveryUnattended((id) => !this.ownGrantOf(id) || !this.isEnabled(id)).catch(warn);
    if (!this.defaultGrant()) void this.endDefaultUnattended().catch(warn);
    for (const session of [...this.sessions.values()]) {
      session.grant();
      if (session.controller !== "agent") continue;
      session.confirmations.expireAbandoned();
      // Waiting for the founder's answer is not idling: the clock restarts once the card is settled.
      if (session.confirmations.view() && session.holdsScreen) session.lastActiveAtMs = this.now();
      else if (this.now() - session.lastActiveAtMs > IDLE_CLOSE_MS) {
        void this.leaveScreen(session);
      }
    }
    for (const session of [...this.planning.values()]) {
      session.grant();
      this.endLatePlan(session.sessionId);
      session.confirmations.expireAbandoned();
      if (session.confirmations.view()) session.lastActiveAtMs = this.now();
      else if (this.now() - session.lastActiveAtMs > (session.planApproved || session.hasPlanEnded ? PLAN_KEPT_MS : IDLE_CLOSE_MS)) void this.leaveScreen(session);
    }
  }

  async forget(liveSessionIds) {
    if (!liveSessionIds?.size) return;
    for (const id of this.sessionIds()) if (!liveSessionIds.has(id)) await this.close(id);
  }

  // Also how the option is turned off: the sweeper goes on, for the screens opened once it is on again.
  async closeAll() {
    await Promise.all([this.parking, ...this.sessionIds().map((id) => this.close(id))]);
    await Promise.all([...this.logs.values()].map((log) => log.queue));
  }
}
