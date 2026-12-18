// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// GitHub and GitLab REST/GraphQL clients for connected accounts. The token only leaves this module in the Authorization header.
import { mergeMessage, patchFiles, reviewPayload, shapePr, summarizeChecks } from "./git-hosting.js";
import { guardedFetch } from "./git-url-guard.js";

export const GITHUB_WEB = "https://github.com";
const GITHUB_API = "https://api.github.com";
// github.com itself, or a GitHub Enterprise Server base URL (already normalized by normalizeServerUrl).
export const isGithubCom = (baseUrl) => !baseUrl || /^https:\/\/(www\.)?github\.com\/?$/i.test(String(baseUrl));
const TIMEOUT_MS = 20_000;
const LOG_TAIL_LINES = 40;
const LOG_TAIL_CHARS = 3000;
const LOG_READ_BYTES = 256 * 1024;
const MAX_FAILED_LOGS = 5;
const REPO_PAGE = 30;

export const providerError = (message, statusCode = 400, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const GITLAB_REPO = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}){1,20}$/;

export function validRepoPath(kind, value) {
  const repo = String(value || "").trim().replace(/\.git$/, "");
  const ok = (kind === "github" ? GITHUB_REPO : GITLAB_REPO).test(repo) && repo.length <= 512 && !repo.split("/").some((part) => part === "." || part === ".." || part.endsWith(".") || part.endsWith(".atom"));
  if (!ok) throw providerError("Invalid repository.");
  return repo;
}

// Same rules as git check-ref-format --branch, kept strict: no option-looking or ref-escaping names.
export function validBranch(value) {
  const branch = String(value || "").trim();
  const ok = branch.length > 0 && branch.length <= 200 && /^[\w./+-]+$/.test(branch) && !branch.startsWith("-") && !branch.startsWith("/") && !branch.endsWith("/")
    && !branch.endsWith(".") && !branch.endsWith(".lock") && !branch.includes("..") && !branch.includes("//") && !branch.split("/").some((part) => part.startsWith("."))
    && branch !== "HEAD";
  if (!ok) throw providerError("Invalid branch name.");
  return branch;
}

const prNumber = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 1e9) throw providerError("Invalid PR number.");
  return parsed;
};

// Last lines of a CI log, without ANSI colors or carriage-return progress bars.
export function tailLog(text, { lines = LOG_TAIL_LINES, chars = LOG_TAIL_CHARS } = {}) {
  const clean = String(text || "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1b\][^\x07]*\x07/g, "")
    .split("\n").map((line) => line.split("\r").filter(Boolean).pop() || "").map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, "").trimEnd());
  while (clean.length && !clean[clean.length - 1]) clean.pop();
  const tail = clean.slice(-lines).join("\n");
  return tail.length > chars ? `…${tail.slice(-chars)}` : tail;
}

// Reads a response body keeping only its last bytes: CI logs can weigh megabytes.
async function readTail(response, maxBytes = LOG_READ_BYTES) {
  if (!response.body?.getReader) return String(await response.text()).slice(-maxBytes);
  const reader = response.body.getReader();
  let chunks = [], size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value)); size += value.length;
    while (size - chunks[0].length >= maxBytes) size -= chunks.shift().length;
  }
  return Buffer.concat(chunks).toString("utf8").slice(-maxBytes);
}

// How long a rate-limited caller should wait: Retry-After, or the reset time GitHub (x-ratelimit-reset) and GitLab (ratelimit-reset) send.
export function retryAfterMs(headers, now = Date.now()) {
  const after = Number(headers?.get?.("retry-after"));
  if (after > 0) return after * 1000;
  const reset = Number(headers?.get?.("x-ratelimit-reset") || headers?.get?.("ratelimit-reset"));
  return reset > 0 ? Math.max(0, reset * 1000 - now) : null;
}

class Http {
  // selfHosted: GitLab or GitHub Enterprise, whose address the user typed; every call re-checks it is not an internal host.
  constructor({ kind, label, apiBase, token, fetchFn, allowPrivate = false, lookup, selfHosted = kind === "gitlab" }) {
    this.kind = kind;
    this.label = label;
    this.apiBase = apiBase;
    this.token = token;
    this.fetchFn = fetchFn;
    this.allowPrivate = allowPrivate;
    this.lookup = lookup;
    this.selfHosted = selfHosted;
  }

  headers(accept) {
    return this.kind === "github"
      ? { authorization: `Bearer ${this.token}`, accept: accept || "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "noyau" }
      : { "private-token": this.token, accept: accept || "application/json", "user-agent": "noyau" };
  }

  /**
   * @param {string} apiPath
   * @param {{ method?: string, body?: any, accept?: string }} [options]
   */
  async send(apiPath, { method = "GET", body, accept } = {}) {
    const url = new URL(`${this.apiBase}${apiPath}`);
    const headers = this.headers(accept);
    if (body !== undefined) headers["content-type"] = "application/json";
    /** @type {RequestInit} */
    const init = { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) };
    try {
      return this.selfHosted ? await guardedFetch(url.href, init, { allowPrivate: this.allowPrivate, lookup: this.lookup, fetchFn: this.fetchFn }) : await (this.fetchFn || fetch)(url.href, init);
    } catch (error) {
      if (error?.statusCode) throw error;
      throw providerError(`${this.label} is currently unreachable.`, 502);
    }
  }

