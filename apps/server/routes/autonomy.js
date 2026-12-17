// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AUTONOMY_ASSISTANTS, MISSION_DEFAULTS, levelTurnKey, validBudget, validCadence } from "../autonomy.js";
import { validSessionId } from "../tmux.js";
import { createRouter } from "./router.js";

const ESTIMATE_REFRESH_MS = 5 * 60_000;
const CODEX_MODELS_CACHE_MS = 5 * 60_000;
const CLAUDE_MODELS = ["haiku", "sonnet", "opus"];
const NOT_FOUND = { error: "Agent not found." };

// Codex models: those the CLI really listed on this machine.
async function readCodexModels() {
  let text;
  try {
    text = await fs.readFile(path.join(os.homedir(), ".codex", "models_cache.json"), "utf8");
  } catch {
    return [];
  }
  return (JSON.parse(text).models || []).map((item) => item.slug || item.id).filter(Boolean);
}

// Autonomous missions of an agent: its settings, restrictions, cost estimate and the engines it may use.
export function autonomyRoutes({ autonomousAgents, engineEnabled, estimatorForAccount, installedAssistants, newAgentAccount, projectVisible, sessionOwned, sessionVisible, store }) {
  const router = createRouter();
  let codexModelsCache = { at: 0, models: [] };
  const codexModels = async () => {
    if (Date.now() - codexModelsCache.at < CODEX_MODELS_CACHE_MS) return codexModelsCache.models;
    const models = await readCodexModels();
    codexModelsCache = { at: Date.now(), models };
    return models;
  };
  const owned = (request) => validSessionId(request.params.id) && sessionOwned(request.profile.id, request.params.id);

  router.get("/api/sessions/:id/autonomy", (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) return response.status(404).json(NOT_FOUND);
      response.set("Cache-Control", "no-store").json({ autonomy: autonomousAgents.view(id), settings: autonomousAgents.settings(id) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/autonomy/cycle", async (request, response, next) => {
    try {
      if (!owned(request)) return response.status(404).json(NOT_FOUND);
      response.json({ autonomy: await autonomousAgents.requestCycle(request.params.id) });
    } catch (error) {
      next(error);
    }
  });

  router.put("/api/sessions/:id/restrictions", async (request, response, next) => {
    try {
      if (!owned(request)) return response.status(404).json(NOT_FOUND);
      const id = request.params.id;
      const restrictions = await autonomousAgents.setRestrictions(id, request.body?.restrictions ?? null);
      response.json({ restrictions, settings: autonomousAgents.settings(id) });
    } catch (error) {
      next(error);
    }
  });

  // The form only reads the estimator's cache: a scan, if any, runs in the background and the reply does not wait.
  router.get("/api/autonomy/estimate", (request, response, next) => {
    try {
      const id = request.query.sessionId ? String(request.query.sessionId) : null;
      const entry = id && validSessionId(id) && sessionVisible(request.profile.id, id) ? store.get(id) : null;
      const assistant = AUTONOMY_ASSISTANTS.includes(request.query.assistant) ? request.query.assistant : entry?.assistant;
      if (!AUTONOMY_ASSISTANTS.includes(assistant)) return response.json({ estimate: { status: "unavailable" } });
      // An agent not created yet is measured on the account it would start on.
      const estimator = entry ? autonomousAgents.estimatorOf(entry) : estimatorForAccount(newAgentAccount(request.profile.id));
      if (Date.now() - estimator.lastPassAt > ESTIMATE_REFRESH_MS) {
        const agents = autonomousAgents.entries().map(([, item]) => item.autonomy);
        void estimator.refresh({ agents }).catch((error) => console.warn(`[autonomie] estimation: ${error.message}`));
      }
      const mission = entry?.autonomy?.mission;
      const budget = request.query.budget ? { [assistant]: request.query.budget } : mission?.budget;
      const estimate = estimator.missionEstimate({
        assistant,
        levelKey: levelTurnKey(assistant, request.query.level),
        cadenceHours: validCadence(request.query.cadenceHours),
        cycles: entry?.assistant === assistant ? mission?.cycles || [] : [],
        cap: validBudget(budget)[assistant],
      });
      response.set("Cache-Control", "no-store").json({ estimate });
    } catch (error) {
      next(error);
    }
  });

  // Catalogue of the restriction form.
  router.get("/api/autonomy/catalog", async (_request, response, next) => {
    try {
      const engines = [
        { id: "claude", label: "Claude", models: CLAUDE_MODELS },
        { id: "codex", label: "Codex", models: await codexModels() },
        { id: "antigravity", label: "Antigravity", models: [] },
      ];
      const available = engines.filter((engine) => installedAssistants[engine.id] !== false && engineEnabled(engine.id));
      response.json({ engines: available, defaults: MISSION_DEFAULTS });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/sessions/:id/autonomy", async (request, response, next) => {
    try {
      if (!owned(request)) return response.status(404).json(NOT_FOUND);
      const projectAllowed = (projectId) => projectVisible(request.profile.id, projectId);
      response.json({ autonomy: await autonomousAgents.update(request.params.id, request.body || {}, { projectAllowed }) });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
