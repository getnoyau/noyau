// SPDX-License-Identifier: AGPL-3.0-only
// /api/computer/tasks: a goal for a computer-control agent (the voice assistant hands them over). The plan, the Stop of
// each action, captchas and approval cards stay in Noyau's own views; this only starts the work and reports its state.
import { createRouter } from "./router.js";

const POLL_MS = 700;
const PING_MS = 25_000;

export function computerTaskRoutes({ tasks, primaryProfileId }) {
  const router = createRouter();
  const isOwner = (request) => !request.agentSessionId && !request.apiTokenId && request.profile?.id === primaryProfileId;
  const guard = (work) => async (request, response, next) => {
    try {
      if (!isOwner(request)) return response.status(403).json({ error: "Only the computer's owner can hand it a goal." });
      return await work(request, response);
    } catch (error) {
      return next(error);
    }
  };
  const viewOf = (request, response) => {
    const view = tasks.view(String(request.params.taskId));
    if (!view) response.status(404).json({ error: "No such task." });
    return view;
  };

  router.post("/api/computer/tasks", guard(async (request, response) => {
    const body = request.body || {};
    response.status(200).json(await tasks.start({ goal: body.goal, source: body.source, projectId: body.projectId || null, mode: body.mode, profileId: request.profile.id }));
  }));
  router.get("/api/computer/tasks/:taskId", guard(async (request, response) => {
    const view = viewOf(request, response);
    if (view) response.json(view);
  }));
  router.post("/api/computer/tasks/:taskId/stop", guard(async (request, response) => {
    if (!tasks.stop(String(request.params.taskId))) return response.status(404).json({ error: "No such task." });
    return response.json({ ok: true });
  }));
  router.get("/api/computer/tasks/:taskId/events", guard(async (request, response) => {
    if (!viewOf(request, response)) return;
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    let last = "";
    const send = () => {
      const view = tasks.view(String(request.params.taskId));
      const text = JSON.stringify(view);
      if (text !== last) { last = text; response.write(`data: ${text}\n\n`); }
    };
    send();
    const poll = setInterval(send, POLL_MS);
    const ping = setInterval(() => response.write(": ping\n\n"), PING_MS);
    request.on("close", () => { clearInterval(poll); clearInterval(ping); });
  }));
  return router;
}
