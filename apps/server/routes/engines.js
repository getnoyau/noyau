// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { engineOf } from "../agent-restrictions.js";

// /api/engines : built-in engine updates and relaunch of idle agents still on an old version, for administrators.
export function engineRoutes({ engineProviders = null, engineUpdates, isAdminRequest, outdatedAgents, relaunchBlocker, relaunchAgent }) {
  const router = express.Router();
  // The way to reinstall an engine that does not start, or null when Noyau has none.
  async function repairer(assistant) {
    const engine = engineOf(assistant) || assistant;
    if (await engineUpdates.repairable?.(engine)) return { label: engineUpdates.view(engine).label, repair: () => engineUpdates.repair(engine) };
    const view = engineProviders?.view(engine);
    return view?.installable ? { label: view.label, repair: () => engineProviders.install(engine) } : null;
  }

  router.get("/api/engines", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      const engines = await Promise.all(engineUpdates.list().map(async (engine) => ({ ...engine, outdatedAgents: (await outdatedAgents(engine.engine)).length })));
      response.json({ engines });
    } catch (error) { next(error); }
  });

  router.post("/api/engines/:engine/update", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Unknown engine." });
      response.json(await engineUpdates.install(request.params.engine));
    } catch (error) { next(error); }
  });

  // Anyone who sees a failed agent may ask; only administrators are told yes.
  router.get("/api/engines/:engine/repair", async (request, response, next) => {
    try {
      const found = isAdminRequest(request) ? await repairer(request.params.engine) : null;
      response.json({ repairable: Boolean(found), label: found?.label || null });
    } catch (error) { next(error); }
  });

  router.post("/api/engines/:engine/repair", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      const found = await repairer(request.params.engine);
      if (!found) return response.status(404).json({ error: "Noyau cannot repair this engine." });
      const result = await found.repair();
      response.json({ ok: true, version: result.installed && result.installed !== true ? result.installed : result.version || null });
    } catch (error) { next(error); }
  });

  router.post("/api/engines/:engine/relaunch-idle", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      if (!engineUpdates.view(request.params.engine)) return response.status(404).json({ error: "Unknown engine." });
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
