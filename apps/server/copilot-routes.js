// SPDX-License-Identifier: AGPL-3.0-only
// API routes of the Noyau copilot (/api/copilot/plan and /api/copilot/execute).
import { planCopilotActions } from "./noyau-copilot.js";

export function registerCopilotRoutes(app, { agentCommunication, archiveSession, migrateSession, restartSession, localLlm }) {
  app.post("/api/copilot/plan", async (request, response, next) => {
    try {
      const prompt = String(request.body?.prompt || "").trim();
      const activeSessionId = request.body?.activeSessionId || null;
      const sessions = await agentCommunication.list({ profileId: request.profile.id });
      const plan = await planCopilotActions({ prompt, sessions, activeSessionId, localLlm });
      response.json(plan);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/copilot/execute", async (request, response, next) => {
    try {
      const actions = Array.isArray(request.body?.actions) ? request.body.actions : [];
      const results = [];
      for (const action of actions) {
        if (action.type === "switch_engine" && action.sessionId && action.target) {
          const res = await migrateSession(request.profile.id, action.sessionId, action.target);
          results.push({ type: action.type, ok: true, detail: res?.session?.id || action.sessionId });
        } else if (action.type === "archive_idle" && Array.isArray(action.sessionIds)) {
          let count = 0;
          for (const id of action.sessionIds.slice(0, 50)) {
            if (await archiveSession(request.profile.id, String(id)).then(() => true, () => false)) count += 1;
          }
          results.push({ type: action.type, ok: true, count });
        } else if (action.type === "send_agent" && action.targetId && action.message) {
          await agentCommunication.send(action.targetId, { message: action.message, callerName: "Noyau AI", profileId: request.profile.id, byPerson: !request.agentSessionId });
          results.push({ type: action.type, ok: true, targetName: action.targetName });
        } else if (action.type === "restart_agent" && action.sessionId) {
          await restartSession(request.profile.id, action.sessionId);
          results.push({ type: action.type, ok: true, sessionId: action.sessionId });
        } else if (action.type === "navigate" || action.type === "emit_event") {
          results.push({ ...action, ok: true });
        }
      }
      response.json({ ok: true, results });
    } catch (error) {
      next(error);
    }
  });
}
