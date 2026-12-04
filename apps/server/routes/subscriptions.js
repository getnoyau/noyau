// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { validManualPlan } from "../engine-accounts.js";
import { AUTO_SWITCH_MODES } from "../quota-switch.js";

// /api/subscriptions and /api/auto-switch : which subscriptions automatic switching may use, their plan badge, and its mode.
export function subscriptionRoutes({ subscriptions, subscriptionItems, primaryProfileId, claudeAccounts, engineAccounts }) {
  const router = express.Router();
  router.get("/api/subscriptions", (request, response) => {
    const primary = request.profile?.id === primaryProfileId;
    const items = subscriptionItems(request.profile.id);
    response.set("Cache-Control", "no-store").json({ autoSwitch: subscriptions.mode(request.profile.id), modes: AUTO_SWITCH_MODES, accountsAvailable: primary || items.length > 0, items });
  });
  router.put("/api/subscriptions/:key", async (request, response) => {
    const item = subscriptionItems(request.profile.id).find((entry) => entry.key === request.params.key);
    if (!item) return response.status(request.profile?.id === primaryProfileId ? 404 : 403).json({ error: request.profile?.id === primaryProfileId ? "Subscription not found." : "Only the subscription owner can use this." });
    const { enabled, plan } = request.body || {};
    if (enabled === undefined && plan === undefined) return response.status(400).json({ error: "Valeur attendue : enabled vrai ou faux, ou plan." });
    if (enabled !== undefined && typeof enabled !== "boolean") return response.status(400).json({ error: "Valeur attendue : enabled vrai ou faux." });
    if (plan !== undefined && (!validManualPlan(item.engine, plan) || (plan && item.planDetected) || item.engine === "claude" && claudeAccounts.list().find((account) => account.id === item.accountId)?.router)) return response.status(400).json({ error: "The plan is unknown or has already been detected for this subscription." });
    if (enabled !== undefined) await subscriptions.setEnabled(item.key, enabled);
    if (plan !== undefined) {
      if (engineAccounts.get(item.accountId)) await engineAccounts.update(item.accountId, { manualPlan: plan || null });
      else await subscriptions.setManualPlan(item.key, plan || null);
    }
    response.json({ ok: true, item: subscriptionItems(request.profile.id).find((entry) => entry.key === item.key) || item });
  });
  router.put("/api/auto-switch", async (request, response) => {
    try { await subscriptions.setMode(request.profile.id, request.body?.mode); response.json({ ok: true, autoSwitch: subscriptions.mode(request.profile.id) }); }
    catch (error) { response.status(400).json({ error: error.message }); }
  });
  return router;
}
