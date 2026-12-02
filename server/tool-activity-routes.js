// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { readToolLog, callDetail } from "./tool-activity.js";
import { listSkills } from "./skills-catalog.js";

// Détail d'un appel d'outil (entrée complète, fin de sortie, diff), chargé quand on le déplie.
export function toolActivityRoutes({ visible, metadata, transcriptFile, session = async () => null, claudeConfigDir = () => null, agentSkillsDir = () => null, files = null, models = async () => [] }) {
  const router = express.Router();
  // Menu « @ » : fichiers du dossier de l'agent et modèles des moteurs installés.
  router.get("/:id/files", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent introuvable." });
      const meta = metadata(id) || {};
      const live = (await session(id)) || {};
      const cwd = live.cwd || meta.cwd;
      response.set("Cache-Control", "no-store").json({ files: files && cwd ? await files.search(cwd, request.query.q) : [] });
    } catch (error) { next(error); }
  });
  router.get("/:id/mention-models", async (request, response, next) => {
    try {
      if (!visible(request, request.params.id)) return response.status(404).json({ error: "Agent introuvable." });
      response.set("Cache-Control", "no-store").json({ models: await models() });
    } catch (error) { next(error); }
  });
  // Compétences proposées par le menu « $ » du compositeur (noms et descriptions seulement).
  router.get("/:id/skills", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent introuvable." });
      const meta = metadata(id) || {};
      const live = (await session(id)) || {};
      const skills = await listSkills({ assistant: live.assistant || meta.assistant, cwd: live.cwd || meta.cwd, claudeConfigDir: meta.claudeAccountId ? claudeConfigDir(meta.claudeAccountId) : null, agentSkillsDir: agentSkillsDir(meta, id) });
      response.set("Cache-Control", "no-store").json({ skills });
    } catch (error) { next(error); }
  });
  router.get("/:id/tool-call/:callId", async (request, response, next) => {
    try {
      const { id, callId } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent introuvable." });
      const meta = metadata(id);
      const file = meta ? await transcriptFile(meta) : null;
      const log = file ? await readToolLog(file, meta.assistant === "claude-design" ? "claude" : meta.assistant) : null;
      const detail = callDetail(log?.calls.get(String(callId).slice(0, 200)));
      if (!detail) return response.status(404).json({ error: "Appel introuvable." });
      response.set("Cache-Control", "no-store").json(detail);
    } catch (error) { next(error); }
  });
  return router;
}