  async failure(response) {
    let message = "";
    try { const data = await response.json(); message = String(data?.message || data?.error || (Array.isArray(data?.errors) ? data.errors.map((item) => item?.message || item).join(", ") : "") || ""); } catch {}
    message = message.replace(/[\r\n]+/g, " ").slice(0, 200);
    const status = response.status;
    if (status === 401) return providerError(`Token rejected by ${this.label}: it is expired, revoked, or miscopied.`, 400, { publicCode: "git-token-rejected" });
    // GitHub's secondary limits answer 403 with Retry-After.
    if (status === 429 || (status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.get("retry-after")))) return providerError(`${this.label} rate limit reached: try again in a few minutes.`, 429, { rateLimited: true, retryAfterMs: retryAfterMs(response.headers) });
    if (status === 403) return providerError(`${this.label} refused access: the token lacks the required permission.${message ? ` (${message})` : ""}`, 403);
    if (status === 404) return providerError(`Not found on ${this.label} (or the token does not have access).`, 404);
    if ([400, 405, 406, 409, 422].includes(status)) return providerError(`${this.label} rejected the request${message ? `: ${message}` : "."}`, 400, { httpStatus: status });
    if (status >= 300 && status < 400) return providerError(`${this.label} responded with a redirect, refused for security.`, 502);
    return providerError(`${this.label} responded with ${status}.`, 502);
  }

  async json(apiPath, options = {}) {
    const response = await this.send(apiPath, options);
    if (!response.ok) throw await this.failure(response);
    if (response.status === 204) return { data: null, headers: response.headers };
    // Some write endpoints (re-running jobs, approvals) answer 201/202 with an empty body.
    const text = await response.text();
    return { data: text.trim() ? JSON.parse(text) : null, headers: response.headers };
  }

  async get(apiPath, options) { return (await this.json(apiPath, options)).data; }

  async text(apiPath, options) {
    const response = await this.send(apiPath, options);
    if (!response.ok) throw await this.failure(response);
    return response.text();
  }

  // CI log: GitHub answers with a redirect to short-lived storage, fetched without the token.
  async logTail(apiPath) {
    const response = await this.send(apiPath, { accept: "text/plain, */*" });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || !/^https:\/\//.test(location)) return "";
      const blob = await guardedFetch(location, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }, { allowPrivate: this.selfHosted && this.allowPrivate, lookup: this.lookup, fetchFn: this.fetchFn }).catch(() => null);
      return blob?.ok ? tailLog(await readTail(blob)) : "";
    }
    if (!response.ok) return "";
    return tailLog(await readTail(response));
  }
}

// Watch snapshots are stored with the link: long comment bodies are cut.
const snapshotBody = (text) => String(text || "").slice(0, 2000);

const unsupportedAction = (message) => providerError(message, 501, { publicCode: "provider-unsupported" });
const headMoved = (head) => providerError("New commits arrived since your review: reload the PR before merging.", 409, { conflict: true, head });
const notOpen = () => providerError("This pull request is no longer open.", 400);
const MERGE_METHODS = ["squash", "merge", "rebase"];
const reviewerNames = (value) => {
  const list = String(value || "").split(/[\s,]+/).map((name) => name.replace(/^@/, "")).filter((name) => /^[\w.-]+(\/[\w.-]+)?$/.test(name)).slice(0, 20);
  if (!list.length) throw providerError("Indique au moins un relecteur.");
  return list;
};
const commentText = (body) => {
  const text = String(body || "").trim();
  if (!text) throw providerError("Commentaire vide.");
  return text.slice(0, 60000);
};

const matchQuery = (query) => {
  const needle = String(query || "").trim().toLowerCase().replace(/^#/, "");
  return (pr) => !needle || String(pr.number) === needle || String(pr.title || "").toLowerCase().includes(needle) || String(pr.author || "").toLowerCase().includes(needle) || String(pr.head || "").toLowerCase().includes(needle);
};

// --- GitHub ---------------------------------------------------------------------------------------------------------

const CHECK_FIELDS = "commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion detailsUrl databaseId checkSuite{workflowRun{workflow{name}}}} ... on StatusContext{context state targetUrl}}}}}}}";
const PR_FIELDS = `number title url state isDraft headRefName baseRefName headRefOid updatedAt createdAt author{login} reviewDecision mergeable additions deletions labels(first:20){nodes{name}} ${CHECK_FIELDS}`;
const THREAD_FIELDS = "reviewThreads(first:100){nodes{isResolved isOutdated path line originalLine comments(first:20){nodes{author{login} body url createdAt}}}}";

function githubRollup(node) {
  return (node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes || []).map((item) => (item.__typename === "StatusContext"
    ? { context: item.context, state: item.state, targetUrl: item.targetUrl }
    : { name: item.name, status: item.status, conclusion: item.conclusion, detailsUrl: item.detailsUrl, workflowName: item.checkSuite?.workflowRun?.workflow?.name || null, databaseId: item.databaseId || null }));
}

const FEEDBACK_FIELDS = `number title url headRefName baseRefName ${CHECK_FIELDS} ${THREAD_FIELDS} reviews(last:30){nodes{author{login} state body}}`;

// Failed checks with the tail of their Actions log, unresolved review threads and change requests, from one GraphQL PR node.
async function githubFeedback(raw, logOf) {
  const rollup = githubRollup(raw);
  const checks = summarizeChecks(rollup);
  const failed = [];
  for (const [index, item] of checks.items.entries()) {
    if (item.state !== "failed") continue;
    const source = rollup[index];
    const jobId = Number(source.databaseId);
    const log = failed.length < MAX_FAILED_LOGS && jobId && /\/actions\/runs\//.test(source.detailsUrl || "") ? await logOf(jobId).catch(() => "") : "";
    failed.push({ name: item.name, workflow: item.workflow, url: item.url, log });
  }
  const threads = (raw.reviewThreads?.nodes || []).filter((thread) => !thread.isResolved).map((thread) => ({
    path: thread.path, line: thread.line ?? thread.originalLine ?? null, outdated: Boolean(thread.isOutdated),
    comments: (thread.comments?.nodes || []).map((comment) => ({ author: comment.author?.login || null, body: comment.body || "", url: comment.url || null })),
  }));
  const changesRequested = (raw.reviews?.nodes || []).filter((review) => review.state === "CHANGES_REQUESTED" && review.body?.trim()).map((review) => ({ author: review.author?.login || null, body: review.body }));
  return { provider: "github", number: raw.number, title: raw.title, url: raw.url, head: raw.headRefName, base: raw.baseRefName, checks: { state: checks.state, total: checks.total, failed }, threads, changesRequested };
}

// Same feedback through the machine's gh login, for projects without a connected account.
export async function ghFeedback(cwd, pr, { gh }) {
  const id = prNumber(pr);
  const repo = JSON.parse(await gh(cwd, ["repo", "view", "--json", "owner,name"]) || "{}");
  const owner = repo.owner?.login, name = repo.name;
  if (!owner || !name) throw providerError("GitHub repository not found.", 404);
  const query = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){${FEEDBACK_FIELDS}}}}`;
  const out = JSON.parse(await gh(cwd, ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${id}`], { timeout: 60000 }) || "{}");
  const raw = out?.data?.repository?.pullRequest;
  if (!raw) throw providerError("PR not found.", 404);
  return githubFeedback(raw, async (jobId) => tailLog(String(await gh(cwd, ["api", `repos/${owner}/${name}/actions/jobs/${jobId}/logs`], { timeout: 60000, allowFail: true }) || "").slice(-LOG_READ_BYTES)));
}

