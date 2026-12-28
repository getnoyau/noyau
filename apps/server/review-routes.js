// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

const refuse = (message, statusCode = 403) => Object.assign(new Error(message), { statusCode });

function handler(work) {
  return async (request, response, next) => {
    try {
      const result = await work(request, response);
      response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  };
}

// Side effects (linked playbook step, message to the agent) never fail the founder's action.
const quietly = (work) => Promise.resolve().then(work).catch(() => {});

// /api/projects/:id/reviews… : reading needs project read access; editing, commenting and deciding are the owner's, from the interface.
// onComment({ profileId, projectId, item, comment }), onDecided({ profileId, projectId, item })
export function reviewRoutes({ reviews, readProject, ownerProject, onComment, onDecided }) {
  const router = express.Router();
  const owner = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw refuse("An API or agent token cannot make decisions in the review queue.");
    return ownerProject(request);
  };
  const R = "/projects/:id/reviews";
  const founderName = (request) => request.profile?.name || "";

  router.get(R, handler((request) => {
    const status = ["pending", "approved", "rejected"].includes(request.query.status) ? request.query.status : undefined;
    return { items: reviews.list(readProject(request), { status, runId: request.query.run ? String(request.query.run) : undefined }) };
  }));
  router.get(`${R}/:item`, handler((request) => reviews.get(readProject(request), request.params.item)));
  router.patch(`${R}/:item`, handler((request) => reviews.edit(owner(request), request.params.item, request.body || {}, founderName(request) || "founder")));
  router.post(`${R}/:item/comments`, handler(async (request, response) => {
    const projectId = owner(request);
    const { item, comment } = await reviews.comment(projectId, request.params.item, request.body?.text, { kind: "founder", name: founderName(request) });
    if (onComment) quietly(() => onComment({ profileId: request.profile?.id, projectId, item, comment }));
    response.status(201);
    return item;
  }));
  router.post(`${R}/:item/decision`, handler(async (request) => {
    const projectId = owner(request);
    const item = await reviews.decide(projectId, request.params.item, request.body?.decision, { note: request.body?.note, name: founderName(request) });
    if (onDecided) await quietly(() => onDecided({ profileId: request.profile?.id, projectId, item }));
    return item;
  }));
  return router;
}

// /api/agent/reviews… : an agent submits to its own project's queue, reads the founder's comments and marks them applied; it never decides.
// linkStep({ projectId, runId, stepId }): puts the linked playbook step in "waiting" and refuses an unknown run or step.
export function agentReviewRoutes({ reviews, callerProject, linkStep, onSubmitted }) {
  const router = express.Router();
  router.get("/", handler((request) => {
    const { projectId } = callerProject(request);
    const items = reviews.list(projectId, { status: request.query.status ? String(request.query.status) : undefined });
    return { items: request.query.item ? items.filter((item) => item.id === request.query.item) : items };
  }));
  router.post("/", handler(async (request) => {
    const { projectId, agentId, name } = callerProject(request);
    const body = request.body || {};
    const target = body.id ? reviews.get(projectId, String(body.id)) : body;
    if (target.status === "approved") throw refuse("Already approved. Submit a new item.", 409);
    if (target.runId && target.stepId && linkStep) await linkStep({ projectId, runId: String(target.runId), stepId: String(target.stepId) });
    const item = await reviews.submit(projectId, body, { agentId, name });
    if (onSubmitted) quietly(() => onSubmitted({ projectId, agentId, item }));
    return item;
  }));
  router.post("/:item/applied", handler((request) => {
    const { projectId } = callerProject(request);
    return reviews.applied(projectId, request.params.item, request.body?.comments);
  }));
  return router;
}
