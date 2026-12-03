// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/engines : built-in engine updates and relaunch of idle agents still on an old version, for administrators.
export function engineRoutes({ engineUpdates, isAdminRequest, outdatedAgents, relaunchBlocker, relaunchAgent }) {
  const router = express.Router();
  router.get("/api/engines", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
      const engines = await Promise.all(engineUpdates.list().map(async (engine) => ({ ...engine, outdatedAgents: (await outdatedAgents(engine.engine)).length })));
      response.json({ engines });
    } catch (error) { next(error); }
  });

  router.post("/api/engines/:engine/update", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
      if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Moteur inconnu." });
      response.json(await engineUpdates.install(request.params.engine));
    } catch (error) { next(error); }
  });

  router.post("/api/engines/:engine/relaunch-idle", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
      if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Moteur inconnu." });
      let restarted = 0; let busy = 0;
      for (const session of await outdatedAgents(request.params.engine)) {
        if (await relaunchBlocker(session.id)) { busy += 1; continue; }
        await relaunchAgent(session.id);
        restarted += 1;
      }
      response.json({ restarted, busy });
    } catch (error) { next(error); }
  });
  return router;
}
