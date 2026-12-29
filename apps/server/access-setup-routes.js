// SPDX-License-Identifier: AGPL-3.0-only
// "Create it for me" for an API key: the project owner starts, follows and cancels it; the agent it started says when the key is
// in the vault. No route takes or returns a key.
import express from "express";
import { ACCESS_SERVICES, accessService, publicService } from "../../packages/shared/access-services.js";

const refuse = (message, statusCode = 403) => Object.assign(new Error(message), { statusCode });
const handle = (work) => async (request, response, next) => {
  try { response.set("Cache-Control", "no-store").json(await work(request)); }
  catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) }); next(error); }
};

// The handles of the profiles the project's own playbooks proved, where the profile is also the account one signs in to.
function knownAccounts(addresses) {
  const found = {};
  for (const address of addresses) {
    const { hostname, pathname } = URL.parse(address) || {};
    const id = { "instagram.com": "instagram", "x.com": "x" }[hostname?.replace(/^www\./, "")];
    const handle = pathname?.split("/").find(Boolean);
    if (id && handle) found[id] ||= `@${handle.replace(/^@/, "")}`;
  }
  return found;
}

// loginsOf(projectId, origin): the vault logins its agent may type, by name.
// originOf(projectId, profileId, body, serviceId): what asked for the key, checked: a playbook run's access or a plugin's connection.
export function accessSetupRoutes({ setups, ownerProject, canUseVault, browsers, originOf, loginsOf = async () => [], profilesOf = () => [] }) {
  const router = express.Router();
  const P = "/projects/:id/access-setups";
  const owner = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw refuse("Only the project owner creates a key, from Noyau.");
    if (!canUseVault(request.profile.id)) throw refuse("The vault is for administrators or accounts they allow.");
    return ownerProject(request);
  };
  router.get(P, handle(async (request) => {
    const projectId = owner(request);
    const { locked, entries } = await setups.stored(projectId, Object.keys(ACCESS_SERVICES));
    const services = Object.values(ACCESS_SERVICES).map((service) => ({ ...publicService(service), ...(entries[service.id] ? { isStored: true, storedEntry: entries[service.id] } : {}) }));
    return { services, known: knownAccounts(profilesOf(projectId)), setups: setups.list(projectId), browsers: await browsers(request.profile.id, projectId), vaultLocked: locked };
  }));
  router.post(P, handle(async (request) => {
    const projectId = owner(request);
    const { service, browser, founderLanguage, use, confirmed } = request.body || {};
    if (!accessService(service)) throw refuse("Noyau cannot create a key for this service.", 404);
    const origin = originOf(projectId, request.profile.id, request.body, service);
    return { setup: await setups.start(request.profile.id, projectId, service, { origin, browser, founderLanguage, logins: await loginsOf(projectId, origin), use: ["vault", "new"].includes(use) ? use : null, confirmed }) };
  }));
  router.post(`${P}/:setup/check`, handle(async (request) => ({ setup: await setups.check(owner(request), request.params.setup) })));
  router.delete(`${P}/:setup`, handle(async (request) => ({ setup: await setups.cancel(owner(request), request.params.setup) })));
  return router;
}

// /api/agent/access-setups: an agent only reaches the key it was started for. caller(request) -> { projectId, names: [ids of this agent] }.
export function agentAccessSetupRoutes({ setups, caller }) {
  const router = express.Router();
  const own = async (request) => {
    const { projectId, names } = caller(request);
    await setups.settled(projectId);
    const setup = setups.find(projectId, request.params.setup);
    // By the id it was given, even once a later setup replaced it.
    const who = setups.callerOf(projectId, request.params.setup, names);
    if (!who) throw refuse("This key was not asked from you.");
    return { projectId, id: request.params.setup, who, setup };
  };
  const forAgent = ({ id, service, status, error, label, hasScreen, screen, screenOff, account, named, found, matches }) => ({ id, service, status, error, label, ...(hasScreen === false ? { hasScreen, screen, screenOff } : {}), ...(account ? { account, named, found, matches } : {}) });
  router.get("/", handle(async (request) => {
    const { projectId, names } = caller(request);
    await setups.settled(projectId);
    return { setups: setups.list(projectId).filter((setup) => names.includes(setup.agentId)).map(forAgent) };
  }));
  router.post("/:setup/check", handle(async (request) => { const { projectId, id, who } = await own(request); return forAgent(await setups.check(projectId, id, { caller: who })); }));
  router.post("/:setup/resume", handle(async (request) => { const { projectId, id, who } = await own(request); return forAgent(await setups.resume(projectId, id, { caller: who })); }));
  router.post("/:setup/account", handle(async (request) => {
    const { projectId, id, who, setup } = await own(request);
    const { account, found, founderChose } = request.body || {};
    return forAgent(who === "former" ? setups.view(setup) : await setups.report(projectId, id, { account, found, isChosen: founderChose === true }));
  }));
  router.post("/:setup/app", handle(async (request) => {
    const { projectId, id, who, setup } = await own(request);
    return forAgent(who === "former" ? setups.view(setup) : await setups.reportApp(projectId, id, { isLive: request.body?.live === true }));
  }));
  // The agent of a replaced setup cannot end the work of the one that took over.
  router.post("/:setup/fail", handle(async (request) => {
    const { projectId, id, who, setup } = await own(request);
    return forAgent(who === "former" ? setups.view(setup) : await setups.failed(projectId, id, request.body?.reason, { isMissing: request.body?.missing === true }));
  }));
  return router;
}
