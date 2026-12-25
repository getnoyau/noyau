// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { admitBranch, buildProof, proofFileName, proofProblem } from "./branch-proof.mjs";
import { git } from "./merge-queue-git.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const branch = "feat/x";
const step = (name, over = {}) => ({ name, ok: true, failures: [], counts: { passed: 3 }, durationMs: 1, ...over });
const proofOf = (over = {}) => buildProof({ branch, base: OTHER_SHA, verdict: { sha: SHA, status: "pass", specs: 4, steps: [step("build", { counts: undefined }), step("e2e")], logDir: "/runs/1", ...over } });
const failure = { id: "e2e/skills-catalogue.spec.mjs:184", title: "strict sandbox" };

test("proof: a branch without one is refused, with the command to run", () => {
  assert.match(proofProblem(null, { branch, sha: SHA }), /no proof.*merge-queue\.mjs prove feat\/x/);
});

test("proof: one of another commit or branch is refused", () => {
  assert.match(proofProblem(proofOf({ sha: OTHER_SHA }), { branch, sha: SHA }), /proof is for feat\/x@b+, not for this commit/);
  assert.match(proofProblem(proofOf(), { branch: "feat/y", sha: SHA }), /not for this commit/);
});

test("proof: a red one names the failed tests, one without a passed test proves nothing", () => {
  assert.match(proofProblem(proofOf({ status: "fail", steps: [step("e2e", { ok: false, failures: [failure] })] }), { branch, sha: SHA }), /failed:\n- e2e\/skills-catalogue\.spec\.mjs:184 strict sandbox/);
  assert.match(proofProblem(proofOf({ steps: [step("build")] }), { branch, sha: SHA }), /no passed test/);
});

test("proof: a valid one is accepted", () => {
  assert.equal(proofProblem(proofOf(), { branch, sha: SHA }), null);
  assert.deepEqual(admitBranch({ branch, sha: SHA, proof: proofOf(), integrator: "boss" }), { override: null });
});

test("override: needs a reason, and an agent other than the integrator cannot use it", () => {
  const ask = (over) => admitBranch({ branch, sha: SHA, proof: null, overrideReason: "machine down", sessionId: "boss", integrator: "boss", ...over });
  assert.deepEqual(ask(), { override: "machine down" });
  assert.throws(() => ask({ overrideReason: " " }), /needs a reason/);
  assert.throws(() => ask({ sessionId: "someone" }), /integrator only/);
});

// The real command, on a local origin, with an ssh that reads the proofs from a local folder.
function queue(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-branch-proof-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [origin, bin, state, proofs] = ["origin.git", "bin", "state", "home/noyau-merge-queue/proofs"].map((name) => path.join(root, name));
  for (const folder of [bin, proofs]) fs.mkdirSync(folder, { recursive: true });
  const repo = path.join(root, "repo");
  const source = path.resolve(import.meta.dirname, "..");
  for (const folder of ["scripts", "apps/server"]) fs.mkdirSync(path.join(repo, folder), { recursive: true });
  for (const file of ["branch-proof", "merge-queue", "merge-queue-batch", "merge-queue-git", "merge-gate", "suites-queue", "suites-tmp", "changelog-fragments"]) fs.copyFileSync(path.join(source, `scripts/${file}.mjs`), path.join(repo, `scripts/${file}.mjs`));
  fs.symlinkSync(path.join(source, "apps/server/check-lock.js"), path.join(repo, "apps/server/check-lock.js"));
  fs.writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\nfor last; do :; done\nHOME='${path.join(root, "home")}' exec sh -c "$last"\n`, { mode: 0o755 });
  const config = path.join(root, "suites.json");
  fs.writeFileSync(config, JSON.stringify({ host: "ci.example.com", name: "ci", sshKey: "/none", integrator: "boss" }));
  spawnSync("git", ["init", "-q", "--bare", origin]);
  const run = (...args) => git(repo, ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", ...args]);
  run("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  run("add", "a.txt"); run("commit", "-qm", "init"); run("remote", "add", "origin", origin); run("push", "-q", "origin", "HEAD:refs/heads/feat/x");
  const sha = run("rev-parse", "HEAD");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NOYAU_SUITES_CONFIG: config, NOYAU_MERGE_QUEUE_STATE: state, NOYAU_SESSION_ID: "boss" };
  const add = (...args) => spawnSync(process.execPath, [path.join(repo, "scripts/merge-queue.mjs"), "add", branch, "--agent", "author", ...args], { cwd: repo, env, encoding: "utf8" });
  const prove = (proof) => fs.writeFileSync(path.join(proofs, proofFileName(branch)), JSON.stringify(proof));
  const queued = () => (fs.existsSync(path.join(state, "queue")) ? fs.readdirSync(path.join(state, "queue")).length : 0);
  const history = () => fs.readFileSync(path.join(state, "history.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { sha, add, prove, queued, history };
}

test("add: refused without a proof or with the proof of an older commit, accepted with the right one", (t) => {
  const { sha, add, prove, queued } = queue(t);
  const without = add();
  assert.deepEqual([without.status, queued()], [1, 0]);
  assert.match(without.stderr, /no proof that its affected specs passed/);
  prove(proofOf());
  const stale = add();
  assert.deepEqual([stale.status, queued()], [1, 0]);
  assert.match(stale.stderr, /not for this commit/);
  prove(proofOf({ sha }));
  const proven = add();
  assert.deepEqual([proven.status, queued()], [0, 1], proven.stderr);
});

test("add: the integrator's override queues the branch and stays in the history", (t) => {
  const { sha, add, queued, history } = queue(t);
  const forced = add("--without-proof", "CI machine down");
  assert.deepEqual([forced.status, queued()], [0, 1], forced.stderr);
  assert.match(forced.stdout, /WITHOUT PROOF: CI machine down/);
  const [entry] = history();
  assert.deepEqual([entry.status, entry.sha, entry.reason, entry.by], ["unproven", sha, "CI machine down", "boss"]);
});
