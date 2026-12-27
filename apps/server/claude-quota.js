// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseClaudeLimitResets, parseClaudeRateLimits } from "./usage.js";
import { claudePlan } from "./subscription-plan.js";
import { readToken } from "./claude-long-token.js";

const PRIMARY_CREDENTIALS = path.join(os.homedir(), ".claude", ".credentials.json");

async function oauthProfile(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8"))?.oauthAccount || null; } catch { return null; }
}

const HOUR = 60 * 60_000;
// skip_spend trims the reply; cedar_ember adds limit-reset grants, which the endpoint only lists for the Claude Code client.
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const FALLBACK_CLI_VERSION = "2.1.0";
const REQUEST_TIMEOUT_MS = 8000;
// A long-lived token's quota costs a (one-token) request. While an agent runs on the account: every 10 min, with room for timer drift.
// On an idle account: only when an account has to be chosen, at most once an hour.
const PROBE_EVERY_MS = 9 * 60_000;
const IDLE_PROBE_EVERY_MS = HOUR;
// Renew ahead of CredentialMirror's 10 min warning window so shared accounts refresh silently.
const RENEW_AHEAD = 20 * 60_000;

// Seconds or an HTTP date, as sent in Retry-After; null when absent or unreadable.
export function retryAfterMs(value, now = Date.now()) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

const oauthHeaders = (token, cliVersion) => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  "anthropic-beta": "oauth-2025-04-20",
  "user-agent": `claude-cli/${cliVersion || FALLBACK_CLI_VERSION} (external, cli)`,
});

/**
 * Smallest possible request with a setup token, which only has the user:inference scope (the usage endpoint wants user:profile):
 * the answer's headers give the 5 h and 7 d windows and the organization the token belongs to.
 */
