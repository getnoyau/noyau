// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { buildProof, overBudget, PROOF_MAX_AGE_MS, proofProblem, reuseProblem } from "./branch-proof.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const branch = "feat/x";
const tested = { main: OTHER_SHA, tree: "c".repeat(40), environment: { lock: "l", node: "v22", playwright: "1", browsers: ["chromium-1"], scripts: { "merge-gate.mjs": "1" } }, specs: ["e2e/a.spec.mjs"] };
const step = (name, over = {}) => ({ name, ok: true, failures: [], counts: { passed: 3 }, durationMs: 1, ...over });
const proofOf = ({ branches = [{ branch, sha: SHA }], at, ...verdict } = {}) => buildProof({ branches, ...tested, at, verdict: { sha: SHA, status: "pass", steps: [step("build", { counts: undefined }), step("e2e")], logDir: "/runs/1", ...verdict } });
const failure = { id: "e2e/skills-catalogue.spec.mjs:184", title: "strict sandbox" };

test("proof: a branch without one is refused, with the command to run", () => {
  assert.match(proofProblem(null, { branch, sha: SHA }), /no proof.*merge-queue\.mjs prove feat\/x/);
});

test("proof: one of another commit or of other branches is refused", () => {
  assert.match(proofProblem(proofOf({ branches: [{ branch, sha: OTHER_SHA }] }), { branch, sha: SHA }), /proof is for feat\/x@b+, not for this commit/);
  assert.match(proofProblem(proofOf(), { branch: "feat/y", sha: SHA }), /for other branches/);
});

test("proof: a red one names the failed tests, one without a passed test proves nothing, an edited one is refused", () => {
  const red = proofOf({ status: "fail", steps: [step("e2e", { ok: false, failures: [failure] })] });
  assert.match(proofProblem(red, { branch, sha: SHA }), /failed:\n- e2e\/skills-catalogue\.spec\.mjs:184 strict sandbox/);
  assert.match(proofProblem(proofOf({ steps: [step("build")] }), { branch, sha: SHA }), /no passed test/);
  assert.match(proofProblem({ ...red, status: "pass" }, { branch, sha: SHA }), /edited/);
});

test("reuse: only the same tree, main, environment and selection, green and under 24 h old", () => {
  const now = Date.now();
  const at = new Date(now - 60_000).toISOString();
  const problem = (over = {}, proof = proofOf({ at })) => reuseProblem(proof, { ...tested, now, ...over });
  assert.equal(problem(), null);
  assert.match(problem({}, null), /no proof/);
  assert.match(problem({ tree: OTHER_SHA }), /another tree/);
  assert.match(problem({ main: SHA }), /main moved/);
  for (const change of [{ lock: "m" }, { node: "v24" }, { playwright: "2" }, { browsers: ["chromium-2"] }]) assert.match(problem({ environment: { ...tested.environment, ...change } }), /another lock file, Node/);
  assert.match(problem({ environment: { ...tested.environment, scripts: { "merge-gate.mjs": "2" } } }), /another version of the gate's scripts/);
  assert.match(problem({ specs: "all" }), /another selection/);
  assert.match(problem({ now: now + PROOF_MAX_AGE_MS }), /24 h/);
  assert.match(problem({ now: now - 120_000 }), /24 h/);
  for (const part of ["tree", "main", "environment", "specs"]) assert.notEqual(problem({ [part]: undefined }), null);
  assert.match(problem({}, { ...proofOf({ at }), at: new Date(now).toISOString() }), /edited/);
  assert.match(problem({}, proofOf({ at, status: "fail", steps: [step("e2e", { ok: false, failures: [failure] })] })), /not green/);
  assert.match(problem({}, proofOf({ at, steps: [step("site")] })), /not green/);
});

test("proof: documents alone run no spec, so the unit tests stand for them", () => {
  const ofDocs = (steps) => buildProof({ branches: [{ branch, sha: SHA }], ...tested, specs: [], verdict: { sha: SHA, status: "pass", steps, logDir: "/runs/1" } });
  assert.equal(proofProblem(ofDocs([step("unit")]), { branch, sha: SHA }), null);
  assert.match(proofProblem(ofDocs([step("build", { counts: undefined })]), { branch, sha: SHA }), /no passed test/);
  assert.match(proofProblem(proofOf({ steps: [step("unit")] }), { branch, sha: SHA }), /no passed test/);
});

test("time limit: each overrun is named, with the steps that run side by side counted once", () => {
  const steps = (unit, e2e) => [step("build", { durationMs: 10_000 }), step("unit", { durationMs: unit }), step("export", { durationMs: 70_000 }), step("e2e", { durationMs: e2e })];
  assert.deepEqual(overBudget(steps(75_000, 170_000), 250_000), []);
  assert.deepEqual(overBudget(steps(81_000, 181_000), 301_000), ["total: 301 s, limit 300 s", "build, checks and unit tests: 91 s, limit 90 s", "screen tests: 181 s, limit 180 s"]);
});

