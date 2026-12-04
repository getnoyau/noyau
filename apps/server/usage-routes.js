// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { parseQuotaPeriod } from "./quota-stats-service.js";
import { priceUsage } from "./usage-pricing.js";

// Usage page: tokens per model and API-equivalent cost (not a subscription bill). Spend of the whole machine: admins only.
export function usageRoutes({ quotaStats, usagePrices, primaryProfileId, isAdmin = (id) => id === primaryProfileId }) {
  const router = express.Router();
  const admin = (request) => !request.apiTokenId && isAdmin(request.profile?.id);
  router.get("/", async (request, response, next) => {
    try {
      if (!isAdmin(request.profile?.id)) return response.status(403).json({ error: "Administrators only." });
      const period = parseQuotaPeriod(request.query);
      if (!period) return response.status(400).json({ error: "Invalid period." });
      const raw = await quotaStats.models(period);
      const body = raw.status === "ok" ? { status: "ok", scannedAt: raw.scannedAt, scanning: raw.scanning, ...priceUsage(raw, usagePrices.overrides) } : raw;
      response.set("Cache-Control", "no-store").json({ ...body, period: period.period, from: period.from, to: period.to, overrides: usagePrices.overrides, canEditPrices: admin(request) });
    } catch (error) { next(error); }
  });
  router.put("/prices/:model", async (request, response, next) => {
    try {
      if (!admin(request)) return response.status(403).json({ error: "Seuls les administrateurs fixent les prix." });
      const value = request.body?.reset === true ? null : request.body;
      response.json({ overrides: await usagePrices.set(request.params.model, value) });
    } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      next(error);
    }
  });
  return router;
}
