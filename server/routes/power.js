// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/system/power : machine sleep state and schedule. Reading is open to every account, changing it to admins.
export function powerRoutes({ powerService, adminOnly }) {
  const router = express.Router();
  router.get("/api/system/power", async (_request, response, next) => {
    try {
      response.json(await powerService.getStatus());
    } catch (error) {
      next(error);
    }
  });
  router.post("/api/system/power/sleep", adminOnly, async (request, response) => {
    try {
      const force = request.body?.force === true;
      response.json(await powerService.enterSleep({ force }));
    } catch (error) {
      response.status(400).json({ error: error.message });
    }
  });
  router.post("/api/system/power/wake", adminOnly, async (_request, response) => {
    try {
      response.json(await powerService.wakeUp());
    } catch (error) {
      response.status(400).json({ error: error.message });
    }
  });
  router.patch("/api/system/power/schedule", adminOnly, async (request, response) => {
    try {
      const schedule = await powerService.updateSchedule(request.body || {});
      response.json({ schedule });
    } catch (error) {
      response.status(400).json({ error: error.message });
    }
  });
  return router;
}
