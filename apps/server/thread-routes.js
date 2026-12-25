// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { apiTokenScopeAtLeast } from "./api-tokens.js";

// /api/threads: threads driven by the CLI, the MCP and automations.
// A limited API token only launches supervised threads and only drives those; its messages carry their origin.
export function threadRoutes({ threads }) {
  const router = express.Router();
  const full = (request) => !request.apiTokenId || apiTokenScopeAtLeast(request.apiTokenScope, "full");
  const caller = (request) => (request.apiTokenName ? `MCP · ${request.apiTokenName}` : String(request.get("x-noyau-caller-name") || "").slice(0, 80) || null);
  // The CLI outside an agent counts as a person; an agent, a plugin or an outside client does not.
  const byPerson = (request) => !request.apiTokenId && !request.agentSessionId && !request.pluginApiId && !request.get("x-noyau-caller") && [null, "CLI"].includes(caller(request));
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); } catch (error) {
      if (!error.statusCode && /introuvable|not found/i.test(error.message)) error.statusCode = 404;
      next(error);
    }
  };

  router.get("/", handle(async (request) => ({ threads: await threads.list(request.profile.id, { project: request.query.project ? String(request.query.project) : null }) })));
  router.post("/", handle(async (request, response) => {
    const body = request.body || {};
    response.status(201);
    return threads.start(request.profile.id, {
      prompt: body.prompt, project: body.project || null, cwd: body.cwd || null, name: body.name || null,
      assistant: body.assistant || null, model: body.model || null, worktree: body.worktree === true,
      yolo: typeof body.yolo === "boolean" ? body.yolo : null, callerName: caller(request), full: full(request),
    });
  }));
  router.get("/:id", handle((request) => threads.show(request.profile.id, request.params.id, { limit: Number(request.query.limit) || 15 })));
  router.get("/:id/wait", handle((request) => threads.wait(request.profile.id, request.params.id, {
    after: request.query.after === undefined ? null : Number.parseInt(request.query.after, 10),
    timeoutMs: Number(request.query.timeout) * 1000 || 60_000,
  })));
  router.post("/:id/messages", handle((request) => threads.send(request.profile.id, request.params.id, {
    message: request.body?.message, callerName: caller(request), outside: Boolean(request.apiTokenId), full: full(request), byPerson: byPerson(request),
  })));
  router.post("/:id/stop", handle((request) => threads.stop(request.profile.id, request.params.id, { full: full(request) })));
  return router;
}
