// SPDX-License-Identifier: AGPL-3.0-only
import { SECRET_ACCESS_COMMAND } from "../agent-guardrails.js";
import { isListedApart, isUnset, lockOwned, unlockOwned } from "../vault-stay.js";
import { createRouter } from "./router.js";

// One vault per project: the interface reads and writes with the token handed out at unlock;
// an agent may only list, request and inject inside its own project.
const VAULT = "/api/projects/:id/vault";
const NO_PROJECT = "This agent is not attached to any project: each project has its own Vault.";

export const vaultToken = (request) => request.headers["x-noyau-vault"];
export const vaultScope = (projectId) => `project-${projectId}`;

// The person was told that the oldest kept files leave, and agreed.
const dropOldest = (request) => ({ dropOldest: request.body?.dropOldestFiles === true || request.query?.dropOldestFiles === "1" });

function vaultRoute(work) {
  return async (request, response, next) => {
    if (request.apiTokenId) return response.status(403).json({ error: "Le coffre n'est pas accessible avec un jeton API." });
    try {
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      // Native clients treat any 401 as an expired session: a missing file password is 422 with a code instead.
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(typeof error.code === "string" && /^[a-z]+$/.test(error.code) ? { code: error.code } : {}), ...(Array.isArray(error.files) ? { files: error.files } : {}) });
      next(error);
    }
  };
}

// Import and export handle whole password databases: unexpected errors are reported by name only, never with
// a message or stack that could quote file content.
function transferRoute(work) {
  return vaultRoute(async (request) => {
    try { return await work(request); }
    catch (error) {
      if (error.statusCode) throw error;
      console.error(`[vault-transfer] ${request.method} ${request.route?.path || ""} failed: ${error?.name || "Error"}`);
      throw Object.assign(new Error("The vault import or export failed."), { statusCode: 500 });
    }
  });
}

