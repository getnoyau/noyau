// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseClaudeLimitResets, parseClaudeRateLimits } from "./usage.js";
import { claudePlan } from "./subscription-plan.js";
import { readToken } from "./claude-long-token.js";
import { readClaudeQuota } from "./claude-quota-cli.js";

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
// A long-lived token's quota, and that of a sign-in without a file, is read by running Claude Code once (claude-quota-cli.js). Under a running agent: every
// 10 min, with room for timer drift. Looked at on a screen: past 10 min. To choose an idle account: at most hourly.
const BUSY_MAX_AGE = 9 * 60_000;
const LOOKED_MAX_AGE = 10 * 60_000;
const IDLE_MAX_AGE = HOUR;
// After a failure: 1 min, then twice as long each time, up to an hour.
const RETRY_FIRST_MS = 60_000;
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
 * Smallest possible request with a setup token, at sign-in: whether Anthropic refuses it, and whose subscription it is.
 * The quota is not read this way (claude-quota-cli.js).
 */
export async function probeClaudeToken(token, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(MESSAGES_URL, {
    method: "POST",
    headers: { ...oauthHeaders(token), "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1, messages: [{ role: "user", content: "ok" }] }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return { status: response.status, organizationId: response.headers.get("anthropic-organization-id") };
}

export class ClaudeQuotaService {
  // profileFile: .claude.json beside the profile (home for ~/.claude), read for the plan badge only.
  // setupDir: account folder that may hold a long-lived token, which then wins over credentialsFile.
  // running: whether an agent, of any kind, runs on the account.
  // renew: has Claude Code itself renew an expired access token; canRenew says the account is idle.
  // readQuota: how Claude Code is run for the figures; command: the Claude Code to run for it.
  // signIn: what Claude Code last said of the account, { connected, unchecked, loginExpiresAt } (ClaudeAccounts.inspect).
  constructor({ setupDir = null, store, credentialsFile = PRIMARY_CREDENTIALS, profileFile = null, fetchImpl = fetch, interval = 5 * 60 * 1000, storeKey = "claude", renew = null, canRenew = async () => true, running = async () => true, now = () => Date.now(), log = console, cliVersion = () => null, onLimitResetsGained = null, command = () => ["claude"], readQuota = readClaudeQuota, signIn = async () => null }) {
    this.setupDir = setupDir;
    this.signIn = signIn;
    this.store = store;
    const credentialsPath = credentialsFile instanceof URL ? fileURLToPath(credentialsFile) : String(credentialsFile);
    this.folder = setupDir || path.dirname(credentialsPath);
    this.isDefaultFolder = path.resolve(credentialsPath) === PRIMARY_CREDENTIALS;
    this.profileFile = profileFile || (this.isDefaultFolder ? path.join(os.homedir(), ".claude.json") : path.join(path.dirname(credentialsPath), ".claude.json"));
    this.storeKey = storeKey;
    this.credentialsFile = credentialsFile;
    this.fetch = fetchImpl;
    this.interval = interval;
    this.timer = null;
    Object.assign(this, { renew, canRenew, running, now, log, cliVersion, onLimitResetsGained, command, readQuota });
    this.renewedAt = 0;
    this.renewFailed = false;
    this.loginExpired = false;
    this.throttledUntil = 0;
    this.throttles = 0;
    this.reading = null;
    this.readFor = null;
    this.asking = null;
    this.refusedAt = 0;
    this.failures = 0;
    this.failedAt = 0;
    this.retryAt = 0;
    this.failure = null;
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

  // choosing: an account is being chosen now, so an idle one may be measured too. looked: a screen shows the quota.
  // forced: the refresh button.
  async refresh({ choosing = false, looked = false, forced = false } = {}) {
    const credentials = await this.credentials().catch(() => null);
    if (!credentials?.claudeAiOauth?.accessToken && !credentials?.claudeAiOauth?.refreshToken) return this.refreshWithoutFile({ choosing, looked, forced });
    // Only a long-lived token is read for whoever looks: the usage endpoint of an ordinary sign-in keeps its own pace.
    if (looked && !credentials.longLived) return this.store.get(this.storeKey);
    const renewal = await this.renewIfExpired(credentials.claudeAiOauth);
    const oauth = renewal.oauth;
    // Shown as "Token expired" only when no renewal can bring the token back on its own.
    this.loginExpired = Boolean(renewal.expired && renewal.final);
    if (this.loginExpired) return this.store.get(this.storeKey);
    const token = oauth?.accessToken;
    if (!token) return this.store.get(this.storeKey);
    // The usage endpoint refuses a long-lived token's scope: its figures come from Claude Code.
    if (credentials.longLived) return this.readByClaude(token, token, { choosing, looked, forced });
    if (renewal.renewed) this.throttledUntil = 0;
    if (this.now() < this.throttledUntil) return this.store.get(this.storeKey);
    // One request at a time, shared by every caller.
    this.asking ||= this.askUsage(token, oauth).finally(() => { this.asking = null; });
    return this.asking;
  }

  // On a Mac, Claude Code may keep the sign-in in the Keychain. No usable file is therefore not "signed out": only Claude
  // Code says that, and without its answer the last reading stays. The Keychain is never read here: it would open a window.
  async refreshWithoutFile(options) {
    const signIn = await Promise.resolve(this.signIn()).catch(() => null);
    const previous = this.store.get(this.storeKey);
    if (!signIn || signIn.unchecked) return previous;
    if (signIn.connected) return this.readByClaude(null, `signed in until ${signIn.loginExpiresAt || "unknown"}`, options);
    this.readFor = null;
    if (previous?.status !== "loggedOut") await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date(this.now()).toISOString() });
  }

  async askUsage(token, oauth) {
    const response = await this.fetch(USAGE_URL, { headers: oauthHeaders(token, this.cliVersion()), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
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
    throw new Error(`Claude quota check: HTTP ${response.status}`);
  }

  // Only a reconnection helps: an ordinary sign-in past renewal, or one refused by the last read. An
  // agent's status line that reported figures since then shows the token works.
  get tokenExpired() {
    return this.loginExpired || (Boolean(this.refusedAt) && !this.reportedSinceRefusal());
  }

  reportedSinceRefusal() {
    const quota = this.store.get(this.storeKey);
    return quota?.source === "statusline-live" && Date.parse(quota.updatedAt) > this.refusedAt;
  }

  // The last read failed and nothing has been read since (an agent's status line also counts).
  get readFailed() {
    return Boolean(this.failedAt) && !(Date.parse(this.store.get(this.storeKey)?.updatedAt) > this.failedAt);
  }

  get isReading() { return Boolean(this.reading); }

  async isDue({ choosing, looked }) {
    const quota = this.store.get(this.storeKey);
    const readAt = quota?.fiveHour || quota?.sevenDay ? Date.parse(quota.updatedAt) || 0 : 0;
    const running = !looked && await this.running();
    if (!looked && !choosing && !running) return false;
    // A refusal may be passing: it is tried again however recent the figures (retryAt spaces the tries).
    if (this.refusedAt) return true;
    // A window renewed since the reading: its figure says nothing any more.
    const renewed = [quota?.fiveHour, quota?.sevenDay].some((window) => {
      const resetsAt = Date.parse(window?.resetsAt);
      return readAt < resetsAt && resetsAt <= this.now();
    });
    const maxAge = looked ? LOOKED_MAX_AGE : running ? BUSY_MAX_AGE : IDLE_MAX_AGE;
    return renewed || this.now() - readAt >= maxAge;
  }

  // token: null for a sign-in that only Claude Code can read. signInKey: changes with each new sign-in.
  async readByClaude(token, signInKey, { choosing, looked, forced }) {
    // A new sign-in starts over.
    if (signInKey !== this.readFor) Object.assign(this, { readFor: signInKey, refusedAt: 0, failures: 0, failedAt: 0, retryAt: 0 });
    if (this.refusedAt && this.reportedSinceRefusal()) Object.assign(this, { refusedAt: 0, failures: 0, retryAt: 0 });
    const previous = this.store.get(this.storeKey);
    if (!forced && (this.now() < this.retryAt || !(await this.isDue({ choosing, looked })))) return previous;
    // One run at a time, shared by every caller.
    this.reading ||= this.readNow(token).finally(() => { this.reading = null; });
    return this.reading;
  }

  async readNow(token) {
    const result = await this.readQuota(this.folder, token, { command: this.command(), isDefaultFolder: this.isDefaultFolder }).catch(() => ({ status: "failed", reason: "unreadable" }));
    if (result.status === "ok") {
      Object.assign(this, { refusedAt: 0, failures: 0, failedAt: 0, retryAt: 0, failure: null });
      const reading = { ...result.quota, source: "usage-live", updatedAt: new Date(this.now()).toISOString() };
      await this.store.set(this.storeKey, reading);
      return reading;
    }
    if (result.status === "refused") {
      this.refusedAt = this.now();
    } else {
      this.failedAt = this.now();
      // Said once per cause: the card only says the reading failed.
      if (this.failure !== result.reason) this.log.warn?.(`[Claude quota] not read (${this.storeKey}): ${result.reason}`);
      this.failure = result.reason;
    }
    this.retryAt = this.now() + Math.min(RETRY_FIRST_MS * 2 ** this.failures, HOUR);
    this.failures += 1;
    return this.store.get(this.storeKey);
  }
}
