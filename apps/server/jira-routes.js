// SPDX-License-Identifier: AGPL-3.0-only
// HTTP side of Jira: the profile's site (connect, disconnect), its projects, and the link between a Noyau project and a Jira one.
// Humans only: agents and API tokens never act with the user's Jira token (they are not in AGENT_ROUTES either).
import express from "express";
import { providerError } from "./git-provider-api.js";
import { humanRequest } from "./git-provider-routes.js";
import { JIRA_ISSUE_KEY, JIRA_PROJECT_KEY } from "./jira-client.js";

const noStore = (response, value) => response.set("Cache-Control", "no-store").json(value);

export function jiraRoutes({ accounts, projectOf, assertOwned, saveBackend, syncProject }) {
  const router = express.Router();
  router.use((request, _response, next) => next(humanRequest(request) ? undefined : providerError("Jira: restricted to users, not agents or API tokens.", 403)));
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
    if (!JIRA_PROJECT_KEY.test(projectKey)) throw providerError("Invalid Jira project key.");
    const { api } = accounts.client(request.profile.id);
    const found = (await api.projects({ search: projectKey })).find((item) => item.key === projectKey);
    if (!found) throw providerError(`Jira project ${projectKey} not found (or the account does not have access).`, 404);
    const backend = { kind: "jira", projectKey, projectName: found.name, profileId: request.profile.id, linkedAt: new Date().toISOString() };
    const project = await saveBackend(id, backend);
    const sync = await syncProject(id).catch((error) => ({ errors: [{ message: error.message }] }));
    return { project, sync };
  }));
  router.delete("/links/:projectId", wrap(async (request) => {
    const { id, project } = owned(request);
    if (project?.taskBackend?.kind !== "jira") throw providerError("This project is not linked to Jira.", 404);
    return { project: await saveBackend(id, null) };
  }));
  router.post("/links/:projectId/sync", wrap(async (request) => {
    const { id, project } = owned(request);
    if (project?.taskBackend?.kind !== "jira") throw providerError("This project is not linked to Jira.", 404);
    return { sync: await syncProject(id) };
  }));

  const issueParam = (request) => {
    const key = String(request.params.issueKey || "").trim().toUpperCase();
    if (!JIRA_ISSUE_KEY.test(key)) throw providerError("Invalid Jira issue key.");
    return key;
  };
  router.get("/issues", wrap(async (request) => ({
    issues: await accounts.client(request.profile.id).api.search({ query: String(request.query.q || ""), max: Number(request.query.limit) || 40 }),
  })));
  router.get("/issues/:issueKey", wrap(async (request) => accounts.client(request.profile.id).api.issueDetail(issueParam(request))));
  router.post("/issues/:issueKey/transition", wrap(async (request) => {
    const key = issueParam(request);
    const transitionId = String(request.body?.transitionId || "").trim();
    if (!transitionId) throw providerError("Missing Jira transition id.");
    const { api } = accounts.client(request.profile.id);
    await api.transition(key, transitionId);
    return api.issueDetail(key);
  }));
  router.post("/issues/:issueKey/comments", wrap(async (request) => {
    const key = issueParam(request);
    const text = String(request.body?.text || "").trim();
    if (!text) throw providerError("Comment cannot be empty.");
    const internal = typeof request.body?.internal === "boolean" ? request.body.internal : undefined;
    const { api } = accounts.client(request.profile.id);
    await api.comment(key, text, { internal });
    return api.issueDetail(key);
  }));
  router.get("/issues/:issueKey/assignees", wrap(async (request) => ({
    assignees: await accounts.client(request.profile.id).api.assignees(issueParam(request), { query: String(request.query.q || "") }),
  })));
  router.put("/issues/:issueKey/assignee", wrap(async (request) => {
    const key = issueParam(request);
    const accountId = request.body?.accountId ? String(request.body.accountId).trim() : null;
    const { api } = accounts.client(request.profile.id);
    await api.assign(key, accountId);
    return api.issueDetail(key);
  }));
  return router;
}
