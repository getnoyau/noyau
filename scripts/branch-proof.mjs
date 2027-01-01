// SPDX-License-Identifier: AGPL-3.0-only
// Proof that the specs a batch of branches can affect passed on the exact tree it lands as (docs/merge-queue.md).
// merge-gate.mjs writes it on the CI machine at the end of `merge-queue.mjs prove <branch>...`; `add` reads it by branch,
// and the gate reads it by tree to skip an e2e or site pass it would only repeat. The checksum catches damage and mistakes, not cheating.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { shortSha } from "./suites-queue.mjs";

export const PROOFS_FOLDER = "proofs";
// The published releases, read by the queue and sent beside the gate's scripts: the CI machine has no GitHub account, and its anonymous quota is often used up.
export const RELEASES_FILE = "releases.json";
// What runs on the CI machine, copied from the caller's checkout: the tested tree does not cover them, so the proof names them.
export const GATE_SCRIPTS = ["merge-gate.mjs", "branch-proof.mjs", "suites-queue.mjs", "suites-tmp.mjs", "main-script.mjs"];
// What a proof run repeats from the gate: the specs only. Install, build and browsers always run.
export const PROOF_STEPS = ["e2e", "site-build", "site"];
// Seconds each, on the tree and on its public export: a proof runs them first and starts no spec when one is red.
export const CHEAP_STEPS = ["checks", "export-checks"];
// Minutes: the unit tests of the tree and of its export. A proof runs them after the cheap steps and before any spec.
export const UNIT_STEPS = ["unit", "export"];
const STAGES = [CHEAP_STEPS, UNIT_STEPS];
const stageOf = (name) => { const stage = STAGES.findIndex((names) => names.includes(name)); return stage < 0 ? STAGES.length : stage; };
/** In a proof, a red step ends the run before the next, longer stage; the steps of its own stage still run, to name all that is red. */
export const isStoppedBy = (failed, name) => stageOf(failed) < stageOf(name);
// Seconds a version may take on the test machine (founder, 2027-01-01). Past one of them, remove or shorten tests: never more workers than the memory holds.
export const BUDGET_S = { total: 300, "build, checks and unit tests": 90, "screen tests": 180 };
const durationOf = (steps, names) => Math.max(0, ...steps.filter(({ name }) => names.includes(name)).map((step) => step.durationMs));
/** The limits a run went past, in words. After the build each group runs side by side: its longest step counts. The export's tests run beside the screen tests. */
export function overBudget(steps, totalMs) {
  const spent = { total: totalMs, "build, checks and unit tests": durationOf(steps, ["build"]) + durationOf(steps, [...CHEAP_STEPS, "unit"]), "screen tests": durationOf(steps, ["export", "site-build", "e2e"]) };
  return Object.entries(BUDGET_S).filter(([name, limit]) => spent[name] > limit * 1000).map(([name, limit]) => `${name}: ${Math.round(spent[name] / 1000)} s, limit ${limit} s`);
}
export const PROOF_MAX_AGE_MS = 24 * 3_600_000;
const KEPT_PROOFS_MS = 7 * PROOF_MAX_AGE_MS;
const SPEC_STEPS = ["e2e", "site"];

export function branchProofFile(branch) {
  return `${encodeURIComponent(branch)}.json`;
}

export function treeProofFile(tree) {
  return `tree-${tree}.json`;
}

