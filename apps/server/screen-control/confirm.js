// SPDX-License-Identifier: AGPL-3.0-only
import { isSensitivePanel } from "./settings-panels.js";
import { parseCombo } from "./keys.js";
import { isCancel, isPowerDialog } from "./power-choices.js";
import { kindOfTitle } from "./title-kinds.js";

// One-tap confirmations for what cannot be undone: a payment, a deletion, a public post, signing in to an existing
// account. The agent asks (confirm), the founder answers on a card, and the answer unlocks exactly one action of that
// kind. The server refuses the action without it, whatever the agent believes it is clicking.
// "accept" (terms, an agreement, a permission window) has no card: the agent accepts under "Full autonomy" only, and says what.
// "plan" is the supervised mode's one approval of the agent's numbered steps; the others are irreversible actions.
export const KINDS = ["pay", "delete", "publish", "sign-in", "system", "accept", "plan"];
const APPROVAL_TTL_MS = 5 * 60_000;
// A card no agent waits for any more (its command was killed) expires, so it cannot hold the screen for ever.
const ABANDONED_MS = 30 * 60_000;
// What presses nothing. Any other action is judged, a new one included.
const PRESSES_NOTHING = new Set(["move", "scroll", "read", "wait", "windows", "focus", "open", "release"]);
export const ACCEPT_IS_YOURS = "Accepting on the founder's behalf is for Full autonomy only, and it is not on: hand over with ask \"<what to accept>\".";
export const ENDED_UNANSWERED = "This request has ended: it had no answer for 5 minutes and another agent took the screen. Nothing was approved. The agent will ask again.";
const POLL_MS = 250;
const MAX_SUMMARY_CHARS = 300;
const MAX_SHORT_CHARS = 160;
const MAX_PLAN_CHARS = 1200;

export const confirmNeeded = (kind, { leave = null } = {}) => `This needs the founder's one-tap confirmation first (${kind}): run noyau-screen confirm ${kind} "<what will happen>", wait for the approval, then repeat the action with --intent ${kind}.${leave ? howToLeave(leave) : ""}`;

const howToLeave = ({ byKey, chord = CLOSES_WINDOW }) => ` To leave this settings page instead, no confirmation is needed: focus another window (noyau-screen windows, then focus <id>)${byKey ? `, or press ${chord}` : ""}.`;

// What closes the front window, or opens the system's launcher, and presses nothing in the page. The launcher's key only where the
// launcher becomes the front window: GNOME still gives the page under its overview, so everything after it would be refused.
const CLOSES_WINDOW = "Alt+F4";
const OPENS_LAUNCHER = "Meta";