export function vaultRoutes({ vault, transfer = null, backup = null, passkeys = null, relyingParty = null, ownerAccess, secretsProtected = () => false, waiting = null }) {
  const router = createRouter();
  const ownedScope = (request) => vaultScope(ownerAccess.requireOwner(request));
  // Opening a vault, and for how long, is a person's act: an agent's own token never reaches it.
  const personScope = (request) => {
    if (request.agentSessionId) throw Object.assign(new Error("Only the owner opens or locks a vault."), { statusCode: 403 });
    return ownedScope(request);
  };
  const ownedVaults = (request) => ownerAccess.ownedProjects(request.profile.id).map((project) => ({ scope: vaultScope(project.id), projectId: project.id, name: project.name }));
  const caller = (request) => {
    const { id, meta } = ownerAccess.agentCaller(request);
    ownerAccess.requireKnownAgent(meta);
    const project = ownerAccess.callerProject(request, meta, NO_PROJECT);
    return { id, name: meta.name || id, cwd: meta.cwd, scope: vaultScope(meta.projectId), project: project.name, isProtected: secretsProtected(meta) };
  };

  router.get(`${VAULT}/status`, vaultRoute(async (request) => {
    const scope = ownedScope(request);
    const status = await vault.status(scope, vaultToken(request));
    const apart = [];
    let openCount = 0;
    let vaultCount = 0;
    for (const other of ownedVaults(request)) {
      const stored = await vault.read(other.scope);
      if (!stored) continue;
      vaultCount += 1;
      if (vault.session(other.scope)) openCount += 1;
      if (other.scope !== scope && isListedApart(stored)) apart.push({ projectId: other.projectId, name: other.name, isUnset: isUnset(stored) });
    }
    return { ...status, apart, openCount, vaultCount };
  }));
  router.post(`${VAULT}/setup`, vaultRoute((request) => vault.setup(personScope(request), request.body?.password)));
  router.post(`${VAULT}/unlock`, vaultRoute((request) => {
    const scope = personScope(request);
    const { password, stay, isForAll, include } = request.body || {};
    return unlockOwned(vault, ownedVaults(request), scope, password, { stay, isForAll: isForAll === true, include: Array.isArray(include) ? include : [] });
  }));
  // No vault token: locking only takes access away, and must work from a page that was reloaded.
  router.post(`${VAULT}/lock`, vaultRoute((request) => {
    personScope(request);
    return lockOwned(vault, ownedVaults(request));
  }));
  router.post(`${VAULT}/stay`, vaultRoute((request) => vault.updateStay(personScope(request), vaultToken(request), request.body || {})));
  router.post(`${VAULT}/password`, vaultRoute((request) => vault.changePassword(ownedScope(request), vaultToken(request), request.body?.current, request.body?.next)));
  router.get(`${VAULT}/entries`, vaultRoute(async (request) => ({ entries: await vault.entries(ownedScope(request), vaultToken(request)) })));
  router.post(`${VAULT}/entries`, vaultRoute((request) => vault.save(ownedScope(request), vaultToken(request), request.body || {}, dropOldest(request))));
  router.delete(`${VAULT}/entries/:entry`, vaultRoute((request) => vault.remove(ownedScope(request), vaultToken(request), request.params.entry, { permanent: request.query.permanent === "1", ...dropOldest(request) })));
  router.post(`${VAULT}/entries/:entry/exposed/dismiss`, vaultRoute((request) => vault.dismissExposed(ownedScope(request), vaultToken(request), request.params.entry)));
  // Previous values (vault-kept.js): same owner, same unlocked session as the entries; agents have no route to them.
  router.get(`${VAULT}/kept`, vaultRoute((request) => vault.keptValues(ownedScope(request), vaultToken(request))));
  router.post(`${VAULT}/kept/:kept/reveal`, vaultRoute((request) => vault.revealKept(ownedScope(request), vaultToken(request), request.params.kept, String(request.body?.name || ""))));
  router.post(`${VAULT}/kept/:kept/restore`, vaultRoute((request) => {
    const { secret, field, file } = request.body || {};
    return vault.restoreKept(ownedScope(request), vaultToken(request), request.params.kept, { secret, field, file }, dropOldest(request));
  }));
  router.delete(`${VAULT}/entries/:entry/kept`, vaultRoute((request) => vault.forgetKept(ownedScope(request), vaultToken(request), request.params.entry)));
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

  if (transfer) {
    const owned = (request) => { const projectId = ownerAccess.requireOwner(request); return { projectId, scope: vaultScope(projectId), profileId: request.profile?.id || null }; };
    router.get(`${VAULT}/transfer/settings`, vaultRoute(async (request) => {
      const { scope } = owned(request);
      vault.requireUi(scope, vaultToken(request));
      return vault.settings(scope);
    }));
    router.post(`${VAULT}/transfer/settings`, vaultRoute((request) => vault.updateSettings(owned(request).scope, vaultToken(request), request.body || {})));
    router.post(`${VAULT}/import/preview`, transferRoute((request) => {
      const { scope, profileId } = owned(request);
      const body = request.body || {};
      const server = body.source === "bitwarden-server" ? { serverUrl: body.server?.serverUrl, email: body.server?.email, password: body.server?.password, totpCode: body.server?.totpCode } : null;
      return transfer.preview(scope, vaultToken(request), { profileId, data: body.data, password: body.password, keyFile: body.keyFile, source: body.source, server });
    }));
    router.post(`${VAULT}/import/commit`, transferRoute((request) => {
      const { scope, profileId, projectId } = owned(request);
      return transfer.commit(scope, vaultToken(request), { profileId, projectId, importId: String(request.body?.importId || ""), choices: request.body?.choices || {}, ...dropOldest(request) });
    }));
    router.post(`${VAULT}/import/discard`, vaultRoute((request) => transfer.discard(owned(request).scope, String(request.body?.importId || ""))));
    router.post(`${VAULT}/export/passkey-options`, vaultRoute(async (request) => {
      const { scope, profileId } = owned(request);
      vault.requireUi(scope, vaultToken(request));
      if (!passkeys || !profileId) throw Object.assign(new Error("Passkeys are not available here."), { statusCode: 404 });
      return passkeys.authenticationOptions({ profileId, rpID: relyingParty(request).rpID });
    }));
    router.post(`${VAULT}/export`, transferRoute(async (request) => {
      const { scope, profileId, projectId } = owned(request);
      const token = vaultToken(request);
      const reauth = request.body?.reauth || {};
      let reauthenticated = false;
      if (reauth.password) { await vault.checkPassword(scope, token, reauth.password); reauthenticated = true; }
      else if (reauth.passkey && passkeys && profileId) {
        vault.requireUi(scope, token);
        const result = await passkeys.authenticate(reauth.passkey, { origin: relyingParty(request).origin });
        if (result.profileId !== profileId) throw Object.assign(new Error("This passkey belongs to another profile."), { statusCode: 403 });
        reauthenticated = true;
      }
      return transfer.export(scope, token, { profileId, projectId, format: String(request.body?.format || ""), password: request.body?.password, reauthenticated });
    }));
  }

  if (backup) {
    // Each vault is read with its own page token: one vault's token never reads another.
    const withTokens = (request) => ownedVaults(request).map((item) => ({ ...item, token: String(request.body?.tokens?.[item.projectId] || "") }));
    router.get(`${VAULT}/backup`, vaultRoute((request) => { personScope(request); return backup.pendingCount(ownedVaults(request)); }));
    router.post(`${VAULT}/backup/plan`, transferRoute((request) => {
      vault.requireUi(personScope(request), vaultToken(request));
      return backup.plan(withTokens(request), String(request.body?.mode || ""));
    }));
    router.post(`${VAULT}/backup/export`, transferRoute((request) => {
      vault.requireUi(personScope(request), vaultToken(request));
      return backup.export(withTokens(request), { profileId: request.profile.id, mode: String(request.body?.mode || ""), password: request.body?.password });
    }));
    router.post(`${VAULT}/backup/done`, vaultRoute((request) => {
      vault.requireUi(personScope(request), vaultToken(request));
      return backup.done(request.profile.id, String(request.body?.exportId || ""));
    }));
  }

  router.get("/api/vault/names", vaultRoute(async (request) => {
    const agent = caller(request);
    return { project: agent.project, ...await vault.names(agent.scope) };
  }));
  router.post("/api/vault/requests", vaultRoute((request) => {
    const agent = caller(request);
    const names = Array.isArray(request.body?.names) ? request.body.names : [];
    return vault.request(agent.scope, { service: request.body?.service, names, note: request.body?.note, agent: agent.name });
  }));
  // An agent stores a value it already holds (a key from a local secret store, a .env): never read back, never overwrites.
  router.post("/api/vault/secrets", vaultRoute(async (request) => {
    const agent = caller(request);
    const { entry = "", name = "", value = "" } = request.body || {};
    if (typeof value !== "string" || !value.length) throw Object.assign(new Error("Missing value."), { statusCode: 400 });
    if (value.length > 20_000) throw Object.assign(new Error("Value too long (20,000 characters maximum)."), { statusCode: 400 });
    const { entries } = await vault.names(agent.scope);
    const known = (entries || []).find((item) => item.id === entry || item.service.toLowerCase() === String(entry).toLowerCase());
    const saved = await vault.deposit(agent.scope, { service: known?.service || String(entry), values: { [String(name)]: value } }, { agent: agent.name, via: "agent", keepFilled: true });
    return { ...saved, name: String(name) };
  }));
  router.post("/api/vault/inject", vaultRoute((request) => {
    const agent = caller(request);
    // Injecting writes the value where the agent can read it: refused while the project protects its secrets.
    if (agent.isProtected) throw Object.assign(new Error(`This project protects its secrets: ask the owner first with ${SECRET_ACCESS_COMMAND}`), { statusCode: 403 });
    const body = request.body;
    return vault.inject(agent.scope, { entry: body?.entry, name: String(body?.name || ""), envKey: body?.key, file: body?.file || ".env", cwd: agent.cwd, agent: agent.name }).catch((error) => {
      if (error.statusCode !== 423 || !waiting) throw error;
      waiting.add(agent.scope, { agentId: agent.id });
      throw Object.assign(new Error("Vault locked. Noyau has asked the founder once and will tell you when it is open: do not ask again."), { statusCode: 423 });
    });
  }));
  return router;
}
