// SPDX-License-Identifier: AGPL-3.0-only
// HTTP side of connected Git accounts: the profile's own accounts, repo and branch pickers, clone into a new project, and the
// per-session context the git panel uses to push and open PRs/MRs through the account.
import express from "express";
import { providerError, validBranch, validRepoPath } from "./git-provider-api.js";

export const humanRequest = (request) => Boolean(request.profile?.id) && !request.agentSessionId && !request.apiTokenId;

const noStore = (response, value) => response.set("Cache-Control", "no-store").json(value);

// Agents and API tokens never reach a connected account: it would let them act on the user's repos with the user's token.
function humanOnly(request, _response, next) {
  if (!humanRequest(request)) return next(providerError("Comptes Git : réservé à l'utilisateur, pas aux agents ni aux jetons d'API.", 403));
  next();
}

export function gitAccountRoutes({ accounts, cloneProject }) {
  const router = express.Router();
  router.use(humanOnly);
  const wrap = (action) => async (request, response, next) => {
    try { noStore(response, await action(request, response)); } catch (error) { next(error); }
  };

  router.get("/", wrap((request) => ({ accounts: accounts.list(request.profile.id), allowPrivate: Boolean(accounts.allowPrivate()) })));
  router.post("/", wrap(async (request, response) => {
    const account = await accounts.add(request.profile.id, { provider: request.body?.provider, token: request.body?.token, baseUrl: request.body?.baseUrl });
    response.status(201);
    return { account };
  }));
  router.delete("/:accountId", wrap(async (request) => ({ removed: (await accounts.remove(request.profile.id, String(request.params.accountId))).id })));
  router.get("/:accountId/repos", wrap(async (request) => {
    const { api } = accounts.client(request.profile.id, String(request.params.accountId));
    return api.repos({ page: Number(request.query.page) || 1, search: String(request.query.q || "") });
  }));
  router.get("/:accountId/branches", wrap(async (request) => {
    const { account, api } = accounts.client(request.profile.id, String(request.params.accountId));
    return api.branches(validRepoPath(account.provider, request.query.repo), { search: String(request.query.q || "") });
  }));
  router.post("/:accountId/clone", wrap(async (request, response) => {
    const { account, token, api } = accounts.client(request.profile.id, String(request.params.accountId));
    const info = await api.repo(validRepoPath(account.provider, request.body?.repo));
    const branch = validBranch(request.body?.branch || info.defaultBranch);
    const name = String(request.body?.name || info.name || "").trim().slice(0, 80) || info.name;
    const project = await cloneProject({ request, account, token, info, branch, name });
    response.status(201);
    return { project };
  }));
  return router;
}

// A reconnected account (new id) for the same server still serves the project.
function accountFor(own, link) {
  return own.find((item) => item.id === link.accountId)
    || own.find((item) => item.provider === link.provider && item.host === link.host && item.login === link.login)
    || own.find((item) => item.provider === link.provider && item.host === link.host);
}

/**
 * Resolver for the PR watcher, which runs without a request: the project's account, used on behalf of its owner (the only
 * one allowed to turn watching on for it). { denied } once that account is disconnected; null for projects on the gh path.
 */
export function providerWatchResolver({ accounts, projectOf, sessionOf }) {
  return async (sessionId) => {
    const session = sessionOf(sessionId);
    const link = session?.projectId ? projectOf(session.projectId)?.gitRemote : null;
    if (!link) return null;
    const account = link.profileId ? accountFor(accounts.list(link.profileId), link) : null;
    if (!account) return { denied: true };
    const { api } = accounts.client(link.profileId, account.id);
    return { kind: link.provider, repo: link.repo, login: account.login, api };
  };
}

/**
 * Resolver for gitRoutes: the connected-account context of a session's project.
 * Only the account's owner, in a human request, gets one; anyone else on the project gets { denied } instead of the host gh path.
 */
export function providerContextResolver({ accounts, remote, projectOf, sameRepo }) {
  return async (request, current) => {
    const project = current?.projectId ? projectOf(current.projectId) : null;
    const link = project?.gitRemote;
    if (!link) return null;
    const base = { kind: link.provider, label: link.provider === "gitlab" ? "GitLab" : "GitHub" };
    if (!humanRequest(request) || link.profileId !== request.profile.id) return { ...base, denied: true };
    const account = accountFor(accounts.list(request.profile.id), link);
    if (!account) return { ...base, denied: true, message: `Compte ${base.label} déconnecté : reconnecte-le dans Réglages › Dépôts Git.` };
    const { token, api } = accounts.client(request.profile.id, account.id);
    const checkTop = async (top) => {
      if (!(await sameRepo(top, project))) throw providerError("Ce dossier n'est pas un clone du dépôt de ce projet.", 403);
      return top;
    };
    const transfer = { projectId: current.projectId, provider: link.provider, cloneUrl: link.cloneUrl, token };
    return {
      ...base, repo: link.repo, defaultBranch: link.defaultBranch, webUrl: link.webUrl, login: account.login, api,
      push: async (top, branch) => remote.push({ ...transfer, top: await checkTop(top), branch }),
      fetch: async (top) => remote.fetch({ ...transfer, top: await checkTop(top) }),
    };
  };
}
