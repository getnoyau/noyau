// SPDX-License-Identifier: AGPL-3.0-only
// Routes du registre de moteurs : liste (création d'agent), installation et vérification (profil principal).
import { ENGINE_REGISTRY, publicEngine } from "./engine-registry.js";
import { summarizeAcpUsage } from "./acp-client.js";
import { updateAll, updatePlan } from "./engine-update-all.js";

export function registerEngineProviderRoutes(app, { providers, installedAssistants, builtinVersions, isPrimary, acpStateRoot = null, engineUpdates = null, adminDisabled = () => [] }) {
  let updatingAll = null;

  app.get("/api/engines/update-all", (request, response) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Réservé au profil principal." });
    response.json({ ...updatePlan({ engineUpdates, providers }), running: Boolean(updatingAll) });
  });

  app.post("/api/engines/update-all", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Réservé au profil principal." });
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
    // Usage cumulé de tous les profils : réservé au profil principal.
    const acpUsage = isPrimary(request) && acpStateRoot ? await summarizeAcpUsage(acpStateRoot) : [];
    response.json({ engines, canInstall: isPrimary(request), acpUsage });
  });

  app.post("/api/engine-registry/:id/install", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Réservé au profil principal." });
      if (!providers.view(request.params.id)) return response.status(404).json({ error: "Moteur inconnu." });
      response.json(await providers.install(request.params.id));
    } catch (error) { next(error); }
  });

  app.post("/api/engine-registry/:id/refresh", async (request, response, next) => {
    try {
      if (!providers.view(request.params.id)) return response.status(404).json({ error: "Moteur inconnu." });
      providers.modelCache.delete(request.params.id);
      response.json(await providers.check(request.params.id));
    } catch (error) { next(error); }
  });
}
