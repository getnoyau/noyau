// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { readAgentConversation } from "../agent-conversation.js";
import { redact } from "../agent-map.js";
import { AiJobs } from "../ai-jobs.js";
import { suggestMissions } from "../mission-suggestions.js";
import { summarizeRequestPrompt } from "../prompt-recap.js";
import { answeredQuestions } from "../question-status.js";

export function agentSelfRoutes({ LLM_PROXY_URL, agentMap, aiJobs, assertSessionOwned, dataDir, handover, notQuestionsFor, projectAccessLevel, projectVisible, projects, scopedProjects, store, trackingService }) {
  const router = createRouter();
  // Sandboxed agents cannot read .data: their identity and project come from here, with their own token only.
  router.get("/api/agent/self", (request, response) => {
    const id = request.agentSessionId;
    const entry = id ? store.get(id) : null;
    if (!entry) return response.status(404).json({ error: "Only a Noyau agent can use this with its own token." });
    const project = entry.projectId && projectVisible(request.profile.id, entry.projectId) ? projects.get(entry.projectId) : null;
    response.set("Cache-Control", "no-store").json({
      sessionId: id,
      agentId: entry.agentId || id,
      name: entry.name || null,
      assistant: entry.assistant || null,
      cwd: entry.cwd || null,
      todoTracking: entry.todoTracking !== false,
      project: project ? { id: entry.projectId, name: project.name, todoTracking: project.todoTracking !== false, access: projectAccessLevel(request.profile.id, entry.projectId) } : null,
      profile: { id: request.profile.id, name: request.profile.name || null },
    });
  });

  router.post("/api/agent/question-status", async (request, response, next) => {
    try {
      const examples = notQuestionsFor(request.profile.id).examples();
      const key = AiJobs.key("questions", [request.body?.questions, examples]);
      response.json(await aiJobs.run(key, async () => ({ answered: await answeredQuestions(request.body?.questions, { examples }) })));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/agent/not-questions", (request, response) => {
    const items = notQuestionsFor(request.profile.id).list().map((item) => item.text);
    response.json({ items });
  });

  router.post("/api/agent/not-questions", (request, response, next) => {
    try {
      response.json({ text: notQuestionsFor(request.profile.id).add(request.body?.question) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/agent/not-questions", (request, response) => {
    notQuestionsFor(request.profile.id).remove(request.body?.question);
    response.json({ ok: true });
  });

  // Answered at once while the LLM works (see AiJobs): the modal polls this same call.
  router.post("/api/agent/mission-suggestions", async (request, response, next) => {
    try {
      const { sessionId = null, name = "", description = "", projectId = null, nonce = 0 } = request.body || {};
      if (sessionId) assertSessionOwned(request.profile.id, sessionId);
      if (projectId && !projectVisible(request.profile.id, projectId)) return response.status(404).json({ error: "Project not found." });
      if (!sessionId && !projectId && !String(name).trim()) return response.status(400).json({ error: "Give the agent a name or project to get suggestions." });
      response.json(await aiJobs.run(AiJobs.key("mission-suggestions", request.profile.id, sessionId, name, description, projectId, nonce), async () => {
        const metadata = sessionId ? store.get(sessionId) : null;
        const [boards, conversation] = await Promise.all([
          projectId ? trackingService.list(projectId).catch(() => []) : [],
          metadata ? readAgentConversation(metadata, { handover, agentMap, working: false }).catch(() => ({ messages: [] })) : { messages: [] },
        ]);
        const messages = (conversation.messages || []).map((message) => ({ direction: message.direction, text: redact(message.text) }));
        const projectName = projectId ? scopedProjects(request.profile.id)[projectId]?.name : "";
        return { suggestions: await suggestMissions({ name, description, projectName, boards: Array.isArray(boards) ? boards : boards?.boards || [], messages }, { url: LLM_PROXY_URL }) };
      }));
    } catch (error) { next(error); }
  });

  router.post("/api/agent/recap-prompt", async (request, response, next) => {
    try {
      const text = request.body?.text ? String(request.body.text) : "";
      response.json(await aiJobs.run(AiJobs.key("recap", request.body?.kind, text), () => summarizeRequestPrompt({ text, kind: request.body?.kind, cacheFile: path.join(dataDir, "prompt-recaps.json") })));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
