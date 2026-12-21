// SPDX-License-Identifier: AGPL-3.0-only
import { optimizeCommand } from "../context-advice.js";
import { createRouter } from "./router.js";

const AUDITABLE_ASSISTANTS = new Set(["claude", "claude-design", "codex", "antigravity"]);
const MAX_AUDIT_CATALOG_ENTRIES = 128;

// An agent reads its settings on startup; the conversation itself resumes where it left off.
async function restartWithSettings(tmux, id, current) {
  try {
    await tmux.restartAgent({
      id,
      assistant: current.assistant,
      cwd: current.cwd,
      threadId: current.agentSessionId,
      model: current.model,
      yolo: Boolean(current.yolo),
    });
    return true;
  } catch {
    return false;
  }
}

function rememberAuditCatalog(catalog, id, proposals) {
  catalog.delete(id);
  catalog.set(id, proposals);
  if (catalog.size > MAX_AUDIT_CATALOG_ENTRIES) {
    const oldestKey = catalog.keys().next().value;
    catalog.delete(oldestKey);
  }
}

// Context optimization and context-weight audit for an agent session.
export function sessionContextRoutes({ agentSettingsFile, assertSessionWritable, contextAudit, recordContextMarker, sessionReset, store, tmux }) {
  const router = createRouter();
  const auditCatalog = new Map();

  // Context optimization: send the command into the pane so the agent keeps control of the result.
  router.post("/api/sessions/:id/optimize", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionWritable(request.profile.id, id);
      const current = store.get(id);
      if (!current) throw new Error("Noyau session not found.");
      const mode = request.body?.mode === "clear" ? "clear" : "compact";
      const command = optimizeCommand(current.assistant, mode);
      if (mode === "clear") {
        const { restartError } = await sessionReset.clearConversation(id);
        if (restartError) throw restartError;
        return response.json({ ok: true, mode, command, cleared: true });
      }
      await tmux.submit(id, command, { force: true, byPerson: true });
      recordContextMarker(id, command);
      response.json({ ok: true, mode, command });
    } catch (error) {
      next(error);
    }
  });

  // Agent context weight analysis: plugins, skills, and MCP servers never used in this project.
  router.post("/api/sessions/:id/context-audit", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionWritable(request.profile.id, id);
      const current = store.get(id);
      if (!current) throw new Error("Noyau session not found.");
      if (!AUDITABLE_ASSISTANTS.has(current.assistant)) {
        throw new Error("Analysis available for Claude, Codex, and Antigravity agents.");
      }
      const result = await contextAudit.audit(current.cwd, agentSettingsFile(id), current.assistant);
      rememberAuditCatalog(auditCatalog, id, result.proposals);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/context-audit/apply", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionWritable(request.profile.id, id);
      const current = store.get(id);
      if (!current) throw new Error("Noyau session not found.");
      const catalog = auditCatalog.get(id);
      if (!catalog) throw new Error("Run the analysis again before applying.");
      const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String) : [];
      const applied = await contextAudit.apply(current.cwd, ids, catalog, agentSettingsFile(id));
      // Settings are only read on startup; without a restart the trimming would stay theoretical.
      const restarted = await restartWithSettings(tmux, id, current);
      response.json({ ...applied, restarted });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/context-audit/revert", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionWritable(request.profile.id, id);
      const current = store.get(id);
      if (!current) throw new Error("Noyau session not found.");
      const reverted = await contextAudit.revert(current.cwd, agentSettingsFile(id));
      const restarted = await restartWithSettings(tmux, id, current);
      response.json({ ...reverted, restarted });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
