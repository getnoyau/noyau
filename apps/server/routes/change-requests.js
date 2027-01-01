// SPDX-License-Identifier: AGPL-3.0-only
// Changes of settings: an agent asks under /api/agent/changes, and only a person signed in to Noyau answers.
import { isSignedInPerson } from "../http/signed-in-person.js";
import { createRouter } from "./router.js";

const forbidden = (message, code) => Object.assign(new Error(message), { statusCode: 403, code });

export function changeRequestRoutes({ requests, store }) {
  const router = createRouter();
  const route = (work) => async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
      next(error);
    }
  };
  const person = (work) => route((request) => {
    if (!isSignedInPerson(request)) throw forbidden("Only a person signed in to Noyau can do this.", "person-only");
    return work(request, request.profile.id);
  });
  // The agent's own token names it and its owner; the machine key names nobody.
  const agent = (work) => route((request) => {
    if (!request.agentSessionId) throw forbidden("Run this command from a Noyau agent.", "agent-only");
    return work(request, request.profile.id, { id: request.agentSessionId, name: store.get(request.agentSessionId)?.name || request.agentSessionId });
  });

  router.get("/api/change-requests", person((request, profileId) => ({ requests: requests.list(profileId, { sessionId: request.query.session ? String(request.query.session) : null }) })));
  router.post("/api/change-requests/:id/allow", person(async (request, profileId) => ({ request: await requests.decide(profileId, request.params.id, true, { digest: String(request.body?.digest || ""), language: String(request.body?.language || "") }) })));
  router.post("/api/change-requests/:id/refuse", person(async (request, profileId) => ({ request: await requests.decide(profileId, request.params.id, false) })));

  router.get("/api/agent/changes", agent((_request, profileId, caller) => requests.describe(profileId, caller.id)));
  router.post("/api/agent/changes", agent(async (request, profileId, caller) => ({ request: await requests.request(profileId, caller, { kind: request.body?.kind, change: request.body?.change }) })));
  router.get("/api/agent/changes/:id", agent(async (request, profileId, caller) => ({ request: await requests.waitAsAgent(profileId, caller.id, request.params.id, request.query.wait) })));
  return router;
}
