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
  constructor({ registry, listSessions, metadata, primaryProfileId, hasClients, hasPending, blocker, withLock, handover, paneLimited = async () => false, enabled = () => true, now = () => Date.now(), interval = 60_000 }) {
    Object.assign(this, { registry, listSessions, metadata, primaryProfileId, hasClients, hasPending, blocker, withLock, handover, paneLimited, enabled, now, interval });
    this.timer = null; this.running = null; this.attempted = new Map(); this.refreshedAt = 0; this.skipped = new Map();
  }
  // Raison du dernier refus par agent bloqué: sans elle, une bascule manquée restait invisible.
  skip(id, reason) {
    const last = this.skipped.get(id);
    this.skipped.set(id, { reason, at: this.now() });
    if (!last || last.reason !== reason || this.now() - last.at > 10 * 60_000) console.warn(`[bascule Claude] ${id} reste sur son compte : ${reason}`);
  }
  // Agent déjà arrêté par la limite: un relevé de plus de 15 min ne doit pas le laisser bloqué des heures.
  async freshen() {
    if (this.now() - this.refreshedAt < 2 * 60_000 || typeof this.registry.refresh !== "function") return false;
    this.refreshedAt = this.now();
    await this.registry.refresh().catch(() => {});
    return true;
  }
  start() { if (!this.timer) { this.timer = setInterval(() => { void this.tick().catch(() => {}); }, this.interval); this.timer.unref?.(); } }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  // Un tour bloqué (verrou de saisie jamais rendu) ne doit pas figer toutes les bascules suivantes.
  tick() {
    if (this.running && this.now() - this.runningSince < 5 * 60_000) return this.running;
    this.runningSince = this.now();
    const run = this.run().finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }
  async run() {
    if (!this.enabled()) return 0;
    const now = this.now();
    if (!recent(this.registry.checkedAt, now) && !await this.freshen()) return 0;
    let accounts = this.registry.snapshot(); let switched = 0;
    for (const session of await this.listSessions()) {
      const id = session.id, metadata = this.metadata(id);
      if (!session.managed || session.assistant !== "claude" || !metadata || metadata.profileId !== this.primaryProfileId) continue;
      if (metadata.autoClaudeSwitch === false) continue;
      // Écran de limite affiché: preuve directe d'épuisement, l'agent ne travaille plus et rien ne se perd.
      const limited = await this.paneLimited(id).catch(() => false);
      if (!limited && (metadata.agentState !== "available" || !recent(metadata.lastClaudeTurnCompletedAt, now))) continue;
      if (now - (this.attempted.get(id) || 0) < (limited ? 5 * 60_000 : MAX_AGE)) continue;
      if (this.hasPending(id)) { if (limited) this.skip(id, "saisie en attente"); continue; }
      const currentId = metadata.claudeAccountId || "primary";
      const candidates = () => {
        const current = accounts.find((account) => account.id === currentId);
        const alternatives = current?.identity ? accounts.filter((account) => account.id !== "primary" && account.enabled !== false && account.identity && account.identity !== current.identity && trustedQuota(account.quota)) : [];
        return { current, target: selectClaudeAccount(alternatives, { currentId, now: this.now() }) };
      };
      let { current, target } = candidates();
      if (limited && (!target || !current?.identity) && await this.freshen()) { accounts = this.registry.snapshot(); ({ current, target } = candidates()); }
      if (!current?.connected || !current.identity) { if (limited) this.skip(id, "compte actuel non identifié"); continue; }
      if (!limited && !claudeQuotaExhausted(current.quota, now)) continue;
      if (!target) { if (limited) this.skip(id, "aucun autre compte avec du quota relevé récemment"); continue; }
      let pendingBehind = () => false;
      const verify = async (locked = false) => {
        if (this.hasPending(id, { locked }) || (locked && pendingBehind())) return "Agent consulté ou saisie en cours.";
        if (!recent(this.registry.checkedAt, this.now())) return "Identité des comptes non actualisée.";
        const latest = this.metadata(id);
        if (!latest || (latest.claudeAccountId || "primary") !== currentId) return "État de l'agent modifié.";
        if (limited) { if (!await this.paneLimited(id).catch(() => false)) return "Limite plus affichée."; }
        else if (latest.agentState !== "available" || latest.lastClaudeTurnCompletedAt !== metadata.lastClaudeTurnCompletedAt) return "État de l'agent modifié.";
        else if (!claudeQuotaExhausted(this.registry.store.get(this.registry.key(currentId)), this.now())) return "Quota source non confirmé.";
        const latestTarget = this.registry.snapshot().find((account) => account.id === target.id);
        if (!trustedQuota(latestTarget?.quota) || !selectClaudeAccount([latestTarget], { currentId, now: this.now() })) return "Quota cible non confirmé.";
        try {
          const [sourceIdentity, targetIdentity] = await Promise.all([this.registry.accounts.inspect(currentId === "primary" ? null : currentId), this.registry.accounts.inspect(target.id === "primary" ? null : target.id)]);
          if (!sourceIdentity.connected || !targetIdentity.connected || !sourceIdentity.identity || !targetIdentity.identity || sourceIdentity.identity !== current.identity || targetIdentity.identity !== target.identity || sourceIdentity.identity === targetIdentity.identity) return "Identité des comptes modifiée.";
        } catch { return "Identité des comptes non vérifiable."; }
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
      } catch (error) { if (limited) this.skip(id, String(error?.message || "bascule refusée").slice(0, 160)); }
    }
    return switched;
  }
}