const githubPr = (node) => ({ ...shapePr({ ...node, labels: node.labels?.nodes || [], statusCheckRollup: githubRollup(node) }), provider: "github" });
const GITHUB_STATES = { open: ["OPEN"], closed: ["CLOSED"], merged: ["MERGED"], all: ["OPEN", "CLOSED", "MERGED"] };

function githubRepoView(repo) {
  return { path: repo.full_name, name: repo.name, description: repo.description || "", private: Boolean(repo.private), defaultBranch: repo.default_branch || null, webUrl: repo.html_url, updatedAt: repo.pushed_at || repo.updated_at || null };
}

// baseUrl: a GitHub Enterprise Server (REST at <host>/api/v3, GraphQL at <host>/api/graphql); omitted or github.com for github.com.
/** @param {{ baseUrl?: string | null, token?: string, fetchFn?: typeof fetch | null, allowPrivate?: boolean, lookup?: Function }} [options] */
export function githubClient({ baseUrl = null, token, fetchFn = null, allowPrivate = false, lookup } = {}) {
  const enterprise = !isGithubCom(baseUrl);
  const web = enterprise ? String(baseUrl).replace(/\/+$/, "") : GITHUB_WEB;
  const http = enterprise
    ? new Http({ kind: "github", label: "GitHub", apiBase: `${web}/api/v3`, token, fetchFn, allowPrivate, lookup, selfHosted: true })
    : new Http({ kind: "github", label: "GitHub", apiBase: GITHUB_API, token, fetchFn, lookup });
  const graphqlHttp = enterprise ? new Http({ kind: "github", label: "GitHub", apiBase: `${web}/api`, token, fetchFn, allowPrivate, lookup, selfHosted: true }) : http;
  const parts = (repo) => { const [owner, name] = validRepoPath("github", repo).split("/"); return { owner, name, rest: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` }; };
  const graphql = async (query, variables) => {
    const out = await graphqlHttp.get("/graphql", { method: "POST", body: { query, variables } });
    if (out?.errors?.length) {
      const first = out.errors[0];
      throw providerError(first.type === "NOT_FOUND" ? "Not found on GitHub (or the token does not have access)." : `GitHub: ${String(first.message || "error").slice(0, 200)}`, first.type === "NOT_FOUND" ? 404 : 400);
    }
    return out?.data || {};
  };

  return {
    kind: "github",
    label: "GitHub",
    web,
    cloneUrl: (repo) => `${web}/${validRepoPath("github", repo)}.git`,

    async user() {
      const user = await http.get("/user");
      if (!user?.login) throw providerError("Unexpected GitHub response.", 502);
      return { login: String(user.login), name: String(user.name || user.login) };
    },

    // No server-side search on /user/repos: a query filters the first 500 repositories by name.
    async repos({ page = 1, search = "" } = {}) {
      const current = Math.max(1, Math.min(Number(page) || 1, 100));
      const query = String(search || "").trim().toLowerCase().slice(0, 100);
      if (!query) {
        const { data, headers } = await http.json(`/user/repos?per_page=${REPO_PAGE}&page=${current}&sort=updated&affiliation=owner,collaborator,organization_member`);
        return { repos: (data || []).map(githubRepoView), page: current, hasMore: /rel="next"/.test(headers.get("link") || "") };
      }
      const all = [];
      for (let index = 1; index <= 5; index += 1) {
        const { data, headers } = await http.json(`/user/repos?per_page=100&page=${index}&sort=updated&affiliation=owner,collaborator,organization_member`);
        all.push(...(data || []));
        if (!/rel="next"/.test(headers.get("link") || "")) break;
      }
      const found = all.filter((repo) => `${repo.full_name} ${repo.description || ""}`.toLowerCase().includes(query));
      return { repos: found.slice((current - 1) * REPO_PAGE, current * REPO_PAGE).map(githubRepoView), page: current, hasMore: found.length > current * REPO_PAGE };
    },

    async repo(repo) {
      const { rest } = parts(repo);
      const data = await http.get(rest);
      const path = validRepoPath("github", data.full_name);
      return { path, name: data.name, defaultBranch: data.default_branch, webUrl: data.html_url, cloneUrl: `${web}/${path}.git`, private: Boolean(data.private), canPush: data.permissions ? Boolean(data.permissions.push) : null };
    },

    async branches(repo, { search = "" } = {}) {
      const { rest } = parts(repo);
      const [info, list] = await Promise.all([http.get(rest), http.get(`${rest}/branches?per_page=100`)]);
      const query = String(search || "").trim().toLowerCase();
      return { defaultBranch: info.default_branch, branches: (list || []).filter((branch) => !query || branch.name.toLowerCase().includes(query)).map((branch) => ({ name: branch.name, protected: Boolean(branch.protected), default: branch.name === info.default_branch })) };
    },

    // Classic protection on an existing branch, or a ruleset that requires a PR or forbids updates (also covers branches not pushed yet).
    async branchProtected(repo, branch) {
      const { rest } = parts(repo);
      const name = encodeURIComponent(validBranch(branch));
      const existing = await http.get(`${rest}/branches/${name}`).catch((error) => { if (error.statusCode === 404) return null; throw error; });
      if (existing?.protected) return true;
      const rules = await http.get(`${rest}/rules/branches/${name}`).catch(() => []);
      return (Array.isArray(rules) ? rules : []).some((rule) => ["pull_request", "update"].includes(rule?.type));
    },

    async listPrs(repo, { state = "open", search = "" } = {}) {
      const { owner, name } = parts(repo);
      const states = GITHUB_STATES[state] || GITHUB_STATES.open;
      const data = await graphql(`query($owner:String!,$name:String!,$states:[PullRequestState!]){repository(owner:$owner,name:$name){pullRequests(first:50,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${PR_FIELDS}}}}}`, { owner, name, states });
      return (data.repository?.pullRequests?.nodes || []).map(githubPr).filter(matchQuery(search));
    },

    async prForBranch(repo, branch) {
      const { owner, name } = parts(repo);
      const data = await graphql(`query($owner:String!,$name:String!,$head:String!){repository(owner:$owner,name:$name){pullRequests(first:1,headRefName:$head,states:[OPEN],orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${PR_FIELDS}}}}}`, { owner, name, head: validBranch(branch) });
      const node = data.repository?.pullRequests?.nodes?.[0];
      return node ? githubPr(node) : null;
    },

    async prDetail(repo, number) {
      const { owner, name } = parts(repo);
      const fields = `${PR_FIELDS} id body mergeStateStatus changedFiles reviews(last:50){nodes{author{login} state body submittedAt}} latestReviews(last:20){nodes{author{login} state submittedAt}} comments(last:100){nodes{author{login} body createdAt url}} commits(last:100){nodes{commit{oid messageHeadline committedDate authors(first:5){nodes{name user{login}}}}}} files(first:100){nodes{path additions deletions viewerViewedState}} reviewRequests(first:20){nodes{requestedReviewer{... on User{login} ... on Team{slug}}}}`;
      const data = await graphql(`query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed autoMergeAllowed pullRequest(number:$number){${fields}}}}`, { owner, name, number: prNumber(number) });
      const settings = data.repository || {};
      const raw = data.repository?.pullRequest;
      if (!raw) throw providerError("PR not found.", 404);
      // The full commit list replaces the last-commit-only selection used for the CI rollup.
      const checksNode = { commits: { nodes: raw.commits?.nodes?.slice(-1) || [] } };
      const viewer = data.viewer?.login || null;
      const mergeMethods = [settings.squashMergeAllowed !== false && "squash", settings.mergeCommitAllowed !== false && "merge", settings.rebaseMergeAllowed !== false && "rebase"].filter(Boolean);
      return {
        ...shapePr({ ...raw, labels: raw.labels?.nodes || [], statusCheckRollup: githubRollup(checksNode) }),
        provider: "github", body: raw.body || "", nodeId: raw.id || null, viewer,
        // GitHub refuses approving or requesting changes on one's own PR.
        can: { review: true, approve: viewer !== raw.author?.login, requestChanges: viewer !== raw.author?.login, lineComments: true, comment: true, mergeMethods, autoMerge: Boolean(settings.autoMergeAllowed), viewed: true, close: true, draft: true, rerun: true },
        mergeState: raw.mergeStateStatus || null, changedFiles: raw.changedFiles ?? null,
        reviews: (raw.reviews?.nodes || []).map((review) => ({ author: review.author?.login, state: review.state, body: review.body, at: review.submittedAt })),
        latestReviews: (raw.latestReviews?.nodes || []).map((review) => ({ author: review.author?.login, state: review.state, at: review.submittedAt })),
        comments: (raw.comments?.nodes || []).map((comment) => ({ author: comment.author?.login, body: comment.body, at: comment.createdAt, url: comment.url })),
        commits: (raw.commits?.nodes || []).map(({ commit }) => ({ hash: commit.oid, short: commit.oid?.slice(0, 7), subject: commit.messageHeadline, date: commit.committedDate, authors: (commit.authors?.nodes || []).map((author) => author.user?.login || author.name).filter(Boolean) })),
        files: (raw.files?.nodes || []).map((file) => ({ path: file.path, added: file.additions, removed: file.deletions, viewed: file.viewerViewedState || "UNVIEWED" })),
        reviewRequests: (raw.reviewRequests?.nodes || []).map((request) => request.requestedReviewer?.login || request.requestedReviewer?.slug).filter(Boolean),
      };
    },

    /** @param {string} repo
     * @param {number} number
     * @param {{ event?: string, body?: string, comments?: any[], commit?: string }} [review]
     */
    async review(repo, number, { event, body, comments, commit } = {}) {
      const { rest } = parts(repo);
      const { kind, body: text, lines } = reviewPayload({ event, body, comments });
      const out = await http.get(`${rest}/pulls/${prNumber(number)}/reviews`, { method: "POST", body: { event: kind, body: text, comments: lines, ...(/^[0-9a-f]{40}$/.test(String(commit || "")) ? { commit_id: commit } : {}) } });
      return { submitted: true, id: out?.id || null, state: out?.state || kind, url: out?.html_url || null };
    },

    async comment(repo, number, body) {
      const { rest } = parts(repo);
      await http.get(`${rest}/issues/${prNumber(number)}/comments`, { method: "POST", body: { body: commentText(body) } });
      return { commented: true };
    },

    // "admin", "maintain", "write", "triage", "read" or "none": who may ask Noyau for a review on this repository.
    async collaboratorPermission(repo, login) {
      const { rest } = parts(repo);
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/.test(String(login || ""))) return "none";
      const out = await http.get(`${rest}/collaborators/${encodeURIComponent(login)}/permission`).catch((error) => { if (error.statusCode === 404) return null; throw error; });
      return String(out?.role_name || out?.permission || "none");
    },

    async reactToComment(repo, commentId, content = "eyes") {
      const { rest } = parts(repo);
      const id = Number(commentId);
      if (!Number.isSafeInteger(id) || id <= 0) return { reacted: false };
      await http.get(`${rest}/issues/comments/${id}/reactions`, { method: "POST", body: { content } });
      return { reacted: true };
    },

    // Same rules as the gh path: refused if the head moved since the review, agent credits stripped from the message.
    async merge(repo, number, { method = "squash", auto = false, deleteBranch = true, expectedHead = null, stripCredits = true } = {}) {
      const { rest } = parts(repo);
      const id = prNumber(number);
      const how = MERGE_METHODS.includes(method) ? method : "squash";
      const pr = await http.get(`${rest}/pulls/${id}`);
      if (pr.state !== "open") throw notOpen();
      const head = pr.head?.sha || null;
      if (expectedHead && head && head !== expectedHead) throw headMoved(head);
      let message = {};
      if (stripCredits && how !== "rebase") {
        const commits = how === "squash" ? await http.get(`${rest}/pulls/${id}/commits?per_page=100`).catch(() => []) : [];
        const source = how === "squash" ? (commits || []).map((item) => item.commit?.message || "").filter(Boolean).join("\n\n") : pr.body || "";
        message = { title: `${pr.title} (#${id})`, body: mergeMessage(source) };
      }
      if (auto) {
        await graphql("mutation($id:ID!,$method:PullRequestMergeMethod!,$head:GitObjectID,$title:String,$body:String){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:$method,expectedHeadOid:$head,commitHeadline:$title,commitBody:$body}){clientMutationId}}",
          { id: pr.node_id, method: how.toUpperCase(), head, title: message.title ?? null, body: message.body ?? null });
        return { merged: false, auto: true, method: how, number: id };
      }
      try {
        await http.get(`${rest}/pulls/${id}/merge`, { method: "PUT", body: { merge_method: how, ...(head ? { sha: head } : {}), ...(message.title ? { commit_title: message.title, commit_message: message.body } : {}) } });
      } catch (error) {
        if (error.httpStatus === 409) throw headMoved(null);
        throw error;
      }
      // Only a branch of this same repository, never its default branch.
      if (deleteBranch && pr.head?.repo?.full_name === pr.base?.repo?.full_name && pr.head?.ref && pr.head.ref !== pr.base?.repo?.default_branch) {
        await http.get(`${rest}/git/refs/heads/${encodeURIComponent(validBranch(pr.head.ref))}`, { method: "DELETE" }).catch(() => null);
      }
      return { merged: true, auto: false, method: how, number: id };
    },

    async setViewed(repo, number, file, viewed) {
      const { owner, name } = parts(repo);
      const path = String(file || "");
      if (!path || path.length > 1000) throw providerError("Invalid file.");
      const data = await graphql("query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id}}}", { owner, name, number: prNumber(number) });
      const id = data.repository?.pullRequest?.id;
      if (!id) throw providerError("PR not found.", 404);
      await graphql(`mutation($id:ID!,$path:String!){${viewed ? "markFileAsViewed" : "unmarkFileAsViewed"}(input:{pullRequestId:$id,path:$path}){clientMutationId}}`, { id, path });
      return { path, viewed: Boolean(viewed) };
    },

    async action(repo, number, action, value) {
      const { rest } = parts(repo);
      const id = prNumber(number);
      if (action === "close" || action === "reopen") await http.get(`${rest}/pulls/${id}`, { method: "PATCH", body: { state: action === "close" ? "closed" : "open" } });
      else if (action === "ready" || action === "draft") {
        const pr = await http.get(`${rest}/pulls/${id}`);
        await graphql(`mutation($id:ID!){${action === "ready" ? "markPullRequestReadyForReview" : "convertPullRequestToDraft"}(input:{pullRequestId:$id}){clientMutationId}}`, { id: pr.node_id });
      } else if (action === "reviewers") {
        const names = reviewerNames(value);
        await http.get(`${rest}/pulls/${id}/requested_reviewers`, { method: "POST", body: { reviewers: names.filter((item) => !item.includes("/")), team_reviewers: names.filter((item) => item.includes("/")).map((item) => item.split("/")[1]) } });
      } else if (action === "rerun") {
        // Failed workflow runs of the PR head, or the one run the UI named.
        let runs = /^\d+$/.test(String(value || "")) ? [Number(value)] : null;
        if (!runs) {
          const pr = await http.get(`${rest}/pulls/${id}`);
          const list = await http.get(`${rest}/actions/runs?head_sha=${encodeURIComponent(pr.head?.sha || "")}&per_page=100`);
          runs = (list?.workflow_runs || []).filter((run) => ["failure", "cancelled", "timed_out", "startup_failure"].includes(run.conclusion)).map((run) => Number(run.id));
        }
        if (!runs.length) throw providerError("No failed CI run to rerun.");
        for (const run of runs.slice(0, 20)) await http.get(`${rest}/actions/runs/${run}/rerun-failed-jobs`, { method: "POST" });
      } else throw providerError("Unknown action.");
      return { ok: true, action };
    },

    // Text of a file at the tip of a branch, or null. The full ref keeps a tag of the same name from answering.
    async branchFile(repo, branch, file) {
      const { rest } = parts(repo);
      return http.text(`${rest}/contents/${encodeURIComponent(file)}?ref=${encodeURIComponent(`refs/heads/${validBranch(branch)}`)}`, { accept: "application/vnd.github.raw+json" })
        .catch((error) => { if (error.statusCode === 404) return null; throw error; });
    },

    async prDiff(repo, number) {
      const { rest } = parts(repo);
      return patchFiles(await http.text(`${rest}/pulls/${prNumber(number)}`, { accept: "application/vnd.github.diff" }));
    },

    async createPr(repo, { head, base, title, body = "", draft = false }) {
      const { rest } = parts(repo);
      const out = await http.get(`${rest}/pulls`, { method: "POST", body: { title: String(title).slice(0, 250), head: validBranch(head), base: validBranch(base), body: String(body || "").slice(0, 60000), draft: Boolean(draft) } });
      return { number: out.number, url: out.html_url, title: out.title, created: true, head, base };
    },

    // Light read for the PR watcher: state, CI, reviews and comments (unresolved line comments included).
    async watchSnapshot(repo, number) {
      const { owner, name } = parts(repo);
      const comment = "id author{login} body createdAt url";
      const data = await graphql(`query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number title url state mergeable headRefOid headRefName baseRefName ${CHECK_FIELDS} reviews(last:50){nodes{id author{login} state body submittedAt url}} comments(last:100){nodes{${comment}}} reviewThreads(last:50){nodes{isResolved comments(last:20){nodes{${comment}}}}}}}}`, { owner, name, number: prNumber(number) });
      const raw = data.repository?.pullRequest;
      if (!raw) throw providerError("PR not found.", 404);
      const note = (item) => ({ kind: "comment", id: item.id || null, author: item.author?.login || null, body: snapshotBody(item.body), at: item.createdAt, url: item.url || null });
      return {
        number: raw.number, title: raw.title, url: raw.url, state: raw.state, mergeable: raw.mergeable || null, head: raw.headRefOid || null, headRef: raw.headRefName, baseRef: raw.baseRefName,
        checks: summarizeChecks(githubRollup(raw)),
        feedback: [
          ...(raw.reviews?.nodes || []).map((review) => ({ kind: "review", id: review.id || null, author: review.author?.login || null, state: review.state, body: snapshotBody(review.body), at: review.submittedAt, url: review.url || null })),
          ...(raw.comments?.nodes || []).map(note),
          ...(raw.reviewThreads?.nodes || []).filter((thread) => !thread.isResolved).flatMap((thread) => (thread.comments?.nodes || []).map(note)),
        ],
      };
    },

    async feedback(repo, number) {
      const { owner, name, rest } = parts(repo);
      const data = await graphql(`query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){${FEEDBACK_FIELDS}}}}`, { owner, name, number: prNumber(number) });
      const raw = data.repository?.pullRequest;
      if (!raw) throw providerError("PR not found.", 404);
      return githubFeedback(raw, (jobId) => http.logTail(`${rest}/actions/jobs/${jobId}/logs`));
    },
  };
}

