// SPDX-License-Identifier: AGPL-3.0-only
// The comment being sent in the person's browser, for the banner of every Noyau window: read, live, and Stop. A person's own, never an agent's.
import express from "express";

const PING_MS = 25_000;
const refuse = () => Object.assign(new Error("Only the person whose computer it is can see or stop this."), { statusCode: 403 });

export function commentActionRoutes({ notices, mayComment }) {
  const router = express.Router();
  const profileOf = (request) => {
    if (request.apiTokenId || request.agentSessionId || request.pluginApiId || !request.profile?.id) throw refuse();
    return request.profile.id;
  };
  const handle = (work) => async (request, response, next) => {
    try {
      const result = await work(profileOf(request), request, response);
      if (result !== undefined) response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      if (!error.statusCode) return next(error);
      response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  };
  // mayComment false: nothing sends alone in this profile, so the page asks rarely.
  router.get("/", handle((profileId) => ({ active: notices.active(profileId), mayComment: Boolean(mayComment(profileId)) })));
  router.post("/:cardId/stop", handle((profileId, request) => notices.stop(profileId, request.params.cardId)));
  router.get("/stream", handle((profileId, request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const leave = notices.subscribe(profileId, (active) => response.write(`event: state\ndata: ${JSON.stringify({ active })}\n\n`));
    const beat = setInterval(() => response.write(": ping\n\n"), PING_MS);
    request.on("close", () => { clearInterval(beat); leave(); });
  }));
  return router;
}
