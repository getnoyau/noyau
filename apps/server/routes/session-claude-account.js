// SPDX-License-Identifier: AGPL-3.0-only
import { resumeWithGoal } from "../agent-goal.js";
import { createRouter } from "./router.js";
import { paneAgentState } from "../agent-status.js";
import { selectClaudeFallback } from "../claude-account-selection.js";
import { TMUX_GONE, swallow } from "../observability.js";

export function sessionClaudeAccountRoutes({ claudeAccountQuotas, claudeAccounts, claudeAccountsStore, primaryProfileId, canUseSubscription = (profileId) => profileId === primaryProfileId, sessionOwned, store, subscriptions, switchClaudeAccountInPlace, tmux }) {
  const router = createRouter();
  const ownerOnly = (request, response, id) => {
    if (sessionOwned(request.profile?.id, id)) return false;
    response.status(403).json({ error: "Only the agent's owner can use this." });
    return true;
  };
  // Accounts the agent's owner may run on: their own and those shared with them.
  const usable = (profileId) => claudeAccountQuotas.snapshot().filter((account) => canUseSubscription(profileId, `claude:${account.id}`));
  router.patch("/api/sessions/:id/claude-auto-switch", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (ownerOnly(request, response, id)) return;
      const metadata = store.get(id);
      if (!metadata || metadata.assistant !== "claude" || typeof request.body?.enabled !== "boolean") return response.status(400).json({ error: "Invalid Claude account setting." });
      await store.set(id, { ...metadata, autoClaudeSwitch: request.body.enabled });
      response.json({ enabled: request.body.enabled });
    } catch (error) { next(error); }
  });

  router.get("/api/sessions/:id/claude-account-fallback", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (ownerOnly(request, response, id)) return;
      const metadata = store.get(id);
      if (!metadata || metadata.assistant !== "claude") return response.status(404).json({ error: "Claude agent not found." });
      const pick = () => selectClaudeFallback(usable(request.profile.id), { currentId: metadata.claudeAccountId || "primary" });
      let target = pick();
      // Stale readings make a funded account look unavailable: read them again before answering "none".
      if (!target) { await Promise.race([claudeAccountQuotas.refreshToChoose().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 8_000).unref?.())]); target = pick(); }
      response.set("Cache-Control", "no-store").json({ available: Boolean(target), autoSwitch: metadata.autoClaudeSwitch !== false && subscriptions.mode(request.profile.id) !== "off" });
    } catch (error) { next(error); }
  });

  router.post("/api/sessions/:id/claude-account", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (ownerOnly(request, response, id)) return;
      const session = (await tmux.list()).find((item) => item.id === id);
      const metadata = store.get(id);
      if (!session || !metadata) return response.status(404).json({ error: "Agent not found." });
      // "auto": the most available account from settings other than the current one (limit banner button).
      const targetAccountId = request.body?.accountId === "auto" ? selectClaudeFallback(usable(request.profile.id), { currentId: metadata.claudeAccountId || "primary" })?.id : request.body?.accountId || null;
      if (request.body?.accountId === "auto" && !targetAccountId) return response.status(409).json({ error: "No other Claude account available." });
      if (targetAccountId && (typeof targetAccountId !== "string" || !claudeAccountsStore.get(targetAccountId))) return response.status(404).json({ error: "Claude account not found." });
      if (!canUseSubscription(request.profile.id, targetAccountId ? `claude:${targetAccountId}` : "claude:primary")) return response.status(403).json({ error: "This subscription is not shared with you." });
      if (targetAccountId && !subscriptions.enabled("claude", targetAccountId)) return response.status(409).json({ error: "This Claude account is disabled in Settings > Accounts and engines." });
      if (!targetAccountId && !await claudeAccounts.connected()) return response.status(409).json({ error: "Reconnecte d'abord le compte Claude principal." });
      if ((metadata.claudeAccountId || null) === targetAccountId) return response.json({ ok: true, unchanged: true });
      if (targetAccountId && !await claudeAccounts.connected(targetAccountId)) return response.status(409).json({ error: "Connect this Claude account in Settings first." });
      try {
        const wasLimited = paneAgentState(await tmux.captureVisible(id)) === "limited";
        const result = await switchClaudeAccountInPlace(id, targetAccountId);
        if (wasLimited) setTimeout(async () => {
          const latest = store.get(id);
          try { for (const message of resumeWithGoal(latest?.assistant, "Noyau: You switched to another Claude account after reaching the quota limit. Resume the interrupted task where you left off.", latest?.goal)) await tmux.submit(id, message); }
          catch (error) { swallow("quota-switch.resume-prompt", { ignoreMatch: TMUX_GONE })(error); }
        }, 12_000).unref?.();
        return response.json({ ok: true, ...result, session: { ...session, ...store.get(id) } });
      } catch (error) { return response.status(409).json({ error: error.message }); }
    } catch (error) { next(error); }
  });

  return router;
}
