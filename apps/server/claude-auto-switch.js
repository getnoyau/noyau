// SPDX-License-Identifier: AGPL-3.0-only
import { selectClaudeAccount } from "./claude-account-selection.js";

const MAX_AGE = 15 * 60_000;
function recent(timestamp, now) {
  const at = Date.parse(timestamp || "");
  return Number.isFinite(at) && at <= now && now - at <= MAX_AGE;
}
const trustedQuota = (quota) => ["usage-live", "statusline-live"].includes(quota?.source);
export function claudeQuotaExhausted(quota, now = Date.now()) {
  if (!trustedQuota(quota) || !recent(quota?.updatedAt, now)) return false;
  return [quota?.fiveHour, quota?.sevenDay].some((window) => {
    if (window?.remainingPercent !== 0) return false;
    if (!window.resetsAt) return true;
    const reset = Date.parse(window.resetsAt);
    return Number.isFinite(reset) && reset > now;
  });
}

// Fail closed: only a recently finished Claude turn, known distinct identities,
// fresh real quota (or the engine's own limit screen) and no pending input.
export class ClaudeAutoSwitch {
  constructor({ registry, listSessions, metadata, primaryProfileId, hasClients, hasPending, blocker, withLock, handover, paneLimited = async () => false, enabled = () => true, canUse = (profileId) => profileId === primaryProfileId, rank = () => null, now = () => Date.now(), interval = 60_000 }) {
    Object.assign(this, { registry, listSessions, metadata, primaryProfileId, hasClients, hasPending, blocker, withLock, handover, paneLimited, enabled, canUse, rank, now, interval });
    this.timer = null; this.running = null; this.attempted = new Map(); this.refreshedAt = 0; this.skipped = new Map();
  }
  // Last refusal reason per blocked agent: without it, a missed switch stayed invisible.
  skip(id, reason) {
    const last = this.skipped.get(id);
    this.skipped.set(id, { reason, at: this.now() });
    if (!last || last.reason !== reason || this.now() - last.at > 10 * 60_000) console.warn(`[Claude switch] ${id} stays on its account: ${reason}`);
  }
  // Agent already stopped by the limit: a reading older than 15 min must not leave it blocked for hours.
  async freshen({ choosing = false } = {}) {
    if (this.now() - this.refreshedAt < 2 * 60_000 || typeof this.registry.refresh !== "function") return false;
    this.refreshedAt = this.now();
    await (choosing ? this.registry.refreshToChoose() : this.registry.refresh()).catch(() => {});
    return true;
  }
  start() { if (!this.timer) { this.timer = setInterval(() => { void this.tick().catch(() => {}); }, this.interval); this.timer.unref?.(); } }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  // A stuck turn (input lock never released) must not freeze all later switches.
  tick() {
    if (this.running && this.now() - this.runningSince < 5 * 60_000) return this.running;
    this.runningSince = this.now();
    const run = this.run().finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }
  async run() {
    const now = this.now();
    if (!recent(this.registry.checkedAt, now) && !await this.freshen()) return 0;
    let accounts = this.registry.snapshot(); let switched = 0;
    for (const session of await this.listSessions()) {
      const id = session.id, metadata = this.metadata(id);
      if (!session.managed || session.assistant !== "claude" || !metadata) continue;
      const profileId = metadata.profileId || this.primaryProfileId;
      if (!this.enabled(profileId)) continue;
      if (metadata.autoClaudeSwitch === false) continue;
      // Limit screen shown: direct proof of exhaustion, the agent no longer works and nothing is lost.
      const limited = await this.paneLimited(id).catch(() => false);
      if (!limited && (metadata.agentState !== "available" || !recent(metadata.lastClaudeTurnCompletedAt, now))) continue;
      if (now - (this.attempted.get(id) || 0) < (limited ? 5 * 60_000 : MAX_AGE)) continue;
      if (this.hasPending(id)) { if (limited) this.skip(id, "saisie en attente"); continue; }
      const currentId = metadata.claudeAccountId || "primary";
      const candidates = () => {
        const current = accounts.find((account) => account.id === currentId);
        const alternatives = current?.identity ? accounts.filter((account) => account.id !== "primary" && account.enabled !== false && this.canUse(profileId, `claude:${account.id}`) && account.identity && account.identity !== current.identity && trustedQuota(account.quota)) : [];
        return { current, target: selectClaudeAccount(alternatives, { currentId, now: this.now(), rank: this.rank(profileId) }) };
      };
      let { current, target } = candidates();
      // Idle accounts are not measured in the background: they are now that one is needed.
      if ((limited || claudeQuotaExhausted(current?.quota, now)) && (!target || !current?.identity) && await this.freshen({ choosing: true })) { accounts = this.registry.snapshot(); ({ current, target } = candidates()); }
      if (!current?.connected || !current.identity) { if (limited) this.skip(id, "current account not identified"); continue; }
      if (!limited && !claudeQuotaExhausted(current.quota, now)) continue;
      if (!target) { if (limited) this.skip(id, "no other account with recently measured quota"); continue; }
      let pendingBehind = () => false;
      const verify = async (locked = false) => {
        if (this.hasPending(id, { locked }) || (locked && pendingBehind())) return "Agent being viewed or input in progress.";
        if (!recent(this.registry.checkedAt, this.now())) return "Account identities not refreshed.";
        const latest = this.metadata(id);
        if (!latest || (latest.claudeAccountId || "primary") !== currentId) return "Agent state changed.";
        if (limited) { if (!await this.paneLimited(id).catch(() => false)) return "Limit no longer displayed."; }
        else if (latest.agentState !== "available" || latest.lastClaudeTurnCompletedAt !== metadata.lastClaudeTurnCompletedAt) return "Agent state changed.";
        else if (!claudeQuotaExhausted(this.registry.store.get(this.registry.key(currentId)), this.now())) return "Source quota not confirmed.";
        const latestTarget = this.registry.snapshot().find((account) => account.id === target.id);
        if (!trustedQuota(latestTarget?.quota) || !selectClaudeAccount([latestTarget], { currentId, now: this.now() })) return "Target quota not confirmed.";
        try {
          const [sourceIdentity, targetIdentity] = await Promise.all([this.registry.accounts.inspect(currentId === "primary" ? null : currentId), this.registry.accounts.inspect(target.id === "primary" ? null : target.id)]);
          if (!sourceIdentity.connected || !targetIdentity.connected || !sourceIdentity.identity || !targetIdentity.identity || sourceIdentity.identity !== current.identity || targetIdentity.identity !== target.identity || sourceIdentity.identity === targetIdentity.identity) return "Account identities changed.";
        } catch { return "Account identities cannot be verified."; }
        return await this.blocker(id, { limited });
      };
      const refused = await verify();
      if (refused) { if (limited) this.skip(id, refused); continue; }
      this.attempted.set(id, now);
      try {
        await this.withLock(id, async (queuedAfter = () => false) => {
          pendingBehind = queuedAfter;
          const reason = await verify(true); if (reason) throw new Error(reason);
          await this.handover.switch({ id, session, metadata: this.metadata(id), targetAccountId: target.id === "primary" ? null : target.id, extraBlocker: () => verify(true), resume: limited });
        });
        switched += 1; this.skipped.delete(id);
        break; // Avoid simultaneous migrations and allow quota readings to refresh.
      } catch (error) { if (limited) this.skip(id, String(error?.message || "switch refused").slice(0, 160)); }
    }
    return switched;
  }
}
