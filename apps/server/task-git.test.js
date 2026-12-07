// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { TaskGitService, localBranchDiff, parseShortstat, safeBranch, shapeTaskPr, taskGitStage } from "./task-git.js";

test("a PR summary keeps size, CI, review and merge commit", () => {
  const pr = shapeTaskPr({ number: 12, url: "u", state: "OPEN", draft: true, additions: 40, deletions: 3, reviewDecision: "REVIEW_REQUIRED", checks: { state: "pending", total: 2, passed: 1, failed: 0, pending: 1, items: [] } });
  assert.deepEqual(pr, { number: 12, url: "u", state: "DRAFT", additions: 40, deletions: 3, checks: { state: "pending", total: 2, passed: 1, failed: 0, pending: 1 }, review: "REVIEW_REQUIRED", mergeCommit: null, mergedAt: null, updatedAt: null });
  assert.equal(shapeTaskPr(null, { number: 3, state: "MERGED" }).state, "MERGED");
  assert.equal(shapeTaskPr(null, null), null);
  assert.equal(shapeTaskPr({ number: 1, checks: { state: "none", total: 0 } }).checks, null);
});

test("the stage says where the work is, most urgent first", () => {
  const pr = (extra) => ({ state: "OPEN", checks: null, review: null, ...extra });
  assert.equal(taskGitStage({ pr: pr({ state: "MERGED" }) }), "merged");
  assert.equal(taskGitStage({ pr: pr({ state: "CLOSED" }) }), "closed");
  assert.equal(taskGitStage({ pr: pr({ checks: { state: "failed" }, review: "APPROVED" }) }), "ci-failed");
  assert.equal(taskGitStage({ pr: pr({ review: "CHANGES_REQUESTED" }) }), "changes-requested");
  assert.equal(taskGitStage({ pr: pr({ state: "DRAFT" }) }), "draft");
  assert.equal(taskGitStage({ pr: pr({ review: "APPROVED" }) }), "approved");
  assert.equal(taskGitStage({ pr: pr({ checks: { state: "pending" } }) }), "checking");
  assert.equal(taskGitStage({ pr: pr({}) }), "in-review");
  assert.equal(taskGitStage({ diff: { ahead: 2 } }), "working");
  assert.equal(taskGitStage({ branch: "x" }), "started");
  assert.equal(taskGitStage({}), "none");
});

test("summaries are cached per task state and refreshed on demand", async () => {
  let reads = 0;
  let clock = 0;
  const service = new TaskGitService({ pr: async () => { reads += 1; return { number: 5, state: "MERGED", mergeCommit: "abc1234" }; }, now: () => clock, ttlMs: 1000 });
  const todo = { id: "t1", branch: "NOY-1-x", pr: { number: 5, state: "OPEN" } };
  const first = await service.summary(todo);
  assert.equal(first.stage, "merged");
  assert.equal(first.commit, "abc1234");
  await service.summary(todo);
  assert.equal(reads, 1);
  clock = 2000;
  await service.summary(todo);
  assert.equal(reads, 2);
  await service.summary(todo, { fresh: true });
  assert.equal(reads, 3);
});

test("a failing PR read keeps the stored PR and says why", async () => {
  const service = new TaskGitService({ pr: async () => { throw new Error("gh missing"); } });
  const summary = await service.summary({ id: "t", pr: { number: 9, state: "OPEN", url: "u" } });
  assert.equal(summary.pr.number, 9);
  assert.equal(summary.error, "gh missing");
  assert.equal(summary.stage, "in-review");
});

test("without a PR the branch diff against the default branch is read", async () => {
  const service = new TaskGitService({ branchDiff: async () => ({ additions: 10, deletions: 2, files: 3, ahead: 1 }) });
  const summary = await service.summary({ id: "t", branch: "feat/x" });
  assert.deepEqual(summary.diff, { additions: 10, deletions: 2, files: 3, ahead: 1 });
  assert.equal(summary.stage, "working");
});

test("shortstat and branch names are parsed defensively", () => {
  assert.deepEqual(parseShortstat(" 3 files changed, 40 insertions(+), 2 deletions(-)"), { files: 3, additions: 40, deletions: 2 });
  assert.deepEqual(parseShortstat(" 1 file changed, 1 deletion(-)"), { files: 1, additions: 0, deletions: 1 });
  assert.equal(safeBranch("feat/board"), "feat/board");
  assert.equal(safeBranch("--upload-pack=x"), null);
  assert.equal(safeBranch("a..b"), null);
  assert.equal(safeBranch("a b"), null);
});

test("local branch diff resolves the ref and the base", async () => {
  const calls = [];
  const git = async (_cwd, args) => {
    calls.push(args.join(" "));
    if (args[0] === "rev-parse") return args[3] === "refs/heads/feat/x" ? "deadbeef\n" : null;
    if (args[0] === "symbolic-ref") return "origin/main\n";
    if (args[0] === "diff") return " 2 files changed, 5 insertions(+)";
    if (args[0] === "rev-list") return "3\n";
    return null;
  };
  assert.deepEqual(await localBranchDiff("/repo", "feat/x", git), { files: 2, additions: 5, deletions: 0, ahead: 3 });
  assert.ok(calls.includes("diff --shortstat origin/main...refs/heads/feat/x"));
  assert.equal(await localBranchDiff("/repo", "-x", git), null);
});

test("summary carries the task's second-model review live, outside the git cache", async () => {
  const service = new TaskGitService({ pr: async () => null, branchDiff: async () => ({ additions: 1, deletions: 0, files: 1, ahead: 1 }), log: () => {} });
  const todo = { id: "t1", branch: "feat/x" };
  assert.equal((await service.summary(todo)).aiReview, null);
  const review = { state: "changes", round: 1, maxRounds: 3, counts: { blocker: 1, major: 0, minor: 0, nit: 0 }, mergeBlocked: true };
  assert.deepEqual((await service.summary({ ...todo, aiReview: review })).aiReview, review);
});

test("second-model verdicts move the stage, a blocked merge alone does not", () => {
  const pr = { state: "OPEN", checks: { state: "passed" }, review: null };
  assert.equal(taskGitStage({ pr, aiReview: { state: "changes", mergeBlocked: true } }), "changes-requested");
  assert.equal(taskGitStage({ pr, aiReview: { state: "exhausted" } }), "changes-requested");
  assert.equal(taskGitStage({ pr, aiReview: { state: "running", mergeBlocked: true } }), "checking");
  assert.equal(taskGitStage({ pr, aiReview: { state: "unavailable", mergeBlocked: true } }), "in-review");
  assert.equal(taskGitStage({ pr: { ...pr, state: "MERGED" }, aiReview: { state: "changes" } }), "merged");
  assert.equal(taskGitStage({ branch: "feat/x", aiReview: { state: "changes" } }), "changes-requested");
});
