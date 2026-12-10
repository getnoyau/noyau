// SPDX-License-Identifier: AGPL-3.0-only
// Subscriptions enabled or not, per-profile switch mode, and automatic switches at the quota limit
// (another Codex account, then another engine). Switching between Claude accounts stays in claude-auto-switch.js.
import { quotaConfirmed, quotaWindows, subscriptionKey } from "../../packages/shared/quota-fallback.js";

export const AUTO_SWITCH_MODES = ["off", "account", "engine"];
const DEFAULT_AUTO_SWITCH = "account";
const KEY = /^(claude|codex):[a-z0-9-]{1,64}$|^antigravity$|^[a-z][a-z0-9-]{1,30}:([a-z][a-z0-9-]{1,30}-[a-f0-9]{24}|primary)$/;

export class Subscriptions {
  constructor({ store }) { this.store = store; }
  disabledKeys() { return Object.entries(this.store.get("disabled") || {}).filter(([, off]) => off === true).map(([key]) => key); }
  enabled(engine, accountId = null) { return (this.store.get("disabled") || {})[subscriptionKey(engine, accountId)] !== true; }
  async setEnabled(key, enabled) {
    if (!KEY.test(String(key))) throw new Error("Unknown subscription.");
    const disabled = { ...(this.store.get("disabled") || {}) };
    if (enabled) delete disabled[key]; else disabled[key] = true;
    await this.store.set("disabled", disabled);
  }
  // Plan picked by hand for a subscription whose engine does not tell it (machine accounts, Claude, Codex).
  manualPlan(key) { return (this.store.get("plans") || {})[key] || null; }
  async setManualPlan(key, plan) {
    if (!KEY.test(String(key))) throw new Error("Unknown subscription.");
    const plans = { ...(this.store.get("plans") || {}) };
    if (plan) plans[key] = plan; else delete plans[key];
    await this.store.set("plans", plans);
  }
  async forget(engine, accountId) { if (!this.enabled(engine, accountId)) await this.setEnabled(subscriptionKey(engine, accountId), true); }
  mode(profileId) { const value = (this.store.get("autoSwitch") || {})[profileId]; return AUTO_SWITCH_MODES.includes(value) ? value : DEFAULT_AUTO_SWITCH; }
  async setMode(profileId, mode) {
    if (!AUTO_SWITCH_MODES.includes(mode)) throw new Error("Invalid switching mode.");
    await this.store.set("autoSwitch", { ...(this.store.get("autoSwitch") || {}), [profileId]: mode });
  }
  // Engine and account order set in Settings, per profile; null = built-in order.
  priority(profileId) { const order = (this.store.get("priority") || {})[profileId]; return Array.isArray(order) && order.length ? order : null; }
  async setPriority(profileId, keys) {
    if (keys !== null && (!Array.isArray(keys) || keys.length > 200 || !keys.every((key) => KEY.test(String(key))))) throw new Error("Unknown subscription.");
    const priority = { ...(this.store.get("priority") || {}) };
    if (keys?.length) priority[profileId] = [...new Set(keys.map(String))]; else delete priority[profileId];
    await this.store.set("priority", priority);
  }
}

const lowest = (quota) => Math.min(...quotaWindows(quota).map((window) => window.remainingPercent));
// Another account of the same engine: enabled, connected, quota recently read and positive.
// First in the saved priority (rank(account) -> number), else most supplied first.
export function pickAccount(accounts, { currentId = null, now = Date.now(), rank = null } = {}) {
  const current = currentId || "primary";
  return accounts.filter((account) => account && (account.id || "primary") !== current && account.enabled !== false && account.connected === true && quotaConfirmed(account.quota, now))
    .sort((a, b) => (rank ? rank(a) - rank(b) : 0) || lowest(b.quota) - lowest(a.quota) || String(a.id).localeCompare(String(b.id)))[0] || null;
}

const CONVERSATIONAL = ["claude", "codex", "antigravity"];

