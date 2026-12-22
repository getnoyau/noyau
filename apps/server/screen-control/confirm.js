// SPDX-License-Identifier: AGPL-3.0-only
// One-tap confirmations for what cannot be undone: a payment, a deletion, a public post, signing in to an existing
// account. The agent asks (confirm), the founder answers on a card, and the answer unlocks exactly one action of that
// kind. The server refuses the action without it, whatever the agent believes it is clicking.
// "plan" is the supervised mode's one approval of the agent's numbered steps; the others are irreversible actions.
export const KINDS = ["pay", "delete", "publish", "sign-in", "system", "plan"];
const APPROVAL_TTL_MS = 5 * 60_000;
// A card no agent waits for any more (its command was killed) expires, so it cannot hold the screen for ever.
const ABANDONED_MS = 30 * 60_000;
const POLL_MS = 250;
const MAX_SUMMARY_CHARS = 300;
const MAX_SHORT_CHARS = 160;
const MAX_PLAN_CHARS = 1200;
// Windows whose title says what the page does: a net under the agent's own declaration.
const TITLE_KINDS = [
  ["pay", /\b(?:checkout|payment|paiement|pay now|billing|payer)\b/i],
  ["delete", /\b(?:delete (?:your |my )?account|close (?:your )?account|supprimer (?:le |mon )?compte)\b/i],
];

// The system settings app is open to agents (sound, display, Wi-Fi choice...); these panels change who can get in, what is
// protected or whether the machine can be recovered, so each change needs the founder's one tap.
const SETTINGS_APPS = /control-center|systemsettings|system-settings|systempreferences|^settings$|ms-settings|^systemsettings5?$/i;
const SENSITIVE_PANELS = /\b(?:users?|accounts?|passwords?|security|firewall|privacy|permissions?|disks?|partitions?|storage devices|updates?|software update|reset|recovery|vpn|power off|shut ?down|reboot|restart)\b/i;

export const confirmNeeded = (kind) => `This needs the founder's one-tap confirmation first (${kind}): run noyau-screen confirm ${kind} "<what will happen>", wait for the approval, then repeat the action with --intent ${kind}.`;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class Confirmations {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.current = null;
    this.approved = new Map();
    this.counter = 0;
  }

  // short: the agent's own one-line version of a plan, labelled as such on the card. Never kept for an irreversible
  // action: the founder approves what will really happen, not a rewording of it.
  request(kind, summary, short = "") {
    if (!KINDS.includes(kind)) throw Object.assign(new Error(`Say what it is: ${KINDS.join(", ")}.`), { statusCode: 400 });
    if (this.current?.status === "pending") return this.current;
    this.counter += 1;
    this.current = { id: `confirm-${this.now().toString(36)}-${this.counter}`, kind, summary: String(summary || "").trim().slice(0, kind === "plan" ? MAX_PLAN_CHARS : MAX_SUMMARY_CHARS), status: "pending", atMs: this.now() };
    const line = String(short || "").replace(/\s+/g, " ").trim().slice(0, MAX_SHORT_CHARS);
    if (line && kind === "plan") this.current.short = line;
    this.waitedAtMs = this.now();
    return this.current;
  }

  settle(id, isApproved) {
    const current = this.current;
    if (!current || current.id !== id || current.status !== "pending") throw Object.assign(new Error("No such confirmation is waiting."), { statusCode: 404 });
    current.status = isApproved ? "approved" : "declined";
    if (isApproved) this.approved.set(current.kind, this.now() + APPROVAL_TTL_MS);
    return current;
  }

  cancel(id) {
    if (this.current?.id === id && this.current.status === "pending") this.current.status = "cancelled";
  }

  expireAbandoned() {
    if (this.current?.status === "pending" && this.now() - this.waitedAtMs > ABANDONED_MS) this.current.status = "expired";
  }

  async wait(id, waitMs = 25_000) {
    const deadline = this.now() + waitMs;
    for (;;) {
      if (!this.current || this.current.id !== id) throw Object.assign(new Error("No such confirmation is waiting."), { statusCode: 404 });
      this.waitedAtMs = this.now();
      if (this.current.status !== "pending" || this.now() >= deadline) return { id, kind: this.current.kind, status: this.current.status };
      await pause(Math.min(POLL_MS, Math.max(1, deadline - this.now())));
    }
  }

  // Uses up the approval of this kind, once.
  consume(kind) {
    const expiresAt = this.approved.get(kind);
    this.approved.delete(kind);
    return Boolean(expiresAt) && this.now() <= expiresAt;
  }

  // What an action needs: its declared intent, or what the front window's title says. null = nothing.
  needed(action, window) {
    const type = String(action?.type || "");
    if (!["click", "press", "type"].includes(type)) return null;
    if (action.intent !== undefined) return KINDS.includes(action.intent) ? action.intent : null;
    const title = String(window?.title || "");
    if (SETTINGS_APPS.test(String(window?.app || "")) && SENSITIVE_PANELS.test(title)) return "system";
    return TITLE_KINDS.find(([, pattern]) => pattern.test(title))?.[0] || null;
  }

  view() {
    return this.current?.status === "pending" ? this.current : null;
  }
}