// --- GitLab ---------------------------------------------------------------------------------------------------------

const GITLAB_STATES = { open: "opened", closed: "closed", merged: "merged", all: "all" };
const MR_STATE = { opened: "OPEN", closed: "CLOSED", locked: "CLOSED", merged: "MERGED" };
const RUNNING = new Set(["created", "pending", "running", "preparing", "waiting_for_resource", "scheduled", "waiting_for_callback"]);

function gitlabCheck(name, status, url, { stage = null, allowFailure = false } = {}) {
  const value = String(status || "");
  if (RUNNING.has(value)) return { name, workflowName: stage, status: "IN_PROGRESS", conclusion: null, detailsUrl: url };
  const conclusion = value === "success" ? "SUCCESS" : value === "failed" ? (allowFailure ? "NEUTRAL" : "FAILURE") : value === "canceled" ? "CANCELLED" : value === "skipped" ? "SKIPPED" : value === "manual" ? "NEUTRAL" : "PENDING";
  return { name, workflowName: stage, status: "COMPLETED", conclusion, detailsUrl: url };
}

const jobChecks = (jobs) => summarizeChecks((jobs || []).map((job) => gitlabCheck(job.name, job.status, job.web_url, { stage: job.stage, allowFailure: job.allow_failure })));
const pipelineChecks = (pipeline) => summarizeChecks(pipeline ? [gitlabCheck("pipeline", pipeline.status, pipeline.web_url)] : []);

