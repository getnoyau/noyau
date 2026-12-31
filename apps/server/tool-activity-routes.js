// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { readToolLog, callDetail } from "./tool-activity.js";
import { runningTools } from "./running-tools.js";
import { listSkills } from "./skills-catalog.js";

// Details of a tool call (full input, end of output, diff), loaded when expanded.
export function toolActivityRoutes({ visible, metadata, transcriptFile, session = async () => null, claudeConfigDir = () => null, agentSkillsDir = () => null, files = null, models = async () => [] }) {
  const router = express.Router();
  // "@" menu: files in the agent folder and models of the installed engines.
  router.get("/:id/files", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent not found." });
      const meta = metadata(id) || {};
      const live = (await session(id)) || {};
      const cwd = live.cwd || meta.cwd;
      response.set("Cache-Control", "no-store").json({ files: files && cwd ? await files.search(cwd, request.query.q) : [] });
    } catch (error) { next(error); }
  });
  router.get("/:id/mention-models", async (request, response, next) => {
    try {
      if (!visible(request, request.params.id)) return response.status(404).json({ error: "Agent not found." });
      response.set("Cache-Control", "no-store").json({ models: await models() });
    } catch (error) { next(error); }
  });
  // Skills offered by the composer "$" menu (names and descriptions only).
  router.get("/:id/skills", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent not found." });
      const meta = metadata(id) || {};
      const live = (await session(id)) || {};
      const skills = await listSkills({ assistant: live.assistant || meta.assistant, cwd: live.cwd || meta.cwd, claudeConfigDir: meta.claudeAccountId ? claudeConfigDir(meta.claudeAccountId) : null, agentSkillsDir: agentSkillsDir(meta, id) });
      response.set("Cache-Control", "no-store").json({ skills });
    } catch (error) { next(error); }
  });
  // Asked each second by a screen that shows a call in progress: only those calls, no terminal, no conversation.
  router.get("/:id/running-tools", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent not found." });
      const meta = metadata(id);
      const file = meta ? await transcriptFile(meta) : null;
      const isClaude = ["claude", "claude-design"].includes(meta?.assistant);
      const log = file ? await readToolLog(file, isClaude ? "claude" : meta.assistant) : null;
      const ids = String(request.query.ids || "").slice(0, 4000).split(",").filter(Boolean);
      response.set("Cache-Control", "no-store").json({ calls: log ? await runningTools(log, ids, { transcript: isClaude ? file : null }) : [] });
    } catch (error) { next(error); }
  });
  router.get("/:id/tool-call/:callId", async (request, response, next) => {
    try {
      const { id, callId } = request.params;
      if (!visible(request, id)) return response.status(404).json({ error: "Agent not found." });
      const meta = metadata(id);
      const file = meta ? await transcriptFile(meta) : null;
      const log = file ? await readToolLog(file, meta.assistant === "claude-design" ? "claude" : meta.assistant) : null;
      const detail = callDetail(log?.calls.get(String(callId).slice(0, 200)));
      if (!detail) return response.status(404).json({ error: "Tool call not found." });
      response.set("Cache-Control", "no-store").json(detail);
    } catch (error) { next(error); }
  });
  return router;
}
