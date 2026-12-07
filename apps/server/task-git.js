// SPDX-License-Identifier: AGPL-3.0-only
// Git tracking of a board task: its branch, PR (state, size, CI, review) and merged commit, read on demand and cached.
// Dependencies are injected so the same code runs against gh, a connected GitHub/GitLab account or a test double:
// - pr({ todo }): shaped PR ({ number, url, state, draft, additions, deletions, checks, reviewDecision, mergeCommit, mergedAt }) or null
// - branchDiff({ todo }): { additions, deletions, files, ahead } of the task branch against the default branch, or null
const DEFAULT_TTL_MS = 60_000;
const MAX_ENTRIES = 500;

const count = (value) => (Number.isFinite(Number(value)) && value !== null ? Number(value) : null);

export function shapeChecks(checks) {
  if (!checks || typeof checks !== "object") return null;
  const total = count(checks.total) || 0;
  if (!total && (!checks.state || checks.state === "none")) return null;
  return { state: checks.state || "none", total, passed: count(checks.passed) || 0, failed: count(checks.failed) || 0, pending: count(checks.pending) || 0 };
}

export function shapeTaskPr(pr, fallback = null) {
  if (!pr?.number && !fallback?.number) return null;
  const state = String(pr?.state || fallback?.state || "OPEN").toUpperCase();
  return {
    number: pr?.number || fallback.number,
    url: pr?.url || fallback?.url || null,
    state: pr?.draft && state === "OPEN" ? "DRAFT" : state,
    additions: count(pr?.additions),
    deletions: count(pr?.deletions),
    checks: shapeChecks(pr?.checks),
    review: pr?.reviewDecision || null,
    mergeCommit: pr?.mergeCommit || null,
    mergedAt: pr?.mergedAt || null,
    updatedAt: pr?.updatedAt || null,
  };
}

// What the founder needs to know, in one word, whatever the profile: the client turns it into plain language or git detail.
export function taskGitStage({ pr, diff, branch, commit, aiReview }) {
  const settled = pr?.state === "MERGED" || pr?.state === "CLOSED" || pr?.checks?.state === "failed";
  // Second-model review: only its verdicts move the stage (mergeBlocked is also true while it runs or is unavailable).
  if (!settled && ["changes", "exhausted"].includes(aiReview?.state)) return "changes-requested";
  if (!settled && aiReview?.state === "running" && pr?.review !== "CHANGES_REQUESTED") return "checking";
  if (pr) {
    if (pr.state === "MERGED") return "merged";
    if (pr.state === "CLOSED") return "closed";
    if (pr.checks?.state === "failed") return "ci-failed";
    if (pr.review === "CHANGES_REQUESTED") return "changes-requested";
    if (pr.state === "DRAFT") return "draft";
    if (pr.review === "APPROVED") return pr.checks?.state === "pending" ? "checking" : "approved";
    if (pr.checks?.state === "pending") return "checking";
    return "in-review";
  }
  if (diff?.ahead || diff?.additions || diff?.deletions) return "working";
  if (branch || commit) return "started";
  return "none";
}

export class TaskGitService {
  constructor({ pr = async () => null, branchDiff = async () => null, ttlMs = DEFAULT_TTL_MS, now = () => Date.now(), log = () => {} } = {}) {
    Object.assign(this, { readPr: pr, readDiff: branchDiff, ttlMs, now, log });
    this.cache = new Map();
  }

  key(todo) {
    return [todo.id, todo.branch || "", todo.pr?.number || "", todo.pr?.state || "", todo.commit || ""].join("|");
  }

  async summary(todo, { fresh = false } = {}) {
    if (!todo) return null;
    const key = this.key(todo);
    const cached = this.cache.get(key);
    let promise = !fresh && cached && this.now() - cached.at < this.ttlMs ? cached.promise : null;
    if (!promise) {
      promise = this.build(todo);
      this.cache.set(key, { at: this.now(), promise });
      promise.catch(() => this.cache.delete(key));
      if (this.cache.size > MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value);
    }
    // Second-model review lives on the task itself: read live, never from the git cache.
    const summary = await promise;
    const aiReview = todo.aiReview || null;
    return { ...summary, aiReview, stage: taskGitStage({ ...summary, aiReview }) };
  }

  async build(todo) {
    const branch = todo.branch || null;
    const commit = todo.commit || null;
    let pr = null;
    let diff = null;
    let error = null;
    if (todo.pr?.number || branch) {
      try { pr = shapeTaskPr(await this.readPr({ todo }), todo.pr); } catch (failure) { error = failure.message; pr = shapeTaskPr(null, todo.pr); this.log(`Task git ${todo.id}: ${failure.message}`); }
    }
    if (!pr && branch) {
      try { diff = await this.readDiff({ todo }); } catch (failure) { this.log(`Task git diff ${todo.id}: ${failure.message}`); }
    }
    const summary = {
      branch: branch || null,
      commit: pr?.mergeCommit || commit,
      pr,
      diff: diff ? { additions: count(diff.additions) || 0, deletions: count(diff.deletions) || 0, files: count(diff.files) || 0, ahead: count(diff.ahead) || 0 } : null,
      checkedAt: new Date(this.now()).toISOString(),
      ...(error ? { error } : {}),
    };
    return { ...summary, stage: taskGitStage(summary) };
  }
}

// `git diff --shortstat` line: " 3 files changed, 40 insertions(+), 2 deletions(-)".
export function parseShortstat(text) {
  const value = (pattern) => Number(String(text || "").match(pattern)?.[1] || 0);
  return { files: value(/(\d+) files? changed/), additions: value(/(\d+) insertions?\(\+\)/), deletions: value(/(\d+) deletions?\(-\)/) };
}

// Branch names from agents are data: only a plain ref name reaches git.
export const safeBranch = (branch) => (/^(?!-)[A-Za-z0-9._/-]{1,200}$/.test(String(branch || "")) && !String(branch).includes("..") ? String(branch) : null);

/** Diff of a local task branch against the default branch, with `git(cwd, args)` returning stdout or null. */
export async function localBranchDiff(cwd, branch, git) {
  const name = safeBranch(branch);
  if (!cwd || !name) return null;
  const ref = (await git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]))?.trim()
    ? `refs/heads/${name}`
    : (await git(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`]))?.trim() ? `refs/remotes/origin/${name}` : null;
  if (!ref) return null;
  const base = (await git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))?.trim() || "origin/main";
  const [stat, ahead] = await Promise.all([
    git(cwd, ["diff", "--shortstat", `${base}...${ref}`]),
    git(cwd, ["rev-list", "--count", `${base}..${ref}`]),
  ]);
  if (stat === null && ahead === null) return null;
  return { ...parseShortstat(stat), ahead: Number(String(ahead || "0").trim()) || 0 };
}
