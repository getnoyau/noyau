// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { agentStatus } from "../agent-status.js";
import { missionStatus } from "../autonomy.js";
import { readAgentConversation } from "../agent-conversation.js";
import { InboxService, inboxItem } from "../inbox.js";
import { parsePanePrompt } from "../pane-prompt.js";
import { classifyInBackground, judgedNotQuestion } from "../question-status.js";

// /api/inbox and /api/search/conversations : one read of each visible agent's recent conversation serves both.
export function inboxRoutes({ tmux, store, handover, agentMap, promptWatcher, heavyReads, sessionVisible, notQuestionsFor }) {
  const router = express.Router();
  // Boîte de réception et recherche: une seule lecture des conversations récentes de chaque agent.
  const inbox = new InboxService({ read: async (metadata, state) => (await readAgentConversation(metadata, { handover, agentMap, working: state === "working" })).messages || [] });
  async function inboxEntries(profileId) {
    const sessions = (await tmux.list()).filter((session) => session.assistant !== "shell" && sessionVisible(profileId, session.id));
    inbox.forget(new Set(sessions.map((session) => session.id)));
    return Promise.all(sessions.map(async (session) => {
      const metadata = store.get(session.id) || {};
      const pane = await tmux.capture(session.id).catch(() => "");
      const status = missionStatus(agentStatus(session, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane), metadata.autonomy);
      const messages = await inbox.messages(session, metadata, status.state);
      return { session, metadata, status, pane, messages };
    }));
  }
  router.get("/api/inbox", async (request, response, next) => {
    try {
      const items = await heavyReads.get(`inbox|${request.profile.id}`, () => inboxView(request), { fresh: 2500, maxStale: 30_000 });
      response.set("Cache-Control", "no-store").json({ items });
    } catch (error) { next(error); }
  });
  async function inboxView(request) {
    {
      const items = (await inboxEntries(request.profile.id)).map(({ session, status, pane, messages }) => {
        const item = inboxItem({ state: status.state, panePrompt: status.state === "waiting" ? parsePanePrompt(pane) : null, messages, ignored: notQuestionsFor(request.profile.id).ignored(), judged: judgedNotQuestion, classify: (questions) => classifyInBackground(questions, { examples: notQuestionsFor(request.profile.id).examples() }) });
        return item && { ...item, sessionId: session.id, name: session.name || session.assistant, assistant: session.assistant, projectId: session.projectId || null, canEdit: session.profileId === request.profile.id };
      }).filter(Boolean);
      const rank = { prompt: 0, plan: 1, question: 2, limit: 3, reply: 4 };
      items.sort((a, b) => rank[a.kind] - rank[b.kind] || String(b.at || "").localeCompare(String(a.at || "")));
      return items;
    }
  }
  router.get("/api/search/conversations", async (request, response, next) => {
    try {
      const query = String(request.query.q || "").slice(0, 200);
      response.set("Cache-Control", "no-store").json({ hits: InboxService.search(await inboxEntries(request.profile.id), query) });
    } catch (error) { next(error); }
  });
  return router;
}