export const wrongIntent = (declared, kind) => `You declared ${declared}, but this window needs another approval. ${confirmNeeded(kind)}`;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class Confirmations {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.current = null;
    this.approved = new Map();
    this.waived = null;
    this.counter = 0;
  }

  // short: the agent's own one-line version of a plan, labelled as such on the card. Never kept for an irreversible
  // action: the founder approves what will really happen, not a rewording of it.
  // steps: this card approves that list and nothing else (task-approval.js).
  request(kind, summary, short = "", { steps = null } = {}) {
    if (!KINDS.includes(kind)) throw Object.assign(new Error(`Say what it is: ${KINDS.join(", ")}.`), { statusCode: 400 });
    if (this.current?.status === "pending") return this.current;
    this.counter += 1;
    this.current = { id: `confirm-${this.now().toString(36)}-${this.counter}`, kind, summary: String(summary || "").trim().slice(0, kind === "plan" ? MAX_PLAN_CHARS : MAX_SUMMARY_CHARS), status: "pending", atMs: this.now() };
    const line = String(short || "").replace(/\s+/g, " ").trim().slice(0, MAX_SHORT_CHARS);
    if (line && kind === "plan") this.current.short = line;
    if (steps) this.current.steps = steps;
    this.waitedAtMs = this.now();
    return this.current;
  }

  // Full autonomy: answered at once, on no card. It approves nothing by itself, so it is worth nothing once that mode has ended.
  waive(kind) {
    if (!KINDS.includes(kind)) throw Object.assign(new Error(`Say what it is: ${KINDS.join(", ")}.`), { statusCode: 400 });
    this.counter += 1;
    this.waived = { id: `confirm-${this.now().toString(36)}-${this.counter}`, kind, status: "approved", isWaived: true, atMs: this.now() };
    return this.waived;
  }

  // The card on show when that mode is turned on: whoever waits for it goes on.
  waiveCurrent() {
    const { current } = this;
    current.status = "approved";
    this.waived = { ...current, isWaived: true };
  }

  settle(id, isApproved) {
    const current = this.current;
    if (current?.id === id && current.status === "unanswered") throw Object.assign(new Error(ENDED_UNANSWERED), { statusCode: 409 });
    if (!current || current.id !== id || current.status !== "pending") throw Object.assign(new Error("No such confirmation is waiting."), { statusCode: 404 });
    current.status = isApproved ? "approved" : "declined";
    if (isApproved && !current.steps) this.approved.set(current.kind, this.now() + APPROVAL_TTL_MS);
    return current;
  }

  cancel(id) {
    if (this.current?.id === id && this.current.status === "pending") this.current.status = "cancelled";
  }

  // Another agent took the screen before any answer: whoever waits reads `message`, and nothing approved earlier stays usable.
  endUnanswered(message) {
    this.approved.clear();
    if (this.current?.status === "pending") Object.assign(this.current, { status: "unanswered", message });
  }

  expireAbandoned() {
    if (this.current?.status === "pending" && this.now() - this.waitedAtMs > ABANDONED_MS) this.current.status = "expired";
  }

  async wait(id, waitMs = 25_000) {
    if (this.waived?.id === id) return { id, kind: this.waived.kind, status: "approved" };
    const deadline = this.now() + waitMs;
    for (;;) {
      if (!this.current || this.current.id !== id) throw Object.assign(new Error("No such confirmation is waiting."), { statusCode: 404 });
      this.waitedAtMs = this.now();
      if (this.current.status !== "pending" || this.now() >= deadline) return { id, kind: this.current.kind, status: this.current.status, ...(this.current.message ? { message: this.current.message } : {}) };
      await pause(Math.min(POLL_MS, Math.max(1, deadline - this.now())));
    }
  }

  isApproved(kind) {
    return this.now() <= (this.approved.get(kind) ?? -Infinity);
  }

  // Uses up the approval of this kind, once.
  consume(kind) {
    const expiresAt = this.approved.get(kind);
    this.approved.delete(kind);
    return Boolean(expiresAt) && this.now() <= expiresAt;
  }

  canPress(action) { return !PRESSES_NOTHING.has(String(action?.type || "")); }

  // What the window itself says the action needs, null = nothing. The declared intent is judged apart (declaredKind).
  needed(action, window) {
    if (!this.canPress(action)) return null;
    if (isPowerDialog(window)) return isCancel(action) ? null : "system";
    return isSensitivePanel(window) ? "system" : kindOfTitle(window?.title);
  }

  // Whether the front window is a settings page the agent may leave; not by a key when the page could not be identified.
  exitOf(front) {
    return front && isSensitivePanel(front) && !kindOfTitle(front.title) ? { byKey: front.panel !== null } : null;
  }

  // The chord that leaves it, exactly; an action that declares what it does is judged like any other.
  leavingChord(action, front, { isLauncherInFront = false, closeWindow = CLOSES_WINDOW } = {}) {
    if (action?.type !== "press" || action.intent || !this.exitOf(front)?.byKey) return null;
    const { modifiers, key } = parseCombo(action.key);
    const chord = [...modifiers, key].join("+");
    return chord === closeWindow || (isLauncherInFront && chord === OPENS_LAUNCHER) ? chord : null;
  }

  // An unknown intent, or the plan's, declares nothing.
  declaredKind(action) {
    return this.canPress(action) && KINDS.includes(action.intent) && action.intent !== "plan" ? action.intent : null;
  }

  view() {
    return this.current?.status === "pending" ? this.current : null;
  }
}
