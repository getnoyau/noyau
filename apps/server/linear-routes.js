// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { humanRequest } from "./git-provider-routes.js";

export function linearRoutes({ accounts }) {
  const router = express.Router();
  router.use((request, response, next) => {
    if (!humanRequest(request)) return response.status(403).json({ error: "Linear: restricted to users, not agents or API tokens." });
    next();
  });

  const wrap = (fn) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await fn(request)); } catch (error) { next(error); }
  };

  router.get("/", wrap((request) => ({ account: accounts.get(request.profile.id) })));
  router.put("/", wrap(async (request) => ({ account: await accounts.connect(request.profile.id, request.body?.apiKey) })));
  router.delete("/", wrap(async (request) => ({ removed: await accounts.remove(request.profile.id) })));
  router.get("/issues", wrap(async (request) => ({
    issues: await accounts.client(request.profile.id).issues({
      teamId: String(request.query?.teamId || ""),
      query: String(request.query?.q || ""),
    }),
  })));
  router.post("/issues", wrap(async (request) => ({
    issue: await accounts.client(request.profile.id).create(request.body || {}),
  })));
  router.patch("/issues/:id", wrap(async (request) => ({
    issue: await accounts.client(request.profile.id).transition(request.params.id, request.body?.stateId),
  })));
  router.post("/issues/:id/comments", wrap(async (request) => ({
    comment: await accounts.client(request.profile.id).comment(request.params.id, request.body?.text),
  })));

  return router;
}
