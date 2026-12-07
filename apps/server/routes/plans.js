// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/plans: the owner's plans (UI session). Agents and API tokens neither plan nor dispatch through it.
export function planRoutes({ plans, planEngines, canFullAccess, projectVisible, projectWritable }) {
  const router = express.Router();
  router.use((request, response, next) => (request.apiTokenId || request.agentSessionId ? response.status(403).json({ error: "API tokens and agent tokens cannot manage plans." }) : next()));
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); } catch (error) { next(error); }
  };
  const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
  const checkProject = (profileId, projectId) => {
    if (!projectId) return;
    if (!projectVisible(profileId, projectId)) throw fail("Project not found.", 404);
    if (!projectWritable(profileId, projectId)) throw fail("This project is shared with you as read-only.", 403);
  };
  const checkSchedule = (profileId, schedule) => {
    if (schedule?.autonomous && !canFullAccess(profileId)) throw fail("Your account cannot run agents without supervision.", 403);
  };

  router.get("/", handle(async (request) => ({ plans: plans.list(request.profile.id), engines: await planEngines(request.profile.id), now: Date.now() })));
  router.post("/propose", handle(async (request, response) => {
    const projectId = request.body?.projectId || null;
    checkProject(request.profile.id, projectId);
    response.status(201);
    return { plan: await plans.propose(request.profile.id, { text: request.body?.text, projectId, title: request.body?.title }) };
  }));
  router.patch("/:id", handle(async (request) => {
    if (request.body?.projectId) checkProject(request.profile.id, request.body.projectId);
    checkSchedule(request.profile.id, request.body?.schedule);
    return { plan: await plans.update(request.profile.id, request.params.id, request.body || {}) };
  }));
  router.post("/:id/launch", handle(async (request) => {
    const schedule = request.body?.schedule;
    checkSchedule(request.profile.id, schedule || plans.owned(request.profile.id, request.params.id).schedule);
    return { plan: await plans.launch(request.profile.id, request.params.id, { schedule }) };
  }));
  router.post("/:id/pause", handle(async (request) => ({ plan: await plans.setPaused(request.profile.id, request.params.id, true) })));
  router.post("/:id/resume", handle(async (request) => ({ plan: await plans.setPaused(request.profile.id, request.params.id, false) })));
  router.post("/:id/parts/:partId/retry", handle(async (request) => ({ plan: await plans.retryPart(request.profile.id, request.params.id, request.params.partId, request.body || {}) })));
  router.post("/:id/cancel", handle((request) => plans.cancel(request.profile.id, request.params.id)));
  router.delete("/:id", handle((request) => plans.remove(request.profile.id, request.params.id)));
  return router;
}