export async function probeClaudeToken(token, { fetchImpl = fetch, cliVersion = null } = {}) {
  const response = await fetchImpl(MESSAGES_URL, {
    method: "POST",
    headers: { ...oauthHeaders(token, cliVersion), "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1, messages: [{ role: "user", content: "ok" }] }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  await response.body?.cancel();
  const window = (name) => {
    const field = (key) => response.headers.get(`anthropic-ratelimit-unified-${name}-${key}`);
    return field("utilization") === null ? null : { utilization: Number(field("utilization")) * 100, resets_at: field("reset") };
  };
  return {
    status: response.status,
    organizationId: response.headers.get("anthropic-organization-id"),
    quota: parseClaudeRateLimits({ five_hour: window("5h"), seven_day: window("7d") }, { utilizationPercent: true }),
  };
}

export class ClaudeQuotaService {
  // profileFile: .claude.json beside the profile (home for ~/.claude), read for the plan badge only.
  // setupDir: account folder that may hold a long-lived token, which then wins over credentialsFile.
  // running: whether an agent, of any kind, runs on the account.
  // renew: has Claude Code itself renew an expired access token; canRenew says the account is idle.
  constructor({ setupDir = null, store, credentialsFile = PRIMARY_CREDENTIALS, profileFile = null, fetchImpl = fetch, interval = 5 * 60 * 1000, storeKey = "claude", renew = null, canRenew = async () => true, running = async () => true, now = () => Date.now(), log = console, cliVersion = () => null, onLimitResetsGained = null }) {
    this.setupDir = setupDir;
    this.store = store;
    const credentialsPath = credentialsFile instanceof URL ? fileURLToPath(credentialsFile) : String(credentialsFile);
    this.profileFile = profileFile || (path.resolve(credentialsPath) === PRIMARY_CREDENTIALS ? path.join(os.homedir(), ".claude.json") : path.join(path.dirname(credentialsPath), ".claude.json"));
    this.storeKey = storeKey;
    this.credentialsFile = credentialsFile;
    this.fetch = fetchImpl;
    this.interval = interval;
    this.timer = null;
    Object.assign(this, { renew, canRenew, running, now, log, cliVersion, onLimitResetsGained });
    this.renewedAt = 0;
    this.renewFailed = false;
    this.tokenExpired = false;
    this.throttledUntil = 0;
    this.throttles = 0;
    this.probedAt = 0;
    this.refusedToken = null;
    this.probeStatus = null;
  }

  start() {
    if (this.timer) return;
    this.refresh().catch(() => {});
    this.timer = setInterval(() => this.refresh().catch(() => {}), this.interval);
    this.timer.unref();
  }

  async credentials() {
    const setup = this.setupDir && await readToken(this.setupDir);
    if (setup) return { claudeAiOauth: setup, longLived: true };
    return JSON.parse(await fs.readFile(this.credentialsFile, "utf8"));
  }

  // At most one attempt an hour, never while an agent runs on the account. final: only a reconnection helps now.
  async renewIfExpired(oauth) {
    const now = this.now();
    const expiresAt = Number(oauth?.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt > now + RENEW_AHEAD) {
      this.renewFailed = false;
      return { oauth, expired: false };
    }
    const refreshable = oauth?.refreshToken && !(Number(oauth.refreshTokenExpiresAt) <= now);
    if (!refreshable) return { oauth, expired: expiresAt <= now, final: true };
    if (!this.renew || now - this.renewedAt < HOUR || !(await this.canRenew())) return { oauth, expired: expiresAt <= now, final: this.renewFailed };
    this.renewedAt = now;
    try {
      await this.renew();
    } catch (error) {
      this.log.warn?.(`[Claude quota] token renewal (${this.storeKey}) : ${String(error?.message || error).split("\n")[0].slice(0, 200)}`);
    }
    const renewed = (await this.credentials().catch(() => null))?.claudeAiOauth;
    this.renewFailed = !(Number(renewed?.expiresAt) > this.now());
    return this.renewFailed ? { oauth: renewed || oauth, expired: true, final: true } : { oauth: renewed, expired: false, renewed: true };
  }

  // choosing: an account is being chosen now, so an idle one may be measured too.
  async refresh({ choosing = false } = {}) {
    let credentials;
    try {
      credentials = await this.credentials();
    } catch {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    const renewal = await this.renewIfExpired(credentials.claudeAiOauth);
    const oauth = renewal.oauth;
    // Shown as "Token expired" only when no renewal can bring the token back on its own.
    this.tokenExpired = Boolean(renewal.expired && renewal.final);
    if (this.tokenExpired) return this.store.get(this.storeKey);
    const token = oauth?.accessToken;
    if (!token && !oauth?.refreshToken) {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    if (!token) return this.store.get(this.storeKey);
    if (renewal.renewed) this.throttledUntil = 0;
    // A long-lived token has another way to its quota: throttling of the usage endpoint must not hide it.
    const unread = () => (credentials.longLived ? this.refreshFromProbe(token, choosing) : this.store.get(this.storeKey));
    if (this.now() < this.throttledUntil) return unread();

    const response = await this.fetch(USAGE_URL, { headers: oauthHeaders(token, this.cliVersion()), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (credentials.longLived && [401, 403].includes(response.status)) return unread();
    if (response.ok) {
      this.throttles = 0;
      const body = await response.json();
      const parsed = parseClaudeRateLimits(body, { utilizationPercent: true });
      const limitResets = parseClaudeLimitResets(body, this.now());
      const plan = claudePlan({ credentials: oauth, profile: await oauthProfile(this.profileFile) });
      const quota = parsed ? { ...parsed, source: "usage-live", ...(plan ? { plan } : {}), ...(limitResets ? { limitResets, limitResetsUpdatedAt: parsed.updatedAt } : {}) } : null;
      if (!quota) return quota;
      const previousLeft = this.store.get(this.storeKey)?.limitResets?.left;
      await this.store.set(this.storeKey, quota);
      if (Number.isFinite(previousLeft) && limitResets && limitResets.left > previousLeft) {
        try { await this.onLimitResetsGained?.(limitResets.left); } catch { /* A failed notice must not lose the reading. */ }
      }
      return quota;
    }
    if (response.status === 429) {
      // The usage endpoint is throttled, not the subscription itself. Keep the
      // last genuine reading and its original timestamp; never invent 0%.
      this.throttles += 1;
      const wait = retryAfterMs(response.headers?.get?.("retry-after"), this.now()) ?? this.interval * 2 ** (this.throttles - 1);
      this.throttledUntil = this.now() + Math.min(wait, 6 * HOUR);
      return unread();
    }
    if (response.status === 401 || response.status === 403) {
      const previous = this.store.get(this.storeKey);
      if (oauth?.refreshToken || previous?.fiveHour || previous?.sevenDay) {
        return previous;
      }
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    throw new Error(`Claude quota check: HTTP ${response.status}`);
  }

  async refreshFromProbe(token, choosing) {
    const previous = this.store.get(this.storeKey);
    // Revoked on claude.ai: only a reconnection helps.
    this.tokenExpired = this.refusedToken === token;
    const running = await this.running();
    if (!running && !choosing) return previous;
    const readAt = previous?.fiveHour || previous?.sevenDay ? Date.parse(previous.updatedAt) || 0 : 0;
    // The stored reading of an earlier probe still counts after a restart; one from an agent's status line cost nothing.
    const probedAt = Math.max(this.probedAt, previous?.source === "usage-live" ? readAt : 0);
    if (this.now() - readAt < PROBE_EVERY_MS || this.now() - probedAt < (running ? PROBE_EVERY_MS : IDLE_PROBE_EVERY_MS)) return previous;
    this.probedAt = this.now();
    const { status, quota } = await probeClaudeToken(token, { fetchImpl: this.fetch, cliVersion: this.cliVersion() });
    this.refusedToken = status === 401 ? token : null;
    this.tokenExpired = status === 401;
    // Said once per answer: the card alone cannot tell why there is no figure.
    if (!quota && this.probeStatus !== status) this.log.warn?.(`[Claude quota] no quota in the answer (${this.storeKey}): HTTP ${status}`);
    this.probeStatus = quota ? null : status;
    if (!quota) return previous;
    const reading = { ...quota, source: "usage-live" };
    await this.store.set(this.storeKey, reading);
    return reading;
  }
}
