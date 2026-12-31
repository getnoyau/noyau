// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";
import { oauthCallbackHtml } from "../http/oauth-callback-page.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { requestOrigin } from "../oidc-auth.js";

// Google connectors. A member links their own account and decides; agents and API tokens call tools as that member only.
const forbidden = (message) => Object.assign(new Error(message), { statusCode: 403 });

function route(work) {
  return async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
      next(error);
    }
  };
}

// The calling agent and whose Google account it uses: its own token speaks for its owner; an agent named by
// x-noyau-caller must belong to the signed-in member, except under the machine key, where it uses its owner's account.
export function googleCaller(request, store) {
  if (request.agentSessionId) {
    const meta = store.get(request.agentSessionId);
    return { id: request.agentSessionId, name: meta?.name || request.agentSessionId, profileId: request.profile.id };
  }
  const named = request.headers["x-noyau-caller"];
  if (named) {
    const meta = store.get(String(named));
    const owner = meta?.profileId || null;
    if (!meta || (!request.masterAuthenticated && owner && owner !== request.profile.id)) throw forbidden("This agent does not belong to the signed-in member.");
    return { id: String(named), name: meta.name || String(named), profileId: request.masterAuthenticated && owner ? owner : request.profile.id };
  }
  if (request.apiTokenId) return { id: null, name: request.apiTokenName ? `MCP · ${request.apiTokenName}` : "MCP", profileId: request.profile.id };
  return { id: null, name: null, profileId: request.profile.id };
}

// Linking, preferences and approvals are the member's own decisions: never an agent, a token or the master key.
function requirePerson(request) {
  if (request.apiTokenId || request.agentSessionId || request.headers["x-noyau-caller"] || request.masterAuthenticated) {
    throw forbidden("Only the member, signed in to Noyau, can do this.");
  }
}

// ownedProjects(profileId) -> [{ id, name }]: the only projects a member can choose their mailbox for.
export function googleRoutes({ connect, tools, store, ownedProjects = () => [], originOf = requestOrigin }) {
  const router = createRouter();
  const person = (work) => route((request) => { requirePerson(request); return work(request); });
  const profileOf = (request) => request.profile.id;

  const withProjects = (request, status) => ({ ...status, codeChoices: ownedProjects(profileOf(request)).map(({ id, name }) => ({ id, name })) });
  router.get("/api/google/status", person((request) => withProjects(request, connect.status(profileOf(request)))));
  // Whose sign-in codes agents under "Full autonomy" may have typed (sign-in-codes.js).
  router.put("/api/google/code-projects", person(async (request) => {
    if (!isSignedInPerson(request)) throw forbidden("Only the member, signed in to Noyau, can do this.");
    const owned = new Set(ownedProjects(profileOf(request)).map(({ id }) => id));
    const wanted = Array.isArray(request.body?.projectIds) ? [...new Set(request.body.projectIds.map(String))] : [];
    if (wanted.some((id) => !owned.has(id))) throw forbidden("You can only choose your own projects.");
    return withProjects(request, await connect.setCodeProjects(profileOf(request), wanted));
  }));
  router.put("/api/google/connectors", person((request) => Promise.resolve(connect.setConnectors(profileOf(request), request.body?.connectors)).then((status) => withProjects(request, status))));
  router.post("/api/google/connect", person((request) => connect.startConnect(profileOf(request), originOf(request))));
  router.post("/api/google/connect/finish", person((request) => Promise.resolve(connect.finishPasted(profileOf(request), request.body?.url)).then((status) => withProjects(request, status))));
  router.delete("/api/google/account", person((request) => connect.disconnect(profileOf(request))));
  router.get("/api/google/approvals", person((request) => ({ approvals: tools.list(profileOf(request), { sessionId: request.query.session ? String(request.query.session) : null }) })));
  router.post("/api/google/approvals/:id/approve", person(async (request) => ({ approval: await tools.decide(profileOf(request), request.params.id, true) })));
  router.post("/api/google/approvals/:id/deny", person(async (request) => ({ approval: await tools.decide(profileOf(request), request.params.id, false) })));

  // Agents (scripts/noyau-google.mjs) and MCP clients.
  router.get("/api/google/tools", route((request) => {
    const { profileId } = googleCaller(request, store);
    const status = connect.status(profileId);
    return { connected: Boolean(status.account), email: status.account?.email || null, needsReconnect: Boolean(status.account?.needsReconnect), tools: tools.available(profileId).map(({ name, connector, write, approval, description }) => ({ name, connector, write, approval, description })) };
  }));
  router.post("/api/google/tools/:name", route((request) => {
    const { profileId, ...agent } = googleCaller(request, store);
    return tools.call(profileId, request.params.name, request.body?.arguments ?? {}, { agent: agent.name ? agent : null });
  }));
  router.get("/api/google/calls/:id", route(async (request) => ({ approval: await tools.wait(googleCaller(request, store).profileId, request.params.id, request.query.wait) })));
  return router;
}

// Google sends the browser back here, before any session check: the phone app opens Google in the system browser,
// which holds no Noyau cookie. The single-use state, bound to the member who started, finishes the link.
export function googleCallback({ connect }) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store").type("html");
    const page = (ok, detail) => oauthCallbackHtml({ type: "noyau:google-oauth-done", ok, payload: { message: ok ? "" : detail }, title: ok ? "Google connected" : "Google connection failed", detail });
    if (request.query.error) return response.status(400).send(page(false, `Google: ${String(request.query.error_description || request.query.error)}`));
    try {
      await connect.completeConnect({ state: request.query.state, code: request.query.code });
      response.send(page(true, "Your Google account is linked to Noyau. You can close this window."));
    } catch (error) {
      response.status(error.statusCode || 500).send(page(false, error.message));
    }
  };
}

export function googleAdminRoutes({ connect, audit = null, originOf = requestOrigin }) {
  const router = createRouter();
  router.get("/", route((request) => connect.adminConfig(originOf(request))));
  router.put("/", route(async (request) => {
    const body = request.body || {};
    // The address the administrator configures from becomes the redirect address, unless they set one.
    const redirectOrigin = body.redirectOrigin || (connect.config?.redirectOrigin ? undefined : originOf(request));
    await connect.saveConfig({ clientId: body.clientId, clientSecret: body.clientSecret, clearClientSecret: body.clearClientSecret === true, clientType: body.clientType, testing: body.testing, redirectOrigin });
    const config = connect.adminConfig(originOf(request));
    await audit?.record({ actorId: request.profile?.id || null, action: "google.client.update", targetId: "google", details: { clientId: config.clientId, clientType: config.clientType, redirectOrigin: config.redirectOrigin, testing: config.testing, hasClientSecret: config.hasClientSecret } });
    return config;
  }));
  return router;
}