function gitlabMr(mr, checks) {
  return {
    provider: "gitlab", number: mr.iid, title: mr.title, url: mr.web_url, state: MR_STATE[mr.state] || "OPEN", draft: Boolean(mr.draft ?? mr.work_in_progress),
    author: mr.author?.username || null, head: mr.source_branch, base: mr.target_branch, headOid: mr.sha || null,
    updatedAt: mr.updated_at, createdAt: mr.created_at, reviewDecision: null,
    mergeable: mr.has_conflicts ? "CONFLICTING" : ["mergeable", "can_be_merged"].includes(mr.detailed_merge_status || mr.merge_status) ? "MERGEABLE" : "UNKNOWN",
    additions: null, deletions: null, labels: (mr.labels || []).map((label) => (typeof label === "string" ? label : label?.name)).filter(Boolean), checks,
  };
}

function gitlabPatch(diffs) {
  return (diffs || []).map((file) => {
    const oldPath = file.old_path || file.new_path, newPath = file.new_path || file.old_path;
    const head = [`diff --git a/${oldPath} b/${newPath}`];
    if (file.new_file) head.push("new file mode 100644");
    if (file.deleted_file) head.push("deleted file mode 100644");
    if (file.renamed_file) head.push(`rename from ${oldPath}`, `rename to ${newPath}`);
    head.push(`--- ${file.new_file ? "/dev/null" : `a/${oldPath}`}`, `+++ ${file.deleted_file ? "/dev/null" : `b/${newPath}`}`);
    return `${head.join("\n")}\n${String(file.diff || "").replace(/\n?$/, "\n")}`;
  }).join("");
}

