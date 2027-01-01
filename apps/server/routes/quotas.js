// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { claudeStatusQuotaKey } from "../claude-account-quotas.js";
import { HOURLY, swallow } from "../observability.js";
import { addQuotaEstimates, filterQuotaStats, parseQuotaPeriod } from "../quota-stats-service.js";
import { forecastQuota } from "../quota-forecast.js";
import { validSessionId } from "../tmux.js";
import { parseClaudeRateLimits } from "../usage.js";
import { createRouter } from "./router.js";

export function quotaRoutes({ antigravityQuota, claudeAccountQuotas, claudeQuota, codexQuota, dataDir, hostQuotas, primaryProfileId, projectVisible, projects, providerState, quotaNotifier, quotaStats, sessionVisible, store }) {
  const router = createRouter();
  // A vanished agent follows the sessionVisible rule: its project wins over the old shared flag.
  const rowVisible = (profileId, row) => {
    if (row.sessionId && store.get(row.sessionId)) return sessionVisible(profileId, row.sessionId);
    if (row.profileId === profileId) return true;
    if (!row.profileId && profileId === primaryProfileId) return true;
    if (row.projectId && projects.get(row.projectId)) return projectVisible(profileId, row.projectId);
    return row.shared === true;
  };
  const checkQuotaAlerts = () => void quotaNotifier.check().catch(swallow("quota-notifier.check", { repeatMs: HOURLY }));

  router.post("/api/quotas/refresh", async (request, response, next) => {
    try {
      const entries = [["claude", claudeQuota.refresh({ forced: true })], ["antigravity", antigravityQuota.refresh()], ["codex", codexQuota.refresh()]];
      if (request.profile.id === primaryProfileId) entries.push(["claudeAccounts", claudeAccountQuotas.refresh({ forced: true })]);
      const settled = await Promise.allSettled(entries.map(([, promise]) => promise));
      const refreshed = Object.fromEntries(settled.map((result, index) => {
        const provider = entries[index][0];
        if (result.status === "fulfilled") return [provider, { ok: true, source: result.value?.source || "live" }];
        console.error(`Quota ${provider}: ${result.reason?.message || "failed"}`);
        return [provider, { ok: false, error: result.reason?.message || "Could not read quota data." }];
      }));
      checkQuotaAlerts();
      response.json({ quotas: hostQuotas(request.profile.id, providerState.get("codex")), refreshed });
    } catch (error) {
      next(error);
    }
  });

  // Redeems one free Codex reset of the instance's Codex account: only its owner spends it.
  router.post("/api/quotas/codex/reset", async (request, response, next) => {
    try {
      if (request.profile.id !== primaryProfileId) return response.status(403).json({ error: "Only the account owner can use a Codex reset." });
      const creditId = typeof request.body?.creditId === "string" && /^[\w-]{1,200}$/.test(request.body.creditId) ? request.body.creditId : null;
      const { outcome } = await codexQuota.useReset(creditId);
      checkQuotaAlerts();
      response.json({ outcome, quotas: hostQuotas(request.profile.id, providerState.get("codex")) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/hooks/claude-statusline", async (request, response, next) => {
    try {
      // The real context window size depends on the model: only Claude Code knows it.
      const contextWindow = Number(request.body?.context_window?.context_window_size);
      const statusSession = request.body?.session_id;
      const managedId = request.get("x-noyau-session-id");
      const managed = managedId && validSessionId(managedId) ? store.get(managedId) : null;
      if (managedId && (!managed || !statusSession || managed.agentSessionId !== statusSession)) return response.status(204).end();
      const bound = statusSession ? Object.entries(store.all()).find(([, entry]) => entry?.agentSessionId === statusSession) : null;
      if (contextWindow > 0 && bound && bound[1].claudeContextWindow !== contextWindow) {
        await store.set(bound[0], { ...store.get(bound[0]), claudeContextWindow: contextWindow });
      }
      const quota = request.agentSessionId ? null : parseClaudeRateLimits(request.body?.rate_limits);
      if (quota) {
        const key = claudeStatusQuotaKey(managed, bound?.[1]);
        if (!key) return response.status(204).end();
        // The status line carries no plan nor limit resets: keep those read with the last usage poll.
        const { plan, limitResets, limitResetsUpdatedAt } = providerState.get(key) || {};
        await providerState.set(key, { ...quota, source: "statusline-live", ...(plan ? { plan } : {}), ...(limitResets ? { limitResets, limitResetsUpdatedAt } : {}) });
        if (key === "claude") checkQuotaAlerts();
      }
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/quota-stats", async (request, response, next) => {
    try {
      const period = parseQuotaPeriod(request.query);
      if (!period) return response.status(400).json({ error: "Invalid period." });
      const raw = await quotaStats.query(period);
      const profileId = request.profile.id;
      const visible = filterQuotaStats(raw, { canSeeFolders: profileId === primaryProfileId, isAgentVisible: (row) => rowVisible(profileId, row) });
      if (visible.status === "ok") {
        for (const provider of Object.values(visible.providers)) {
          for (const row of provider.rows) row.projectName = row.projectId ? projects.get(row.projectId)?.name || null : null;
        }
      }
      const yields = visible.status === "ok" ? await quotaStats.yields({ quota: (provider) => providerState.get(provider), savedFile: path.join(dataDir, "autonomy-yields.json") }) : {};
      response.set("Cache-Control", "no-store").json({ ...addQuotaEstimates(visible, yields), period: period.period, canSeeFolders: profileId === primaryProfileId });
    } catch (error) {
      next(error);
    }
  });
  // Before a multi-agent launch: per-agent usage over the past week, cached so the stats worker is not woken on every render.
  const forecastCache = new Map();
  router.get("/api/quota-forecast", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const cached = forecastCache.get(profileId);
      let stats = cached && Date.now() - cached.at < 10 * 60_000 ? cached.stats : null;
      if (!stats) {
        const visible = filterQuotaStats(await quotaStats.query(parseQuotaPeriod({ period: "7d" })), { canSeeFolders: false, isAgentVisible: (row) => rowVisible(profileId, row) });
        const yields = visible.status === "ok" ? await quotaStats.yields({ quota: (provider) => providerState.get(provider), savedFile: path.join(dataDir, "autonomy-yields.json") }) : {};
        stats = addQuotaEstimates(visible, yields);
        forecastCache.set(profileId, { at: Date.now(), stats });
      }
      response.set("Cache-Control", "no-store").json(forecastQuota(stats, { agents: request.query.agents }));
    } catch (error) {
      next(error);
    }
  });
  return router;
}
