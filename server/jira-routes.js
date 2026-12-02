// SPDX-License-Identifier: AGPL-3.0-only
// HTTP side of Jira: the profile's site (connect, disconnect), its projects, and the link between a Noyau project and a Jira one.
// Humans only: agents and API tokens never act with the user's Jira token (they are not in AGENT_ROUTES either).
import express from "express";
import { providerError } from "./git-provider-api.js";
import { humanRequest } from "./git-provider-routes.js";
import { JIRA_PROJECT_KEY } from "./jira-client.js";

const noStore = (response, value) => response.set("Cache-Control", "no-store").json(value);

export function jiraRoutes({ accounts, projectOf, assertOwned, saveBackend, syncProject }) {
  const router = express.Router();
  router.use((request, _response, next) => next(humanRequest(request) ? undefined : providerError("Jira : réservé à l'utilisateur, pas aux agents ni aux jetons d'API.", 403)));
  const wrap = (action) => async (request, response, next) => {
    try { noStore(response, await action(request, response)); } catch (error) { next(error); }
  };
  const owned = (request) => {
    const id = String(request.params.projectId);
    assertOwned(request.profile.id, id);
    return { id, project: projectOf(id) };
  };

  router.get("/", wrap((request) => ({ account: accounts.get(request.profile.id), allowPrivate: Boolean(accounts.allowPrivate()) })));
  router.put("/", wrap(async (request) => ({ account: await accounts.set(request.profile.id, { baseUrl: request.body?.baseUrl, email: request.body?.email, token: request.body?.token }) })));
  router.delete("/", wrap(async (request) => ({ removed: (await accounts.remove(request.profile.id)).id })));
  router.get("/projects", wrap(async (request) => ({ projects: await accounts.client(request.profile.id).api.projects({ search: String(request.query.q || "") }) })));

  // Link: the project's tasks now mirror the Jira project. The first sync runs right away.
  router.put("/links/:projectId", wrap(async (request) => {
    const { id } = owned(request);
    const projectKey = String(request.body?.projectKey || "").trim().toUpperCase();
    if (!JIRA_PROJECT_KEY.test(projectKey)) throw providerError("Clé de projet Jira invalide.");
    const { api } = accounts.client(request.profile.id);
    const found = (await api.projects({ search: projectKey })).find((item) => item.key === projectKey);
    if (!found) throw providerError(`Projet Jira ${projectKey} introuvable (ou le compte n'y a pas accès).`, 404);
    const backend = { kind: "jira", projectKey, projectName: found.name, profileId: request.profile.id, linkedAt: new Date().toISOString() };
    const project = await saveBackend(id, backend);
    const sync = await syncProject(id).catch((error) => ({ errors: [{ message: error.message }] }));
    return { project, sync };
  }));
  router.delete("/links/:projectId", wrap(async (request) => {
    const { id, project } = owned(request);
    if (project?.taskBackend?.kind !== "jira") throw providerError("Ce projet n'est pas relié à Jira.", 404);
    return { project: await saveBackend(id, null) };
  }));
  router.post("/links/:projectId/sync", wrap(async (request) => {
    const { id, project } = owned(request);
    if (project?.taskBackend?.kind !== "jira") throw providerError("Ce projet n'est pas relié à Jira.", 404);
    return { sync: await syncProject(id) };
  }));
  return router;
}
