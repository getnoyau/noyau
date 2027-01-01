// SPDX-License-Identifier: AGPL-3.0-only
// /api/projects/:id/browser: the project's own Google Chrome. The computer owner's, from the interface only.
import express from "express";
import { ACCOUNT_READERS } from "../comments/account-readers.js";
import { browserAccounts } from "../comments/browser-accounts.js";
import { httpError } from "../http-error.js";
import { isAvailable } from "../project-browser-change.js";

export function projectBrowserRoutes({ browsers, ownerProject, comments, change }) {
  const router = express.Router();
  const P = "/projects/:id/browser";
  const handler = (work) => async (request, response, next) => {
    try {
      if (request.apiTokenId || request.agentSessionId) throw httpError("A project's browser is set up by a person, from Noyau.", 403);
      const projectId = ownerProject(request);
      await work(request, projectId);
      const isCreated = browsers.has(projectId);
      const missing = await change.missing();
      response.set("Cache-Control", "no-store").json({
        available: isAvailable(missing), missing, created: isCreated,
        running: isCreated && (await browsers.running()).has(projectId),
        allPages: isCreated && (await browsers.record(projectId)).allPages === true,
        networks: browserAccounts(comments.state(projectId).networks),
      });
    } catch (error) {
      next(error);
    }
  };
  router.get(P, handler(async () => {}));
  router.post(P, handler((_request, projectId) => change.create(projectId)));
  router.put(P, handler(async (request, projectId) => {
    if (!browsers.has(projectId)) throw httpError("This project has no browser of its own.", 409);
    await browsers.setAllPages(projectId, request.body?.allPages === true);
  }));
  // Opens a site there for the person to sign in: a page Noyau's agents never write in, since none of them opened it.
  router.post(`${P}/open`, handler(async (request, projectId) => {
    const network = String(request.body?.network || "");
    if (network && !ACCOUNT_READERS[network]) throw httpError("Unknown network.", 400);
    await browsers.open(projectId, network ? ACCOUNT_READERS[network].url : "chrome://newtab/");
  }));
  return router;
}