// squash_option: never, always, default_on, default_off. "merge" then follows the project's own merge method.
const squashMethods = (option) => (option === "never" ? ["merge"] : option === "always" ? ["squash"] : ["squash", "merge"]);

const globMatch = (pattern, value) => new RegExp(`^${String(pattern).split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(value);

function gitlabRepoView(project) {
  return { path: project.path_with_namespace, name: project.name, description: project.description || "", private: project.visibility ? project.visibility !== "public" : null, defaultBranch: project.default_branch || null, webUrl: project.web_url, updatedAt: project.last_activity_at || null };
}

/** @param {{ baseUrl?: string | null, token?: string, fetchFn?: typeof fetch | null, allowPrivate?: boolean, lookup?: Function }} [options] */
export function gitlabClient({ baseUrl, token, fetchFn = null, allowPrivate = false, lookup } = {}) {
  const http = new Http({ kind: "gitlab", label: "GitLab", apiBase: `${baseUrl}/api/v4`, token, fetchFn, allowPrivate, lookup });
  const project = (repo) => `/projects/${encodeURIComponent(validRepoPath("gitlab", repo))}`;
  const mrPath = (repo, number) => `${project(repo)}/merge_requests/${prNumber(number)}`;
  const listAll = async (apiPath) => { const out = await http.get(apiPath); return Array.isArray(out) ? out : []; };
  const jobsOf = (repo, pipeline) => (pipeline?.id ? listAll(`${project(repo)}/pipelines/${Number(pipeline.id)}/jobs?per_page=100`) : Promise.resolve([]));
  // /diffs exists since GitLab 15.7; older servers only have /changes.
  const diffsOf = async (repo, number) => {
    try { return await listAll(`${mrPath(repo, number)}/diffs?per_page=100`); }
    catch (error) { if (error.statusCode !== 404) throw error; return (await http.get(`${mrPath(repo, number)}/changes`))?.changes || []; }
  };

  return {
    kind: "gitlab",
    label: "GitLab",
    web: baseUrl,
    cloneUrl: (repo) => `${baseUrl}/${validRepoPath("gitlab", repo)}.git`,

    async user() {
      const user = await http.get("/user");
      if (!user?.username) throw providerError("Unexpected GitLab response.", 502);
      return { login: String(user.username), name: String(user.name || user.username) };
    },

    async repos({ page = 1, search = "" } = {}) {
      const current = Math.max(1, Math.min(Number(page) || 1, 100));
      const query = String(search || "").trim().slice(0, 100);
      const { data, headers } = await http.json(`/projects?membership=true&simple=true&archived=false&order_by=last_activity_at&per_page=${REPO_PAGE}&page=${current}${query ? `&search=${encodeURIComponent(query)}` : ""}`);
      return { repos: (data || []).map(gitlabRepoView), page: current, hasMore: Boolean(headers.get("x-next-page")) };
    },

    async repo(repo) {
      const data = await http.get(project(repo));
      const path = validRepoPath("gitlab", data.path_with_namespace);
      return { path, name: data.name, id: data.id, defaultBranch: data.default_branch, webUrl: data.web_url, cloneUrl: `${baseUrl}/${path}.git`, private: data.visibility ? data.visibility !== "public" : null, canPush: null };
    },

    async branches(repo, { search = "" } = {}) {
      const query = String(search || "").trim().slice(0, 100);
      const list = await listAll(`${project(repo)}/repository/branches?per_page=100${query ? `&search=${encodeURIComponent(query)}` : ""}`);
      return { defaultBranch: list.find((branch) => branch.default)?.name || null, branches: list.map((branch) => ({ name: branch.name, protected: Boolean(branch.protected), default: Boolean(branch.default) })) };
    },

    // Protected branch rules may be wildcards (release/*): they also cover branches that do not exist yet.
    async branchProtected(repo, branch) {
      const name = validBranch(branch);
      const rules = await listAll(`${project(repo)}/protected_branches?per_page=100`);
      return rules.some((rule) => globMatch(rule.name, name));
    },

    async listPrs(repo, { state = "open", search = "" } = {}) {
      const query = String(search || "").trim().replace(/^[#!]/, "").slice(0, 200);
      const list = await listAll(`${project(repo)}/merge_requests?state=${GITLAB_STATES[state] || "opened"}&order_by=updated_at&per_page=50${query && !/^\d+$/.test(query) ? `&search=${encodeURIComponent(query)}` : ""}`);
      const shown = list.filter((mr) => !/^\d+$/.test(query) || String(mr.iid) === query);
      // MR lists carry no CI status: the latest pipeline of the first twenty is read alongside.
      const pipelines = await Promise.all(shown.slice(0, 20).map((mr) => listAll(`${project(repo)}/merge_requests/${Number(mr.iid)}/pipelines?per_page=1`).then((items) => items[0] || null, () => null)));
      return shown.map((mr, index) => gitlabMr(mr, pipelineChecks(pipelines[index])));
    },

    async prForBranch(repo, branch) {
      const list = await listAll(`${project(repo)}/merge_requests?state=opened&source_branch=${encodeURIComponent(validBranch(branch))}&per_page=1`);
      if (!list[0]) return null;
      const pipeline = await listAll(`${project(repo)}/merge_requests/${Number(list[0].iid)}/pipelines?per_page=1`).then((items) => items[0] || null, () => null);
      return gitlabMr(list[0], pipelineChecks(pipeline));
    },

    async prDetail(repo, number) {
      const mr = await http.get(mrPath(repo, number));
      const [discussions, commits, diffs, jobs, settings, viewer] = await Promise.all([
        listAll(`${mrPath(repo, number)}/discussions?per_page=100`),
        listAll(`${mrPath(repo, number)}/commits?per_page=100`),
        diffsOf(repo, number),
        jobsOf(repo, mr.head_pipeline),
        http.get(project(repo)).catch(() => ({})),
        http.get("/user").catch(() => null),
      ]);
      const files = patchFiles(gitlabPatch(diffs)).files;
      const notes = discussions.flatMap((discussion) => discussion.notes || []).filter((note) => !note.system);
      return {
        ...gitlabMr(mr, mr.head_pipeline ? jobChecks(jobs) : pipelineChecks(null)),
        additions: files.reduce((sum, file) => sum + (file.added || 0), 0), deletions: files.reduce((sum, file) => sum + (file.removed || 0), 0),
        body: mr.description || "", nodeId: null, viewer: viewer?.username || null, mergeState: mr.detailed_merge_status || mr.merge_status || null, changedFiles: files.length,
        // No "request changes" or per-file "viewed" in GitLab's API; the merge commit style is a project setting.
        can: { review: true, approve: true, requestChanges: false, lineComments: Boolean(mr.diff_refs?.head_sha), comment: true, mergeMethods: squashMethods(settings.squash_option), autoMerge: true, viewed: false, close: true, draft: true, rerun: Boolean(mr.head_pipeline?.id) },
        reviews: [], latestReviews: [],
        comments: notes.map((note) => ({ author: note.author?.username, body: note.position ? `\`${note.position.new_path || note.position.old_path}:${note.position.new_line ?? note.position.old_line ?? "?"}\` ${note.body}` : note.body, at: note.created_at, url: `${mr.web_url}#note_${note.id}` })),
        commits: commits.map((commit) => ({ hash: commit.id, short: commit.short_id || commit.id?.slice(0, 7), subject: commit.title, date: commit.committed_date || commit.created_at, authors: [commit.author_name].filter(Boolean) })),
        files: files.map((file) => ({ path: file.path, added: file.added, removed: file.removed, viewed: "UNVIEWED" })),
        reviewRequests: (mr.reviewers || []).map((reviewer) => reviewer.username).filter(Boolean),
      };
    },

    async prDiff(repo, number) {
      return patchFiles(gitlabPatch(await diffsOf(repo, number)));
    },

    /** @param {string} repo
     * @param {number} number
     * @param {{ event?: string, body?: string, comments?: any[], commit?: string }} [review]
     */
    async review(repo, number, { event, body, comments, commit } = {}) {
      const { kind, body: text, lines } = reviewPayload({ event, body, comments });
      if (kind === "REQUEST_CHANGES") throw unsupportedAction("GitLab's API does not support requesting changes. Leave a comment or approve instead.");
      const path = mrPath(repo, number);
      const mr = lines.length || kind === "APPROVE" ? await http.get(path) : null;
      if (lines.length && !mr.diff_refs?.head_sha) throw providerError("MR diff unavailable: inline comments are not possible.");
      for (const line of lines) {
        const side = line.side === "LEFT" ? { old_path: line.path, old_line: line.line } : { new_path: line.path, new_line: line.line };
        const range = line.start_line ? `(lignes ${line.start_line}-${line.line}) ` : "";
        await http.get(`${path}/discussions`, { method: "POST", body: { body: `${range}${line.body}`, position: { position_type: "text", base_sha: mr.diff_refs.base_sha, start_sha: mr.diff_refs.start_sha, head_sha: mr.diff_refs.head_sha, old_path: line.path, new_path: line.path, ...side } } });
      }
      if (text.trim()) await http.get(`${path}/notes`, { method: "POST", body: { body: text } });
      if (kind === "APPROVE") {
        const sha = /^[0-9a-f]{40}$/.test(String(commit || "")) ? commit : null;
        if (sha && mr.sha && sha !== mr.sha) throw headMoved(mr.sha);
        await http.get(`${path}/approve`, { method: "POST", body: sha ? { sha } : {} });
      }
      return { submitted: true, state: kind };
    },

    async comment(repo, number, body) {
      await http.get(`${mrPath(repo, number)}/notes`, { method: "POST", body: { body: commentText(body) } });
      return { commented: true };
    },

    async merge(repo, number, { method = "squash", auto = false, deleteBranch = true, expectedHead = null, stripCredits = true } = {}) {
      const path = mrPath(repo, number);
      const how = MERGE_METHODS.includes(method) ? method : "squash";
      if (how === "rebase") throw unsupportedAction("GitLab uses the project's merge method: choose Squash or Merge.");
      const mr = await http.get(path);
      if (mr.state !== "opened") throw notOpen();
      if (expectedHead && mr.sha && mr.sha !== expectedHead) throw headMoved(mr.sha);
      let squashMessage = null;
      if (how === "squash" && stripCredits) {
        const commits = await listAll(`${path}/commits?per_page=100`).catch(() => []);
        squashMessage = `${mr.title.replace(/^(draft|wip):\s*/i, "")} (!${mr.iid})\n\n${mergeMessage(commits.slice().reverse().map((item) => item.message || item.title || "").filter(Boolean).join("\n\n"))}`.trim();
      }
      const payload = { squash: how === "squash", should_remove_source_branch: Boolean(deleteBranch), ...(mr.sha ? { sha: mr.sha } : {}), ...(squashMessage ? { squash_commit_message: squashMessage } : {}), ...(auto ? { merge_when_pipeline_succeeds: true, auto_merge: true } : {}) };
      try { await http.get(`${path}/merge`, { method: "PUT", body: payload }); }
      catch (error) {
        if (error.httpStatus === 409) throw headMoved(null);
        throw error;
      }
      return { merged: !auto, auto: Boolean(auto), method: how, number: mr.iid };
    },

    async setViewed() {
      throw unsupportedAction("GitLab does not support marking a file as viewed.");
    },

    async action(repo, number, action, value) {
      const path = mrPath(repo, number);
      if (action === "close" || action === "reopen") await http.get(path, { method: "PUT", body: { state_event: action } });
      else if (action === "ready" || action === "draft") {
        const mr = await http.get(path);
        const bare = String(mr.title || "").replace(/^(\[draft\]|\(draft\)|draft:|wip:)\s*/i, "");
        await http.get(path, { method: "PUT", body: { title: action === "draft" ? `Draft: ${bare}` : bare } });
      } else if (action === "reviewers") {
        const names = reviewerNames(value).filter((item) => !item.includes("/"));
        const mr = await http.get(path);
        const ids = new Set((mr.reviewers || []).map((reviewer) => reviewer.id));
        for (const username of names) {
          const found = await listAll(`/users?username=${encodeURIComponent(username)}`);
          if (!found[0]?.id) throw providerError(`GitLab user not found: ${username}.`, 404);
          ids.add(found[0].id);
        }
        await http.get(path, { method: "PUT", body: { reviewer_ids: [...ids] } });
      } else if (action === "rerun") {
        const mr = await http.get(path);
        if (!mr.head_pipeline?.id) throw providerError("No pipeline to rerun.");
        await http.get(`${project(repo)}/pipelines/${Number(mr.head_pipeline.id)}/retry`, { method: "POST" });
      } else throw providerError("Unknown action.");
      return { ok: true, action };
    },

    async createPr(repo, { head, base, title, body = "", draft = false }) {
      const subject = String(title).slice(0, 250);
      const out = await http.get(`${project(repo)}/merge_requests`, { method: "POST", body: { source_branch: validBranch(head), target_branch: validBranch(base), title: draft && !/^draft:/i.test(subject) ? `Draft: ${subject}` : subject, description: String(body || "").slice(0, 60000) } });
      return { number: out.iid, url: out.web_url, title: out.title, created: true, head, base };
    },

    async watchSnapshot(repo, number) {
      const mr = await http.get(mrPath(repo, number));
      const [discussions, jobs] = await Promise.all([listAll(`${mrPath(repo, number)}/discussions?per_page=100`), jobsOf(repo, mr.head_pipeline)]);
      return {
        number: mr.iid, title: mr.title, url: mr.web_url, state: MR_STATE[mr.state] || "OPEN", mergeable: mr.has_conflicts ? "CONFLICTING" : "MERGEABLE", head: mr.sha || null, headRef: mr.source_branch, baseRef: mr.target_branch,
        checks: mr.head_pipeline ? jobChecks(jobs) : pipelineChecks(null),
        feedback: discussions.flatMap((discussion) => discussion.notes || []).filter((note) => !note.system)
          .map((note) => ({ kind: "comment", id: note.id ?? null, author: note.author?.username || null, body: snapshotBody(note.body), at: note.created_at, url: `${mr.web_url}#note_${note.id}` })),
      };
    },

    async feedback(repo, number) {
      const mr = await http.get(mrPath(repo, number));
      const [discussions, jobs] = await Promise.all([listAll(`${mrPath(repo, number)}/discussions?per_page=100`), jobsOf(repo, mr.head_pipeline)]);
      const checks = jobChecks(jobs);
      const failedJobs = jobs.filter((job) => job.status === "failed" && !job.allow_failure);
      const failed = [];
      for (const job of failedJobs) {
        const log = failed.length < MAX_FAILED_LOGS ? await http.logTail(`${project(repo)}/jobs/${Number(job.id)}/trace`).catch(() => "") : "";
        failed.push({ name: job.name, workflow: job.stage || null, url: job.web_url || null, log });
      }
      const threads = discussions.filter((discussion) => (discussion.notes || []).some((note) => note.resolvable && !note.resolved)).map((discussion) => {
        const notes = (discussion.notes || []).filter((note) => !note.system);
        const position = notes.find((note) => note.position)?.position;
        return { path: position ? position.new_path || position.old_path : null, line: position ? position.new_line ?? position.old_line ?? null : null, outdated: false, comments: notes.map((note) => ({ author: note.author?.username || null, body: note.body || "", url: `${mr.web_url}#note_${note.id}` })) };
      });
      return { provider: "gitlab", number: mr.iid, title: mr.title, url: mr.web_url, head: mr.source_branch, base: mr.target_branch, checks: { state: checks.state, total: checks.total, failed }, threads, changesRequested: [] };
    },
  };
}

export function providerClient(account, token, options = {}) {
  if (account.provider === "github") return githubClient({ baseUrl: account.baseUrl, token, ...options });
  if (account.provider === "gitlab") return gitlabClient({ baseUrl: account.baseUrl, token, ...options });
  throw providerError("Unknown Git provider.");
}