// One switch per pass, never on an agent with pending input or a handover in progress.
class LimitWatcher {
  constructor(options) {
    Object.assign(this, { now: () => Date.now(), interval: 60_000, hasPending: () => false, busy: () => false, log: console }, options);
    this.timer = null; this.running = null; this.attempted = new Map(); this.limitedSince = new Map(); this.skipped = new Map();
  }
  start() { if (!this.timer) { this.timer = setInterval(() => { void this.tick().catch(() => {}); }, this.interval); this.timer.unref?.(); } }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  tick() { if (!this.running) this.running = this.run().finally(() => { this.running = null; }); return this.running; }
  skip(id, reason) {
    const last = this.skipped.get(id);
    this.skipped.set(id, { reason, at: this.now() });
    if (!last || last.reason !== reason || this.now() - last.at > 10 * 60_000) this.log.warn?.(`[${this.label}] ${id} reste en place : ${reason}`);
  }
  // Agents stopped by their limit, for at least `graceMs` (lets a softer switch happen first).
  async *limitedAgents(engines, graceMs = 0) {
    const now = this.now(), seen = new Set();
    for (const session of await this.listSessions()) {
      const metadata = this.metadata(session.id);
      if (!session.managed || !engines.includes(session.assistant) || !metadata || metadata.autoClaudeSwitch === false) continue;
      if (!await this.paneLimited(session.id).catch(() => false)) continue;
      seen.add(session.id);
      if (!this.limitedSince.has(session.id)) this.limitedSince.set(session.id, now);
      if (now - this.limitedSince.get(session.id) < graceMs || now - (this.attempted.get(session.id) || 0) < 15 * 60_000) continue;
      if (this.hasPending(session.id) || this.busy(session.id)) { this.skip(session.id, "saisie ou passation en cours"); continue; }
      yield { session, metadata };
    }
    for (const id of this.limitedSince.keys()) if (!seen.has(id)) this.limitedSince.delete(id);
  }
}

// Agent at its limit: same thread relaunched on another account of its engine with confirmed quota.
// eligible(metadata) says whose agents may switch; accounts(metadata) lists that owner's candidates; rank(metadata) their priority.
export class AccountAutoSwitch extends LimitWatcher {
  constructor(options) { super({ label: "bascule de compte", engines: [], accountKey: "engineAccountId", eligible: () => true, rank: () => null, ...options }); }
  async run() {
    for await (const { session, metadata } of this.limitedAgents(this.engines)) {
      if (!this.eligible(metadata) || this.mode(metadata.profileId || this.primaryProfileId) === "off") continue;
      const target = pickAccount(await this.accounts(metadata, session), { currentId: metadata[this.accountKey], now: this.now(), rank: this.rank(metadata) });
      if (!target) { this.skip(session.id, "no other account with recently reported quota available"); continue; }
      this.attempted.set(session.id, this.now());
      try { await this.switchAccount({ id: session.id, metadata, target }); return 1; }
      catch (error) { this.skip(session.id, String(error?.message || "switch rejected").slice(0, 160)); }
    }
    return 0;
  }
}

// Codex accounts belong to the primary profile.
export class CodexAutoSwitch extends AccountAutoSwitch {
  constructor(options) { super({ label: "bascule Codex", engines: ["codex"], accountKey: "codexAccountId", eligible: () => true, ...options }); }
}

// No account left for the engine: handover through history to another engine with confirmed quota, if the profile allows it.
export class EngineAutoSwitch extends LimitWatcher {
  constructor(options) { super({ label: "bascule moteur", graceMs: 3 * 60_000, ...options }); }
  async run() {
    for await (const { session, metadata } of this.limitedAgents(CONVERSATIONAL, this.graceMs)) {
      if (this.mode(metadata.profileId) !== "engine") continue;
      if (await this.sameEngineReady(session, metadata)) continue;
      const target = await this.target(session, metadata);
      if (!target) { this.skip(session.id, "no other engine with recently reported quota available"); continue; }
      this.attempted.set(session.id, this.now());
      try { await this.migrate({ session, metadata, ...target }); return 1; }
      catch (error) { this.skip(session.id, String(error?.message || "handover rejected").slice(0, 160)); }
    }
    return 0;
  }
}
