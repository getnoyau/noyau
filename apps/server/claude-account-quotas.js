// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { ClaudeQuotaService } from "./claude-quota.js";
import { HOURLY, logSwallowed } from "./observability.js";
import { refreshExpiredWindow } from "./usage.js";
import { planBadge } from "./subscription-plan.js";

const IDENTITY_MAX_AGE = 5 * 60_000;
// Claude Code did not answer: asked again sooner.
const UNCHECKED_MAX_AGE = 60_000;
const CHOOSE_EVERY_MS = 2 * 60_000;

export function claudeStatusQuotaKey(managed, bound) {
  const metadata = managed || bound;
  if (!metadata) return null;
  const id = metadata.claudeAccountId;
  if (id == null || id === "") return "claude";
  return /^claude-[a-f0-9]{24}$/.test(String(id)) ? `claude-account:${id}` : null;
}

// Reads each Claude Code profile independently. Identity fingerprints stay only
// in memory and are never returned to clients or written to disk.
export class ClaudeAccountQuotas {
  // accountInUse(id): an agent runs on that account, so its token is left to that agent.
  // accountRunning(id): any agent runs on that account, sandboxed ones included.
  // onLimitResetsGained(name, left): the account named was granted more limit resets than last read.
  constructor({ accounts, store, primaryQuota, quotaFactory, interval = 5 * 60_000, now = () => Date.now(), accountInUse = async () => true, accountRunning = async () => false, cliVersion, command, readQuota, onLimitResetsGained = () => {} }) {
    Object.assign(this, { accounts, store, primaryQuota, interval, now });
    this.quotaFactory = quotaFactory || ((id) => new ClaudeQuotaService({
      setupDir: accounts.configFor(id), store, storeKey: `claude-account:${id}`, credentialsFile: path.join(accounts.configFor(id), ".credentials.json"),
      renew: accounts.renewToken ? () => accounts.renewToken(id) : null, canRenew: async () => !(await accountInUse(id)), running: () => accountRunning(id),
      signIn: () => this.signIn(id), now, readQuota,
      cliVersion, command, onLimitResetsGained: (left) => onLimitResetsGained(this.entries().find((entry) => entry.id === id)?.name || id, left),
    }));
    this.statuses = new Map(); this.services = new Map(); this.inspected = new Map(); this.checkedAt = null; this.pending = null; this.choosing = null; this.choseAt = 0; this.identityPending = null; this.timer = null; this.identityTimer = null;
  }
  // What Claude Code last said of the account (refreshIdentities, every 15 s), asked now when it never did.
  async signIn(id) { return this.statuses.get(id) || this.inspectAccount(id === "primary" ? null : id); }
  key(id) { return id === "primary" ? "claude" : `claude-account:${id}`; }
  entries() { return [{ id: "primary", name: "Primary account" }, ...this.accounts.list()]; }
  // For a caller about to choose an account: also measures idle accounts. The readings of the last two minutes are reused.
  refreshToChoose() {
    if (this.choosing) return this.choosing;
    if (this.choseAt && this.now() - this.choseAt < CHOOSE_EVERY_MS) return Promise.resolve();
    this.choosing = (async () => {
      while (this.pending) await this.pending.catch(() => {});
      await this.refresh({ choosing: true });
    })().finally(() => { this.choseAt = this.now(); this.choosing = null; });
    return this.choosing;
  }
  // looked: a screen shows the quota. forced: the refresh button, which does not settle for a reading under way.
  async refresh({ includePrimary = false, choosing = false, looked = false, forced = false } = {}) {
    while (forced && this.pending) await this.pending.catch(() => {});
    if (this.pending) return this.pending;
    this.pending = (async () => {
      await this.refreshIdentities();
      if (includePrimary) await this.primaryQuota.refresh().catch(() => {});
      await this.read(() => true, { choosing, looked, forced });
      return this.view();
    })().finally(() => { this.pending = null; });
    return this.pending;
  }
  // Someone looks at the quotas: each account whose reading is due is read again (ClaudeQuotaService.isDue).
  look(wanted = () => true) {
    const isAlone = !this.accounts.list().length && wanted("primary");
    return Promise.all([this.read(wanted, { looked: true }), isAlone && this.primaryQuota.refresh({ looked: true }).catch(() => {})]);
  }
  async read(wanted, { choosing = false, looked = false, forced = false }) {
    await Promise.all(this.entries().slice(1).filter((account) => !account.router && wanted(account.id)).map(async (account) => {
      try {
        await this.service(account.id).refresh({ choosing: choosing && account.enabled !== false, looked, forced });
      } catch (error) { logSwallowed(`claude-quota.${account.id}`, error, { repeatMs: HOURLY }); /* A missing or expired profile must not break the others. */ }
    }));
  }
  service(id) {
    if (!this.services.has(id)) this.services.set(id, this.quotaFactory(id));
    return this.services.get(id);
  }
  // Asked every 15 s: re-inspects an account only when its credentials changed, or every IDENTITY_MAX_AGE in any case.
  async inspectAccount(id) {
    const key = id || "primary";
    const stamp = this.accounts.credentialStamp ? await this.accounts.credentialStamp(id).catch(() => null) : null;
    const cached = this.inspected.get(key);
    if (stamp && cached?.stamp === stamp && this.now() - cached.at < (cached.status.unchecked ? UNCHECKED_MAX_AGE : IDENTITY_MAX_AGE)) return cached.status;
    const status = await this.accounts.inspect(id).catch(() => ({ connected: false, unchecked: true, identity: null }));
    if (stamp) this.inspected.set(key, { stamp, at: this.now(), status }); else this.inspected.delete(key);
    return status;
  }
  async refreshIdentities() {
    if (this.identityPending) return this.identityPending;
    this.identityPending = (async () => {
      const statuses = new Map(), changed = [];
      for (const account of this.entries()) {
        const answer = await this.inspectAccount(account.id === "primary" ? null : account.id);
        const previous = this.statuses.get(account.id);
        // No answer says nothing: the account stays as it was last seen.
        const status = answer.unchecked && previous ? previous : answer;
        // Never attribute a previous identity's quota to the newly signed-in account.
        if (previous?.identity && status.identity && previous.identity !== status.identity) {
          await this.store.set(this.key(account.id), null);
          changed.push(account.id);
        }
        statuses.set(account.id, status);
      }
      this.statuses = statuses; this.checkedAt = new Date(this.now()).toISOString();
      for (const id of changed) {
        try {
          if (id === "primary") await this.primaryQuota.refresh();
          else await this.service(id).refresh({ looked: true });
        } catch { /* Leave the old quota cleared until a new reading succeeds. */ }
      }
      return this.view();
    })().finally(() => { this.identityPending = null; });
    return this.identityPending;
  }
  snapshot() {
    return this.entries().map((entry) => ({ ...entry, ...(this.statuses.get(entry.id) || { connected: false, identity: null }), quota: this.store.get(this.key(entry.id)) || null }));
  }
  // If two profiles share the same Claude login (e.g. hidden primary + named Claude 1), share the freshest reading so a 429 on one does not stale the other.
  freshestQuota({ identity, quota }, accounts) {
    if (!identity) return quota;
    return accounts.reduce((freshest, account) => {
      if (account.identity !== identity || !account.quota?.updatedAt) return freshest;
      return !freshest?.updatedAt || Date.parse(account.quota.updatedAt) > Date.parse(freshest.updatedAt) ? account.quota : freshest;
    }, quota);
  }
  // What the quota cards show for this account, for whoever has to decide on it. id: null for the primary profile.
  reading(id) {
    const accounts = this.snapshot();
    const account = accounts.find((entry) => entry.id === (id || "primary"));
    return account ? this.freshestQuota(account, accounts) : null;
  }
  view() {
    const accounts = this.snapshot();
    // Only the accounts from settings are shown; the hidden profile is only used when there is no account.
    const visible = accounts.length > 1 ? accounts.filter((account) => account.id !== "primary") : accounts;
    // When two entries share the same Claude login, keep the one whose label matches the signed-in email as canonical
    // so the mis-signed account gets flagged for reconnection instead of the real owner.
    const canonicalByIdentity = new Map();
    for (const account of visible) {
      if (!account.identity) continue;
      const existing = canonicalByIdentity.get(account.identity);
      if (!existing || (!existing.nameMatchesEmail && account.nameMatchesEmail)) canonicalByIdentity.set(account.identity, account);
    }
    return visible.map(({ id, name, enabled, connected, identity, plan, quota, router, sessionLost, loginExpiresAt }) => {
      const effectiveQuota = this.freshestQuota({ identity, quota }, accounts);
      const canonical = identity ? canonicalByIdentity.get(identity) : null;
      const duplicateOf = canonical && canonical.id !== id ? canonical.id : null;
      const window = (value) => value && typeof value === "object" ? { remainingPercent: Number.isFinite(value.remainingPercent) && value.remainingPercent >= 0 && value.remainingPercent <= 100 ? value.remainingPercent : null, resetsAt: typeof value.resetsAt === "string" ? value.resetsAt : null, ...(value.renewed ? { renewed: true } : {}) } : null;
      const safeQuota = effectiveQuota ? { fiveHour: window(refreshExpiredWindow(effectiveQuota.fiveHour, this.now())), sevenDay: window(refreshExpiredWindow(effectiveQuota.sevenDay, this.now())), updatedAt: typeof effectiveQuota.updatedAt === "string" ? effectiveQuota.updatedAt : null, status: effectiveQuota.status === "loggedOut" ? "loggedOut" : null, source: ["usage-live", "statusline-live", "usage-poll-throttled"].includes(effectiveQuota.source) ? effectiveQuota.source : null, ...(effectiveQuota.limitResets ? { limitResets: effectiveQuota.limitResets, limitResetsUpdatedAt: effectiveQuota.limitResetsUpdatedAt } : {}) } : null;
      if (router) return { id, name, connected, plan: planBadge(router.preset || "api", router.label), router, identityKnown: false, duplicateOf: null, quota: null, checkedAt: this.statuses.has(id) ? this.checkedAt : null };
      const service = id === "primary" ? this.primaryQuota : this.services.get(id);
      return { id, name, ...(loginExpiresAt ? { loginExpiresAt } : {}), ...(enabled === false ? { enabled: false } : {}), connected, plan: plan || null, identityKnown: Boolean(identity), duplicateOf, quota: safeQuota, checkedAt: this.statuses.has(id) ? this.checkedAt : null, ...(service?.isReading ? { reading: true } : {}), ...(service?.readFailed ? { readFailed: true } : {}), ...(service?.tokenExpired || (!connected && sessionLost) ? { tokenExpired: true } : {}) };
    });
  }
  start() {
    if (this.timer) return;
    void this.refresh({ looked: true }).catch(() => {});
    this.timer = setInterval(() => { void this.refresh().catch(() => {}); }, this.interval);
    this.timer.unref?.();
    this.identityTimer = setInterval(() => { void this.refreshIdentities().catch(() => {}); }, 15_000);
    this.identityTimer.unref?.();
  }
  stop() { if (this.timer) clearInterval(this.timer); if (this.identityTimer) clearInterval(this.identityTimer); this.timer = null; this.identityTimer = null; }
}
