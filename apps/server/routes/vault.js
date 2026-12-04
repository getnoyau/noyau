// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";

// One vault per project: the interface reads and writes with the token handed out at unlock;
// an agent may only list, request and inject inside its own project.
const VAULT = "/api/projects/:id/vault";
const NO_PROJECT = "This agent is not attached to any project: each project has its own Vault.";

export const vaultToken = (request) => request.headers["x-noyau-vault"];
export const vaultScope = (projectId) => `project-${projectId}`;

function vaultRoute(work) {
  return async (request, response, next) => {
    if (request.apiTokenId) return response.status(403).json({ error: "Le coffre n'est pas accessible avec un jeton API." });
    try {
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  };
}

export function vaultRoutes({ vault, ownerAccess }) {
  const router = createRouter();
  const ownedScope = (request) => vaultScope(ownerAccess.requireOwner(request));
  const caller = (request) => {
    const { id, meta } = ownerAccess.agentCaller(request);
    ownerAccess.requireKnownAgent(meta);
    const project = ownerAccess.callerProject(request, meta, NO_PROJECT);
    return { name: meta.name || id, cwd: meta.cwd, scope: vaultScope(meta.projectId), project: project.name };
  };

  router.get(`${VAULT}/status`, vaultRoute((request) => vault.status(ownedScope(request), vaultToken(request))));
  router.post(`${VAULT}/setup`, vaultRoute((request) => vault.setup(ownedScope(request), request.body?.password)));
  router.post(`${VAULT}/unlock`, vaultRoute((request) => vault.unlock(ownedScope(request), request.body?.password)));
  router.post(`${VAULT}/lock`, vaultRoute(async (request) => {
    const scope = ownedScope(request);
    vault.requireUi(scope, vaultToken(request));
    vault.lock(scope);
    await vault.log(scope, { action: "lock", actor: "fondateur" });
    return { ok: true };
  }));
  router.post(`${VAULT}/password`, vaultRoute((request) => vault.changePassword(ownedScope(request), vaultToken(request), request.body?.current, request.body?.next)));
  router.get(`${VAULT}/entries`, vaultRoute(async (request) => ({ entries: await vault.entries(ownedScope(request), vaultToken(request)) })));
  router.post(`${VAULT}/entries`, vaultRoute((request) => vault.save(ownedScope(request), vaultToken(request), request.body || {})));
  router.delete(`${VAULT}/entries/:entry`, vaultRoute((request) => vault.remove(ownedScope(request), vaultToken(request), request.params.entry)));
  router.post(`${VAULT}/entries/:entry/reveal`, vaultRoute((request) => {
    const name = String(request.body?.name || "");
    return vault.reveal(ownedScope(request), vaultToken(request), request.params.entry, name, { action: request.body?.action });
  }));
  router.post(`${VAULT}/entries/:entry/file`, vaultRoute((request) => {
    const name = String(request.body?.name || "");
    return vault.readFile(ownedScope(request), vaultToken(request), request.params.entry, name);
  }));
  router.get(`${VAULT}/log`, vaultRoute(async (request) => {
    const scope = ownedScope(request);
    vault.requireUi(scope, vaultToken(request));
    return { events: await vault.history(scope) };
  }));

  router.get("/api/vault/names", vaultRoute(async (request) => {
    const agent = caller(request);
    return { project: agent.project, ...await vault.names(agent.scope) };
  }));
  router.post("/api/vault/requests", vaultRoute((request) => {
    const agent = caller(request);
    const names = Array.isArray(request.body?.names) ? request.body.names : [];
    return vault.request(agent.scope, { service: request.body?.service, names, note: request.body?.note, agent: agent.name });
  }));
  router.post("/api/vault/inject", vaultRoute((request) => {
    const agent = caller(request);
    const body = request.body;
    return vault.inject(agent.scope, { entry: body?.entry, name: String(body?.name || ""), envKey: body?.key, file: body?.file || ".env", cwd: agent.cwd, agent: agent.name });
  }));
  return router;
}
