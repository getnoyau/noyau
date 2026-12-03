// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseClaudeRateLimits } from "./usage.js";
import { claudePlan } from "./subscription-plan.js";

const PRIMARY_CREDENTIALS = path.join(os.homedir(), ".claude", ".credentials.json");

async function oauthProfile(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8"))?.oauthAccount || null; } catch { return null; }
}

const HOUR = 60 * 60_000;
const RENEW_AHEAD = 10 * 60_000;

// Seconds or an HTTP date, as sent in Retry-After; null when absent or unreadable.
export function retryAfterMs(value, now = Date.now()) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export class ClaudeQuotaService {
  // profileFile: .claude.json beside the profile (home for ~/.claude), read for the plan badge only.
  // renew: has Claude Code itself renew an expired access token; canRenew says the account is idle.
  constructor({ store, credentialsFile = PRIMARY_CREDENTIALS, profileFile = null, fetchImpl = fetch, interval = 5 * 60 * 1000, storeKey = "claude", renew = null, canRenew = async () => true, now = () => Date.now(), log = console }) {
    this.store = store;
    const credentialsPath = credentialsFile instanceof URL ? fileURLToPath(credentialsFile) : String(credentialsFile);
    this.profileFile = profileFile || (path.resolve(credentialsPath) === PRIMARY_CREDENTIALS ? path.join(os.homedir(), ".claude.json") : path.join(path.dirname(credentialsPath), ".claude.json"));
    this.storeKey = storeKey;
    this.credentialsFile = credentialsFile;
    this.fetch = fetchImpl;
    this.interval = interval;
    this.timer = null;
    Object.assign(this, { renew, canRenew, now, log });
    this.renewedAt = 0;
    this.renewFailed = false;
    this.tokenExpired = false;
    this.throttledUntil = 0;
    this.throttles = 0;
  }

  start() {
    if (this.timer) return;
    this.refresh().catch(() => {});
    this.timer = setInterval(() => this.refresh().catch(() => {}), this.interval);
    this.timer.unref();
  }

  async credentials() {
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
      this.log.warn?.(`[quota Claude] renouvellement du jeton (${this.storeKey}) : ${String(error?.message || error).split("\n")[0].slice(0, 200)}`);
    }
    const renewed = (await this.credentials().catch(() => null))?.claudeAiOauth;
    this.renewFailed = !(Number(renewed?.expiresAt) > this.now());
    return this.renewFailed ? { oauth: renewed || oauth, expired: true, final: true } : { oauth: renewed, expired: false, renewed: true };
  }

  async refresh() {
    let credentials;
    try {
      credentials = await this.credentials();
    } catch {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    const renewal = await this.renewIfExpired(credentials.claudeAiOauth);
    const oauth = renewal.oauth;
    // Shown as « Jeton expiré » only when no renewal can bring the token back on its own.
    this.tokenExpired = Boolean(renewal.expired && renewal.final);
    if (this.tokenExpired) return this.store.get(this.storeKey);
    const token = oauth?.accessToken;
    if (!token && !oauth?.refreshToken) {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    if (!token) return this.store.get(this.storeKey);
    if (renewal.renewed) this.throttledUntil = 0;
    if (this.now() < this.throttledUntil) return this.store.get(this.storeKey);

    const response = await this.fetch("https://api.anthropic.com/api/oauth/usage", {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      this.throttles = 0;
      const parsed = parseClaudeRateLimits(await response.json(), { utilizationPercent: true });
      const plan = claudePlan({ credentials: oauth, profile: await oauthProfile(this.profileFile) });
      const quota = parsed ? { ...parsed, source: "usage-live", ...(plan ? { plan } : {}) } : null;
      if (quota) await this.store.set(this.storeKey, quota);
      return quota;
    }
    if (response.status === 429) {
      // The usage endpoint is throttled, not the subscription itself. Keep the
      // last genuine reading and its original timestamp; never invent 0%.
      this.throttles += 1;
      const wait = retryAfterMs(response.headers?.get?.("retry-after"), this.now()) ?? this.interval * 2 ** (this.throttles - 1);
      this.throttledUntil = this.now() + Math.min(wait, 6 * HOUR);
      return this.store.get(this.storeKey);
    }
    if (response.status === 401 || response.status === 403) {
      const previous = this.store.get(this.storeKey);
      if (oauth?.refreshToken || previous?.fiveHour || previous?.sevenDay) {
        return previous;
      }
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    throw new Error(`Relevé quota Claude: HTTP ${response.status}`);
  }
}