function checksumOf(proof) {
  const content = { ...proof };
  delete content.checksum;
  return crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/**
 * branches: [{ branch, sha }] as their authors pushed them. tree, environment and specs: what the run itself read.
 * releases: hash of the release list the site was built with, null when the build had to look it up alone or did not run.
 * exported: hash of the public export its unit tests ran on, null without one.
 * Tests that only passed when run again stay named, under flaky.
 */
export function buildProof({ branches, main, tree, environment, specs, releases = null, exported = null, verdict, at = new Date().toISOString() }) {
  const steps = verdict.steps.map(({ name, ok, counts, failures, flaky, durationMs }) => ({ name, ok, counts, failures, flaky: flaky || [], durationMs }));
  const proof = { branches, sha: verdict.sha, main, tree, environment, specs, releases, exported, status: verdict.status, steps, logDir: verdict.logDir, at };
  return { ...proof, checksum: checksumOf(proof) };
}

/** One file per branch for `add`, one per tree for the gate, each written aside then renamed. Old ones are deleted. */
export function writeProof(folder, proof, now = Date.now()) {
  fs.mkdirSync(folder, { recursive: true });
  for (const name of fs.readdirSync(folder)) if (now - fs.statSync(path.join(folder, name)).mtimeMs > KEPT_PROOFS_MS) fs.rmSync(path.join(folder, name));
  for (const name of [...proof.branches.map(({ branch }) => branchProofFile(branch)), treeProofFile(proof.tree)]) {
    fs.writeFileSync(path.join(folder, `${name}.tmp`), JSON.stringify(proof));
    fs.renameSync(path.join(folder, `${name}.tmp`), path.join(folder, name));
  }
}

// Documents alone select no spec: the unit tests are then what the proof holds.
const passedTests = (proof) => proof.steps.filter((step) => (proof.specs?.length === 0 ? UNIT_STEPS : SPEC_STEPS).includes(step.name)).reduce((total, step) => total + (step.counts?.passed || 0), 0);
const isIntact = (proof) => Array.isArray(proof?.branches) && Array.isArray(proof.steps) && proof.checksum === checksumOf(proof);

/** Why this proof does not let `sha` into the queue, or null when it does. */
export function proofProblem(proof, { branch, sha }) {
  const name = `${branch}@${shortSha(sha)}`;
  const howTo = `run node scripts/merge-queue.mjs prove ${branch}, with the other branches of the batch if any`;
  if (!proof) return `${name}: no proof that it passed: ${howTo}`;
  if (!isIntact(proof)) return `${name}: the proof is damaged or was edited: ${howTo}`;
  const proven = proof.branches.find((entry) => entry.branch === branch);
  if (proven?.sha !== sha) return `${name}: the proof is for ${proven ? `${branch}@${shortSha(String(proven.sha))}` : "other branches"}, not for this commit: ${howTo}`;
  const failed = proof.steps.filter((step) => !step.ok);
  if (proof.status !== "pass" || failed.length) {
    const names = failed.flatMap((step) => (step.failures?.length ? step.failures.map((failure) => `${failure.id} ${failure.title}`) : [step.name]));
    return `${name}: the proof of its batch (${proof.branches.map((entry) => entry.branch).join(", ")}) failed:\n${names.map((line) => `- ${line}`).join("\n")}\nLogs on the CI machine: ${proof.logDir}`;
  }
  if (!passedTests(proof)) return `${name}: the proof holds no passed test: ${howTo}`;
  return null;
}

/** Why the gate must run its e2e pass (or the `spec` step named), or null when this proof is the same pass. Any doubt is a reason. */
export function reuseProblem(proof, { tree, main, environment, specs, now = Date.now() }, spec = "e2e") {
  if (!proof) return "no proof of this tree";
  if (!isIntact(proof)) return "the proof is damaged or was edited";
  if (!tree || proof.tree !== tree) return "the proof is for another tree";
  if (!main || proof.main !== main) return "main moved since the proof";
  if (environment && JSON.stringify(proof.environment?.scripts) !== JSON.stringify(environment.scripts)) return "the proof was made by another version of the gate's scripts";
  if (!environment || JSON.stringify(proof.environment) !== JSON.stringify(environment)) return "the proof was made with another lock file, Node, Playwright or browser";
  if (!specs || JSON.stringify(proof.specs) !== JSON.stringify(specs)) return "the proof ran another selection of specs";
  const age = now - Date.parse(proof.at);
  if (!(age >= 0 && age < PROOF_MAX_AGE_MS)) return "the proof is over 24 h old";
  const proven = proof.steps.find((step) => step.name === spec);
  if (proof.status !== "pass" || proof.steps.some((step) => !step.ok) || !proven?.counts?.passed) return "the proof is not green";
  return null;
}

/** Why the gate must run the unit tests (`unit`, or `export` for those of the public export), or null. On the same conditions as the e2e, and the same export. */
export function unitReuseProblem(proof, tested, name) {
  if (isIntact(proof) && !proof.steps.some((step) => step.name === name)) return "the proof did not run them";
  const problem = reuseProblem(proof, tested, name);
  if (problem || name !== "export") return problem;
  return tested.exported && proof.exported === tested.exported ? null : "the public export is not the one of the proof";
}

/** Why the gate must build and test the site, or null. Besides the tree, the site shows the published releases: the list must be the same. */
export function siteReuseProblem(proof, tested) {
  const problem = reuseProblem(proof, tested, "site");
  if (problem) return problem;
  if (!proof.steps.some((step) => step.name === "site-build")) return "the proof did not build the site";
  if (!proof.releases) return "the proof's release list was not pinned";
  if (!tested.releases) return "the release list cannot be read";
  return proof.releases === tested.releases ? null : "the published releases changed since the proof";
}

/** What the site reads of GitHub's release list (applyDesktopReleases), as text to pin and hash: the rest holds download counts, which always change. */
export function pinReleases(releases) {
  if (!Array.isArray(releases) || !releases.length) throw new Error("GitHub gave no release list");
  return JSON.stringify(releases.map(({ tag_name, draft, prerelease, assets }) => ({ tag_name, draft, prerelease, assets: (assets || []).map(({ name }) => ({ name })) })));
}

/** What the e2e pass depends on besides the tree, the running gate scripts included. Throws when a part cannot be read. */
export function readEnvironment(root, { browsersPath, scriptsPath = import.meta.dirname }) {
  const sha256 = (content) => crypto.createHash("sha256").update(content).digest("hex");
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const browsers = JSON.parse(read("node_modules/playwright-core/browsers.json")).browsers
    .map(({ name, revision }) => `${name.replace(/-/g, "_")}-${revision}`)
    .filter((folder) => fs.existsSync(path.join(browsersPath, folder)))
    .sort();
  if (!browsers.length) throw new Error(`no browser of this Playwright in ${browsersPath}`);
  return {
    lock: sha256(read("package-lock.json")),
    node: process.version,
    playwright: JSON.parse(read("node_modules/@playwright/test/package.json")).version,
    browsers,
    scripts: Object.fromEntries(GATE_SCRIPTS.map((name) => [name, sha256(fs.readFileSync(path.join(scriptsPath, name)))])),
  };
}

/** Whether `add` may queue this commit: { override: null | reason }, or an error naming what is missing. */
export function admitBranch({ branch, sha, proof, overrideReason, sessionId, integrator }) {
  if (overrideReason === undefined) {
    const problem = proofProblem(proof, { branch, sha });
    if (problem) throw new Error(problem);
    return { override: null };
  }
  if (!overrideReason.trim()) throw new Error("--without-proof needs a reason");
  // Agents carry their session id; a person in a terminal has none.
  if (sessionId && sessionId !== integrator) throw new Error("--without-proof is for the integrator only");
  return { override: overrideReason.trim() };
}
