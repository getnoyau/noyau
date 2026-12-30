// SPDX-License-Identifier: AGPL-3.0-only
import { archiveView } from "../agent-archive-service.js";
import { AiJobs } from "../ai-jobs.js";
import { readAgentConversation } from "../agent-conversation.js";
import { redact } from "../agent-map.js";
import { NextPromptService, heuristicNextPrompt, lastFinalAnswer } from "../next-prompt.js";
import { swallow } from "../observability.js";
import { listPanePids, terminateProcesses } from "../system/process-control.js";
import { processTable, sessionProcesses } from "../system-resources.js";
import { createRouter } from "./router.js";

// Messages handed to the local model to suggest the next prompt.
const NEXT_PROMPT_CONTEXT_MESSAGES = 8;
const CLEARED = { ok: true, message: "Conversation cleared." };

function countLabel(count, one, many = `${one}s`) {
  return `${count} ${count < 2 ? one : many}`;
}

// An agent's conversation and lifetime: fresh context, rewind, clearing, archives and closing.
export function sessionHistoryRoutes({ LLM_PROXY_URL, accessToken, activeProfileIds, agentArchiveService, agentMap, aiFetch, aiJobs, assertLaunchAllowed, assertSessionOwned, assertSessionWritable, handover, missionBrowsers, profileService, screenControl, sessionOwned, sessionReset, store, tmux, unsentDrafts }) {
  const router = createRouter();
  const nextPrompts = new NextPromptService({ url: LLM_PROXY_URL, fetchImpl: aiFetch.suggestions });
  const archivesOf = async (profileId) => (await agentArchiveService.list({ profileId })).map(archiveView);

  // Same agent, empty context: requests, last answer and displayed history all survive.
  router.post("/api/sessions/:id/fresh", async (request, response, next) => {
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      await sessionReset.startFresh(request.params.id, { profile: request.profile });
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // Suggested next prompt: the reply's own offer or next step when it has one, else the model's once it is ready.
  router.get("/api/sessions/:id/next-prompt", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionWritable(request.profile.id, id);
      const current = store.get(id);
      if (!current || current.assistant === "shell" || current.agentState === "working") return response.json({ suggestion: null });
      const { messages = [] } = await readAgentConversation(current, { handover, agentMap, working: false }).catch(() => ({ messages: [] }));
      const answer = lastFinalAnswer(messages);
      if (!answer) return response.json({ suggestion: null });
      const heuristic = heuristicNextPrompt(answer.text);
      const base = { answerAt: answer.at ?? null };
      if (heuristic) return response.json({ ...base, suggestion: heuristic, source: "heuristic" });
      const key = AiJobs.key("next-prompt", id, answer.at, answer.text);
      const known = nextPrompts.cached(key);
      if (known !== undefined) return response.json({ ...base, suggestion: known, source: known ? "ai" : "heuristic" });
      const recent = messages.slice(-NEXT_PROMPT_CONTEXT_MESSAGES).map((message) => ({ direction: message.direction, text: redact(message.text) }));
      const result = await aiJobs.run(key, () => nextPrompts.generate(key, { name: current.name, messages: recent })).catch(() => {
        nextPrompts.remember(key, null);
        return null;
      });
      if (result?.pending) return response.json({ ...base, suggestion: null, source: "heuristic", pending: true });
      response.json({ ...base, suggestion: result, source: result ? "ai" : "heuristic" });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/rewind", async (request, response, next) => {
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      const { status, body } = await sessionReset.rewind(request.params.id, request.body || {});
      // Prune pins whose timestamp is after the rewind cutoff; a refused rewind removes nothing.
      const cutoff = status === 200 ? Date.parse(request.body?.at || "") : NaN;
      const current = store.get(request.params.id);
      if (Number.isFinite(cutoff) && Array.isArray(current?.pinnedMessages) && current.pinnedMessages.length) {
        const kept = current.pinnedMessages.filter((pin) => {
          const ts = typeof pin.at === "number" ? pin.at : Date.parse(pin.at || "");
          return !Number.isFinite(ts) || ts <= cutoff;
        });
        if (kept.length !== current.pinnedMessages.length) await store.set(request.params.id, { ...current, pinnedMessages: kept });
      }
      response.status(status).json(body);
    } catch (error) {
      next(error);
    }
  });

  const clearConversation = async (request, response, next) => {
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      const { restartError } = await sessionReset.clearConversation(request.params.id);
      const current = store.get(request.params.id);
      if (current?.pinnedMessages?.length) await store.set(request.params.id, { ...current, pinnedMessages: [] });
      if (restartError) throw restartError;
      response.json(CLEARED);
    } catch (error) {
      next(error);
    }
  };
  router.post("/api/sessions/:id/clear-conversation", clearConversation);
  router.delete("/api/sessions/:id/conversation", clearConversation);

  router.post("/api/sessions/clear-history", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const password = String(request.body?.password || "");
      if (!password) return response.status(400).json({ error: "A password is required to confirm deletion." });
      if (!profileService.authenticate(password, profileId, accessToken)) return response.status(401).json({ error: "Wrong password for this profile." });
      const result = await sessionReset.clearProfileHistory(profileId, {
        ownsSession: (id) => sessionOwned(profileId, id),
        purgeMachineHistory: () => activeProfileIds().length === 1 && profileService.isAdmin(profileId),
      });
      const summary = [
        countLabel(result.clearedSessions, "session"),
        countLabel(result.purgedArchives, "archive"),
        countLabel(result.purgedProviderFiles, "conversation file"),
      ].join(", ");
      response.json({ ok: true, ...result, message: `Histories cleared: ${summary}.` });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/agents/archives", async (request, response, next) => {
    try {
      response.json({ archives: await archivesOf(request.profile.id), limit: agentArchiveService.maxEntries });
    } catch (error) {
      next(error);
    }
  });

  // Each open device says which agents hold a text it has not sent: those are not archived by themselves.
  router.put("/api/agents/drafts", async (request, response, next) => {
    try {
      await unsentDrafts.report(request.profile.id, request.body?.device, request.body?.agents);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/agents/archives/:id/restore", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const authorize = (archived) => assertLaunchAllowed(profileId, { cwd: archived.cwd, projectId: archived.projectId });
      const session = await agentArchiveService.restore(request.params.id, { tmux, profileId, authorize });
      response.status(201).json({ session, archives: await archivesOf(profileId) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/agents/archives/:id", async (request, response, next) => {
    try {
      const archived = await agentArchiveService.get(request.params.id);
      if (archived && archived.profileId !== request.profile.id) throw new Error("Archived agent not found.");
      await agentArchiveService.remove(request.params.id);
      response.json({ archives: await archivesOf(request.profile.id) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/archive", async (request, response, next) => {
    try {
      assertSessionOwned(request.profile.id, request.params.id);
      const archived = await sessionReset.archive(request.params.id);
      response.json({ archived, archives: await archivesOf(request.profile.id) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/sessions/:id", async (request, response, next) => {
    try {
      const id = request.params.id;
      assertSessionOwned(request.profile.id, id);
      if (store.get(id)?.core) throw new Error("Noyau base agent: cannot be deleted.");
      // "Quit completely": no archive, and everything the agent started (except graphical apps) stops too.
      if (request.query.archive === "0") {
        const { kill } = await sessionProcesses(await processTable(), id, await listPanePids(tmux, id));
        await tmux.kill(id);
        await terminateProcesses(kill);
        await missionBrowsers?.purge(id).catch(swallow("session.mission-browser"));
        await screenControl?.purge(id).catch(swallow("session.screen-control"));
        return response.status(204).end();
      }
      // Closing by hand also goes through the archive: the conversation can always be reopened. No archive, no closing ("Quit completely" still works).
      await sessionReset.archive(id);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });
  return router;
}
