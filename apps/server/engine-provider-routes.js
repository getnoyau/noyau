// SPDX-License-Identifier: AGPL-3.0-only
// Engine registry routes: list (agent creation), install and check (main profile).
import { ENGINE_REGISTRY, publicEngine } from "./engine-registry.js";
import { summarizeAcpUsage } from "./acp-client.js";
import { listAcpRegistry } from "./acp-registry.js";
import { updateAll, updatePlan } from "./engine-update-all.js";

export function registerEngineProviderRoutes(app, { providers, installedAssistants, builtinVersions, isPrimary, canInstall = isPrimary, acpStateRoot = null, engineUpdates = null, adminDisabled = () => [] }) {
  let updatingAll = null;

  app.get("/api/engines/update-all", (request, response) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can use this." });
    response.json({ ...updatePlan({ engineUpdates, providers }), running: Boolean(updatingAll) });
  });

  app.post("/api/engines/update-all", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can use this." });
      updatingAll ||= updateAll({ engineUpdates, providers }).finally(() => { updatingAll = null; });
      response.json(await updatingAll);
    } catch (error) { next(error); }
  });

  app.get("/api/engine-registry", async (request, response) => {
    const versions = new Map((builtinVersions?.() || []).map((item) => [item.engine, item]));
    const engines = ENGINE_REGISTRY.map((engine) => engine.builtin
      ? { ...publicEngine(engine), installed: installedAssistants[engine.id] !== false, version: versions.get(engine.id)?.installed || null, auth: { state: "unknown", via: null }, updatable: false }
      : providers.view(engine.id));
    const hidden = new Set(adminDisabled());
    for (const engine of engines) engine.adminDisabled = hidden.has(engine.id);
    // Combined usage of all profiles: main profile only.
    const acpUsage = isPrimary(request) && acpStateRoot ? await summarizeAcpUsage(acpStateRoot) : [];
    response.json({ engines, canInstall: Boolean(canInstall(request)), acpUsage });
  });

  app.post("/api/engine-registry/:id/install", async (request, response, next) => {
    try {
      // Any member allowed to run agents may install a catalog engine for the machine; updating them all stays with the owner.
      if (!canInstall(request)) return response.status(403).json({ error: "Your account is not allowed to install engines." });
      if (!providers.view(request.params.id)) return response.status(404).json({ error: "Unknown engine." });
      response.json(await providers.install(request.params.id));
    } catch (error) { next(error); }
  });

  app.post("/api/engine-registry/:id/refresh", async (request, response, next) => {
    try {
      if (!providers.view(request.params.id)) return response.status(404).json({ error: "Unknown engine." });
      providers.modelCache.delete(request.params.id);
      response.json(await providers.check(request.params.id));
    } catch (error) { next(error); }
  });

  app.get("/api/engines/acp-registry", async (request, response, next) => {
    try {
      const agents = await listAcpRegistry({ force: request.query?.refresh === "1" });
      response.json({ agents });
    } catch (error) { next(error); }
  });
}
