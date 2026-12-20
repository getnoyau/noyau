// SPDX-License-Identifier: AGPL-3.0-only
// Plugins for agents: narrow routes of their own (apps/server/agent-route-policy.js), and the decisions only a signed-in person takes.
import { isSignedInPerson } from "../http/signed-in-person.js";
import { createRouter } from "../routes/router.js";

const forbidden = (message, code) => Object.assign(new Error(message), { statusCode: 403, code });

export function agentPluginRoutes({ access, updates, connections, store }) {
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

  router.get("/api/plugins/agent-access", person((_request, profileId) => ({ enabled: access.isEnabled(profileId) })));
  router.put("/api/plugins/agent-access", person((request, profileId) => access.setEnabled(profileId, request.body?.enabled)));
  router.get("/api/plugins/updates", person((_request, profileId) => updates.view(profileId)));
  router.put("/api/plugins/updates", person((request, profileId) => updates.setAutomatic(profileId, request.body?.automatic)));
  router.get("/api/plugin-connections", person((request, profileId) => ({ requests: connections.list(profileId, { sessionId: request.query.session ? String(request.query.session) : null }) })));
  router.post("/api/plugin-connections/:id/allow", person(async (request, profileId) => ({ request: await connections.decide(profileId, request.params.id, true) })));
  router.post("/api/plugin-connections/:id/refuse", person(async (request, profileId) => ({ request: await connections.decide(profileId, request.params.id, false) })));

  router.get("/api/agent/plugins", agent((_request, profileId) => access.list(profileId)));
  router.post("/api/agent/plugins/:id/install", agent((request, profileId, caller) => access.install(profileId, caller, request.params.id)));
  router.post("/api/agent/plugins/:id/update", agent((request, profileId, caller) => access.update(profileId, caller, request.params.id)));
  router.post("/api/agent/plugins/:id/enable", agent((request, profileId, caller) => access.setPluginEnabled(profileId, caller, request.params.id, true)));
  router.post("/api/agent/plugins/:id/disable", agent((request, profileId, caller) => access.setPluginEnabled(profileId, caller, request.params.id, false)));
  router.post("/api/agent/plugins/:id/connect", agent(async (request, profileId, caller) => {
    const { service, entry, secret, project } = request.body || {};
    return { request: await connections.request(profileId, caller, { plugin: request.params.id, service: String(service || ""), entry: String(entry || ""), secret: String(secret || ""), project: project ?? null }) };
  }));
  router.get("/api/agent/plugin-connections/:id", agent(async (request, profileId, caller) => ({ request: await connections.waitAsAgent(profileId, caller.id, request.params.id, request.query.wait) })));
  return router;
}
