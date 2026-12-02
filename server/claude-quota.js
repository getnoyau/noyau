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

export class ClaudeQuotaService {
  // profileFile: .claude.json beside the profile (home for ~/.claude), read for the plan badge only.
  constructor({ store, credentialsFile = PRIMARY_CREDENTIALS, profileFile = null, fetchImpl = fetch, interval = 5 * 60 * 1000, storeKey = "claude" }) {
    this.store = store;
    const credentialsPath = credentialsFile instanceof URL ? fileURLToPath(credentialsFile) : String(credentialsFile);
    this.profileFile = profileFile || (path.resolve(credentialsPath) === PRIMARY_CREDENTIALS ? path.join(os.homedir(), ".claude.json") : path.join(path.dirname(credentialsPath), ".claude.json"));
    this.storeKey = storeKey;
    this.credentialsFile = credentialsFile;
    this.fetch = fetchImpl;
    this.interval = interval;
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    this.refresh().catch(() => {});
    this.timer = setInterval(() => this.refresh().catch(() => {}), this.interval);
    this.timer.unref();
  }

  async refresh() {
    let credentials;
    try {
      credentials = JSON.parse(await fs.readFile(this.credentialsFile, "utf8"));
    } catch {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    const oauth = credentials.claudeAiOauth;
    const token = oauth?.accessToken;
    if (!token && !oauth?.refreshToken) {
      await this.store.set(this.storeKey, { status: "loggedOut", updatedAt: new Date().toISOString() });
      return;
    }
    if (!token) return this.store.get(this.storeKey);

    const response = await this.fetch("https://api.anthropic.com/api/oauth/usage", {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const parsed = parseClaudeRateLimits(await response.json(), { utilizationPercent: true });
      const plan = claudePlan({ credentials: oauth, profile: await oauthProfile(this.profileFile) });
      const quota = parsed ? { ...parsed, source: "usage-live", ...(plan ? { plan } : {}) } : null;
      if (quota) await this.store.set(this.storeKey, quota);
      return quota;
    }
    if (response.status === 429) {
      // The usage endpoint is throttled, not the subscription itself. Keep the
      // last genuine reading and its original timestamp; never invent 0%.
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
