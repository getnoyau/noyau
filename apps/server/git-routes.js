// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { commitAll, diffSource, draftCommit, git, listCommits, listTurns, listWorkspaceFiles, pushBranch, readWorkspaceFile, repoState, stripAgentCredits, writeWorkspaceFile } from "./git-review.js";
import { branchFile, commentPullRequest, createPullRequest, ghRunner, ghStatus, listPullRequests, mergePullRequest, pullRequestAction, pullRequestDetail, pullRequestDiff, pullRequestForBranch, pullRequestListError, pullRequestRepo, setFileViewed, submitReview } from "./git-hosting.js";
import { ghFeedback } from "./git-provider-api.js";
import { buildPrReviewGuide, detectPrStack } from "./pr-review-guide.js";

// PR draft: title and description taken from the branch commits.
export async function prDraft(cwd, commitDraft = null) {
  const state = await repoState(cwd);
  if (!state.repo || !state.base || state.onBase) return { title: commitDraft?.subject || "", body: "" };
  const log = (await git(state.top, ["log", "--no-merges", "--format=%s%x1f%b%x1e", `${state.base}..HEAD`], { allowFail: true })) || "";
  const commits = log.split("\x1e").map((entry) => entry.trim()).filter(Boolean).map((entry) => { const [subject, body] = entry.split("\x1f"); return { subject: subject.trim(), body: stripAgentCredits(body || "") }; });
  if (commitDraft?.subject) commits.unshift({ subject: commitDraft.subject, body: commitDraft.body || "" });
  if (!commits.length) return { title: state.branch.replace(/^[\w-]+\//, "").replace(/[-_]+/g, " "), body: "" };
  const title = commits.length === 1 ? commits[0].subject : commits[commits.length - 1].subject;
  const body = [
    "## Changements",
    ...commits.slice().reverse().map((commit) => `- ${commit.subject}`),
    ...(commits.length === 1 && commits[0].body ? ["", commits[0].body] : []),
  ].join("\n");
  return { title, body };
}

const ok = (response, value) => response.set("Cache-Control", "no-store").json(value);
const fail = (response, next, error) => {
  if (error.conflict) return response.status(409).json({ error: error.message, conflict: true, ...(error.head ? { head: error.head } : {}) });
  if (error.missing) return response.status(501).json({ error: error.message, missing: true, code: "gh-missing" });
  return next(error);
};

export const HOST_GITHUB_REFUSAL = "GitHub uses this machine's gh and git login: administrators only.";
const PROVIDER_REFUSAL = "This project uses its owner's Git account: only they can act on the remote repository.";
const unsupported = () => Object.assign(new Error("Action unavailable for a token-connected repository: perform it on the hosting site."), { statusCode: 501, publicCode: "provider-unsupported" });

// Noyau only pushes agent branches: never the default branch, a usual trunk name, or a branch the host protects.
async function assertPushable(context, branch) {
  const name = String(branch || "");
  if (!name || name === "HEAD") throw Object.assign(new Error("No branch checked out: cannot push."), { statusCode: 400 });
  if (name === context.defaultBranch || ["main", "master", "trunk", "develop", "production"].includes(name)) throw Object.assign(new Error(`Noyau does not push to "${name}": create a working branch.`), { statusCode: 403, publicCode: "protected-branch" });
  if (await context.api.branchProtected(context.repo, name)) throw Object.assign(new Error(`"${name}" is protected on ${context.label}: Noyau only pushes working branches.`), { statusCode: 403, publicCode: "protected-branch" });
}

// hostGitHub(request): may this caller use the machine's gh login and git push credentials? Others (members on a shared
// thread) would act on GitHub as the machine's owner.
// provider(request, current): connected-account context of the session's project, null for the gh path, or { denied } when
// the project is tied to an account the caller may not use.
// prReview: PrReviewService ("Review this PR" in the Guide tab); projectOf(id) gives its settings.
export function gitRoutes({ session, llm = null, links, watcher = null, gh = ghRunner(), snapshot = null, hostGitHub = () => true, provider = async () => null, mergeGate = async () => null, prReview = null, projectOf = () => null }) {
  const router = express.Router();
  let ghCache = null;
  const ghInfo = async () => {
    // A missing sign-in is checked again soon: the person may have just signed in from the PR panel.
    if (!ghCache || Date.now() - ghCache.at > (ghCache.value.authenticated ? 5 * 60_000 : 15_000)) ghCache = { at: Date.now(), value: await ghStatus({ gh }).catch(() => ({ installed: false, authenticated: false })) };
    return ghCache.value;
  };
  // Which GitHub repo gh resolved for a folder: said in the picker so « no pull requests » names where it looked.
  const repoNames = new Map();
  const repoName = async (cwd) => {
    const known = repoNames.get(cwd);
    if (known && Date.now() - known.at < 10 * 60_000) return known.value;
    const value = await pullRequestRepo(cwd, { gh });
    if (repoNames.size > 200) repoNames.clear();
    repoNames.set(cwd, { at: Date.now(), value });
    return value;
  };
  const handle = (action) => async (request, response, next) => {
    try { const current = session(request); ok(response, await action({ request, cwd: current.cwd, id: request.params.id, current })); }
    catch (error) { fail(response, next, error); }
  };
  // Remote actions: the connected account when the project has one (owner only), otherwise the machine's gh (admins only).
  const remote = (action, onProvider = null) => async (request, response, next) => {
    try {
      const current = session(request);
      const context = await provider(request, current);
      if (context?.denied) return response.status(403).json({ error: context.message || PROVIDER_REFUSAL, code: "provider-owner" });
      if (context) {
        if (!onProvider) throw unsupported();
        return ok(response, await onProvider({ request, cwd: current.cwd, id: request.params.id, current, context }));
      }
      if (!hostGitHub(request)) return response.status(403).json({ error: HOST_GITHUB_REFUSAL, code: "host-github" });
      ok(response, await action({ request, cwd: current.cwd, id: request.params.id, current }));
    } catch (error) { fail(response, next, error); }
  };
  // A project requiring the second-model review refuses the merge until the review approved the task.
  const gated = (action) => async (args) => {
    const refusal = await mergeGate({ sessionId: args.id, prNumber: Number(args.request.params.pr) });
    if (refusal) throw Object.assign(new Error(refusal), { conflict: true });
    return action(args);
  };
  const providerInfo = (context) => ({ kind: context.kind, label: context.label, repo: context.repo, defaultBranch: context.defaultBranch, webUrl: context.webUrl, login: context.login });
  const autoLink = async (id, pr) => {
    if (!pr || !links) return;
    const linked = await links.list(id);
    if (!linked.some((item) => item.number === pr.number)) await links.link(id, { number: pr.number, url: pr.url, title: pr.title, state: pr.state });
  };

  router.get("/:id/git/state", handle(async ({ request, cwd, id, current }) => {
    const state = await repoState(cwd);
    if (!state.repo) return state;
    const context = await provider(request, current);
    if (context?.denied) return { ...state, github: { installed: false, authenticated: false, restricted: true }, remoteProvider: { kind: context.kind, label: context.label, restricted: true, message: context.message || PROVIDER_REFUSAL }, branchPr: null, links: links ? await links.list(id) : [] };
    if (context) {
      const onBase = state.onBase || state.branch === context.defaultBranch;
      const branchPr = onBase || state.branch === "HEAD" ? null : await context.api.prForBranch(context.repo, state.branch).catch(() => null);
      await autoLink(id, branchPr);
      return { ...state, onBase, github: { installed: true, authenticated: true, login: context.login, provider: context.kind }, remoteProvider: providerInfo(context), branchPr, links: links ? await links.list(id) : [] };
    }
    if (!hostGitHub(request)) return { ...state, github: { installed: false, authenticated: false, restricted: true }, branchPr: null, links: links ? await links.list(id) : [] };
    const github = await ghInfo();
    let branchPr = null;
    if (github.authenticated && !state.onBase && /github\.com/.test(state.remote || "")) {
      branchPr = await pullRequestForBranch(state.top, state.branch, { gh }).catch(() => null);
      // PR opened by the agent itself (gh pr create): linked to the thread automatically.
      await autoLink(id, branchPr);
    }
    return { ...state, github, branchPr, links: links ? await links.list(id) : [] };
  }));
  router.get("/:id/git/diff", handle(({ request, cwd, id }) => diffSource(cwd, { source: String(request.query.source || "uncommitted"), ref: request.query.ref ? String(request.query.ref) : null, sessionId: id, whitespace: request.query.ws === "1" })));
  router.get("/:id/git/turns", handle(async ({ cwd, id }) => ({ turns: (await listTurns(cwd, id)).map(({ ref: _ref, commit: _commit, ...turn }) => turn) })));
  router.post("/:id/git/turns", handle(async ({ request, id, current }) => {
    if (!snapshot) throw new Error("Snapshots unavailable.");
    return { turn: await snapshot(id, current.cwd, String(request.body?.prompt || "")) };
  }));
  router.get("/:id/git/commits", handle(({ cwd }) => listCommits(cwd)));
  router.get("/:id/git/files", handle(({ cwd }) => listWorkspaceFiles(cwd)));
  router.get("/:id/git/file", handle(({ request, cwd }) => readWorkspaceFile(cwd, String(request.query.path || ""), { ref: request.query.ref ? String(request.query.ref) : null })));
  router.put("/:id/git/file", handle(({ request, cwd }) => writeWorkspaceFile(cwd, String(request.body?.path || ""), request.body?.content, request.body?.version || null)));

  router.post("/:id/git/draft", handle(async ({ cwd }) => {
    const commit = await draftCommit(cwd, { llm });
    return { commit, pr: await prDraft(cwd, commit.files ? commit : null) };
  }));
  // One click: commit (if there are changes), push, then PR if requested; the PR is linked to the thread.
  router.post("/:id/git/ship", handle(async ({ request, cwd, id, current }) => {
    const body = request.body || {};
    const context = body.push || body.pr ? await provider(request, current) : null;
    if (context?.denied) throw Object.assign(new Error(context.message || PROVIDER_REFUSAL), { statusCode: 403, publicCode: "provider-owner" });
    if ((body.push || body.pr) && !context && !hostGitHub(request)) throw Object.assign(new Error(HOST_GITHUB_REFUSAL), { statusCode: 403 });
    const steps = {};
    const state = await repoState(cwd);
    if (!state.repo) throw new Error("This folder is not a git repository.");
    // Checked before committing, so a refused push leaves no half-shipped commit behind.
    if (context) await assertPushable(context, state.branch);
    if (state.dirty) steps.commit = await commitAll(cwd, { subject: body.subject, body: body.body, stripCredits: body.stripCredits !== false });
    else if (!body.push && !body.pr) throw new Error("Nothing to commit.");
    if (context) {
      steps.push = await context.push(state.top, state.branch);
      if (body.pr) {
        const draft = body.stripCredits !== false ? stripAgentCredits(body.pr.body || "") : String(body.pr.body || "");
        const existing = await context.api.prForBranch(context.repo, state.branch).catch(() => null);
        steps.pr = existing ? { number: existing.number, url: existing.url, title: existing.title, created: false } : await context.api.createPr(context.repo, { head: state.branch, base: body.pr.base || context.defaultBranch, title: String(body.pr.title || "").trim() || state.branch, body: draft, draft: Boolean(body.pr.draft) });
        if (links && steps.pr.number) await links.link(id, { number: steps.pr.number, url: steps.pr.url, title: steps.pr.title || body.pr.title, state: "OPEN", watch: Boolean(body.watch) });
      }
      return steps;
    }
    if (body.push || body.pr) steps.push = await pushBranch(cwd);
    if (body.pr) {
      steps.pr = await createPullRequest(cwd, { title: body.pr.title, body: body.pr.body, draft: Boolean(body.pr.draft), base: body.pr.base || null, stripCredits: body.stripCredits !== false }, { gh });
      if (links && steps.pr.number) await links.link(id, { number: steps.pr.number, url: steps.pr.url, title: steps.pr.title || body.pr.title, state: "OPEN", watch: Boolean(body.watch) });
    }
    return steps;
  }));

  router.get("/:id/git/github", handle(async ({ request, current }) => {
    const context = await provider(request, current);
    if (context?.denied) return { installed: false, authenticated: false, restricted: true };
    if (context) return { installed: true, authenticated: true, login: context.login, provider: context.kind };
    return hostGitHub(request) ? ghInfo() : { installed: false, authenticated: false, restricted: true };
  }));
  router.get("/:id/git/prs", remote(
    async ({ request, cwd }) => {
      const prs = await listPullRequests(cwd, { state: String(request.query.state || "open"), search: String(request.query.q || ""), gh }).catch((error) => { throw pullRequestListError(error); });
      return { prs, repo: await repoName(cwd) };
    },
    async ({ request, context }) => ({ prs: await context.api.listPrs(context.repo, { state: String(request.query.state || "open"), search: String(request.query.q || "") }), repo: context.repo }),
  ));
  router.get("/:id/git/prs/:pr", remote(({ request, cwd }) => pullRequestDetail(cwd, request.params.pr, { gh }), ({ request, context }) => context.api.prDetail(context.repo, request.params.pr)));
  router.get("/:id/git/prs/:pr/diff", remote(({ request, cwd }) => pullRequestDiff(cwd, request.params.pr, { gh }), ({ request, context }) => context.api.prDiff(context.repo, request.params.pr)));
  router.get("/:id/git/prs/:pr/guide", remote(
    async ({ request, cwd }) => {
      const [detail, diff] = await Promise.all([pullRequestDetail(cwd, request.params.pr, { gh }), pullRequestDiff(cwd, request.params.pr, { gh })]);
      return { guide: buildPrReviewGuide({ pr: detail?.pr || detail, files: diff?.files || [] }) };
    },
    async ({ request, context }) => {
      const [detail, diff] = await Promise.all([context.api.prDetail(context.repo, request.params.pr), context.api.prDiff(context.repo, request.params.pr)]);
      return { guide: buildPrReviewGuide({ pr: detail?.pr || detail, files: diff?.files || [] }) };
    },
  ));
  router.get("/:id/git/prs/:pr/stack", remote(
    async ({ request, cwd }) => {
      const listed = await listPullRequests(cwd, { state: "open", gh });
      return { stack: detectPrStack(listed?.prs || [], request.params.pr) };
    },
    async ({ request, context }) => {
      const listed = await context.api.listPrs(context.repo, { state: "open" });
      return { stack: detectPrStack(listed?.prs || [], request.params.pr) };
    },
  ));
  router.post("/:id/git/prs/:pr/merge-stack", remote(
    gated(async ({ request, cwd }) => {
      const listed = await listPullRequests(cwd, { state: "open", gh });
      const stack = detectPrStack(listed?.prs || [], request.params.pr);
      const merged = [];
      for (const item of stack) {
        await mergePullRequest(cwd, item.number, request.body || {}, { gh });
        merged.push(item.number);
      }
      return { ok: true, merged };
    }),
    gated(async ({ request, context }) => {
      const listed = await context.api.listPrs(context.repo, { state: "open" });
      const stack = detectPrStack(listed?.prs || [], request.params.pr);
      const merged = [];
      for (const item of stack) {
        await context.api.mergePr(context.repo, item.number, request.body || {});
        merged.push(item.number);
      }
      return { ok: true, merged };
    }),
  ));
  // "Review this PR": another engine from the caller's accounts posts one review of the current head commit on GitHub.
  const reviewScope = (current, id) => current.projectId || `session-${id}`;
  const reviewView = (scope, number) => ({ review: prReview?.status(scope, number) || null, running: Boolean(prReview?.isRunning(scope, number)) });
  const startReview = (forgeOf) => async ({ request, cwd, id, current, context }) => {
    if (!prReview) throw Object.assign(new Error("Pull request review is unavailable on this server."), { statusCode: 501 });
    const number = Number(request.params.pr);
    if (!Number.isInteger(number) || number <= 0) throw Object.assign(new Error("Invalid PR number."), { statusCode: 400 });
    if (context && context.kind !== "github") throw unsupported();
    const scope = reviewScope(current, id);
    const project = current.projectId ? projectOf(current.projectId) : null;
    const work = prReview.start({ project: project ? { id: current.projectId, ...project } : null, scope, forge: forgeOf({ cwd, context }), number, profileId: request.profile?.id || null, trigger: { via: "button", login: context?.login || null } });
    // A duplicate or an early refusal answers at once; a real review keeps running and the panel polls.
    const early = await Promise.race([work.then((record) => ({ record }), (error) => ({ error })), new Promise((resolve) => { setTimeout(resolve, 1500, null); })]);
    if (early?.error) throw early.error;
    return { ...reviewView(scope, number), ...(early?.record?.duplicate ? { duplicate: true } : {}) };
  };
  router.get("/:id/git/prs/:pr/noyau-review", handle(({ request, id, current }) => reviewView(reviewScope(current, id), Number(request.params.pr))));
  router.post("/:id/git/prs/:pr/noyau-review", remote(
    startReview(({ cwd }) => ({ repo: null, api: {
      prDetail: (_repo, number) => pullRequestDetail(cwd, number, { gh }),
      prDiff: (_repo, number) => pullRequestDiff(cwd, number, { gh }),
      branchFile: (_repo, branch, file) => branchFile(cwd, branch, file, { gh }),
      review: (_repo, number, payload) => submitReview(cwd, number, payload, { gh }),
      comment: (_repo, number, body) => commentPullRequest(cwd, number, body, { gh }),
    } })),
    startReview(({ context }) => ({ repo: context.repo, api: context.api })),
  ));
  // Failed checks and unresolved review threads, for the "send to agent" message composed by the client.
  router.get("/:id/git/prs/:pr/feedback", remote(({ request, cwd }) => ghFeedback(cwd, request.params.pr, { gh }), ({ request, context }) => context.api.feedback(context.repo, request.params.pr)));
  router.post("/:id/git/fetch", remote(() => { throw unsupported(); }, async ({ context, cwd }) => {
    const state = await repoState(cwd);
    if (!state.repo) throw new Error("This folder is not a git repository.");
    return context.fetch(state.top);
  }));
  // Connected accounts: the owner's token acts on the forge (remote() already refused everyone else with 403).
  router.post("/:id/git/prs/:pr/review", remote(({ request, cwd }) => submitReview(cwd, request.params.pr, request.body || {}, { gh }),
    ({ request, context }) => context.api.review(context.repo, request.params.pr, request.body || {})));
  router.post("/:id/git/prs/:pr/comment", remote(({ request, cwd }) => commentPullRequest(cwd, request.params.pr, request.body?.body, { gh }),
    ({ request, context }) => context.api.comment(context.repo, request.params.pr, request.body?.body)));
  router.post("/:id/git/prs/:pr/merge", remote(gated(({ request, cwd }) => mergePullRequest(cwd, request.params.pr, request.body || {}, { gh })),
    gated(({ request, context }) => context.api.merge(context.repo, request.params.pr, request.body || {}))));
  router.post("/:id/git/prs/:pr/viewed", remote(({ request, cwd }) => setFileViewed(cwd, request.params.pr, String(request.body?.path || ""), request.body?.viewed !== false, { gh }),
    ({ request, context }) => context.api.setViewed(context.repo, request.params.pr, String(request.body?.path || ""), request.body?.viewed !== false)));
  router.post("/:id/git/prs/:pr/action", remote(({ request, cwd }) => pullRequestAction(cwd, request.params.pr, String(request.body?.action || ""), request.body?.value, { gh }),
    ({ request, context }) => context.api.action(context.repo, request.params.pr, String(request.body?.action || ""), request.body?.value)));

  // Links are readable by every project member: review bodies and wake keys stay server-side.
  const publicLink = (item) => item && ({ ...item, snapshot: item.snapshot ? { ...item.snapshot, feedback: undefined } : item.snapshot, woken: undefined });
  router.get("/:id/git/links", handle(async ({ id }) => ({ links: links ? (await links.list(id)).map(publicLink) : [] })));
  const linkPr = (lookup, canWatch) => async ({ request, id, ...rest }) => {
    const prNumber = Number(request.body?.number);
    if (!Number.isInteger(prNumber) || prNumber <= 0) throw new Error("Invalid PR number.");
    const known = await lookup({ request, id, ...rest }, prNumber).catch(() => null);
    const entry = await links.link(id, { number: prNumber, url: known?.url || request.body?.url || null, title: known?.title || request.body?.title || "", state: known?.state || "OPEN", watch: canWatch && request.body?.watch });
    if (entry.watch && watcher) await watcher.check(id, entry, null).catch(() => {});
    return { link: publicLink(entry) };
  };
  router.post("/:id/git/links", remote(
    linkPr(({ cwd }, prNumber) => pullRequestDetail(cwd, prNumber, { gh }), true),
    linkPr(({ context }, prNumber) => context.api.prDetail(context.repo, prNumber), true),
  ));
  router.delete("/:id/git/links/:pr", handle(({ request, id }) => links.unlink(id, request.params.pr)));
  // Connected accounts: only the account owner gets here (remote() refuses anyone else); the watcher then polls with their token.
  const setWatch = async ({ request, id }) => {
    const watch = request.body?.watch !== false;
    const entry = await links.update(id, Number(request.params.pr), { watch, stoppedReason: null, commentWakes: 0, failures: 0, rateLimited: 0, nextCheckAt: null, ...(watch ? { snapshot: null } : {}) });
    // First reading right away: it is the baseline, wake-ups start from the next changes.
    if (watch && watcher) await watcher.check(id, entry, null).catch(() => {});
    return { link: publicLink((await links.list(id)).find((item) => item.number === entry.number)) };
  };
  router.post("/:id/git/links/:pr/watch", remote(setWatch, setWatch));
  return router;
}
