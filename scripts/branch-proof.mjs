// SPDX-License-Identifier: AGPL-3.0-only
// Proof that the specs a branch can affect passed on its exact commit (docs/merge-queue.md). merge-gate.mjs writes it
// on the CI machine at the end of `merge-queue.mjs prove <branch>`; `merge-queue.mjs add` reads it back.
import { shortSha } from "./suites-queue.mjs";

export const PROOFS_FOLDER = "proofs";
// What a proof run repeats from the gate: the specs only. Install, build and browsers always run.
export const PROOF_STEPS = ["e2e", "site-build", "site"];
const SPEC_STEPS = ["e2e", "site"];

/** One file per branch: the newest run replaces the previous one. */
export function proofFileName(branch) {
  return `${encodeURIComponent(branch)}.json`;
}

export function buildProof({ branch, base, verdict, at = new Date().toISOString() }) {
  const steps = verdict.steps.map(({ name, ok, counts, failures, durationMs }) => ({ name, ok, counts, failures, durationMs }));
  return { branch, sha: verdict.sha, base, status: verdict.status, specs: verdict.specs, steps, logDir: verdict.logDir, at };
}

/** Why this proof does not let `sha` into the queue, or null when it does. */
export function proofProblem(proof, { branch, sha }) {
  const howTo = `run node scripts/merge-queue.mjs prove ${branch}`;
  if (!proof) return `${branch}@${shortSha(sha)}: no proof that its affected specs passed: ${howTo}`;
  if (proof.branch !== branch || proof.sha !== sha) return `${branch}@${shortSha(sha)}: the proof is for ${proof.branch}@${shortSha(String(proof.sha))}, not for this commit: ${howTo}`;
  const steps = Array.isArray(proof.steps) ? proof.steps : [];
  const failed = steps.filter((step) => !step.ok);
  if (proof.status !== "pass" || failed.length) {
    const names = failed.flatMap((step) => (step.failures?.length ? step.failures.map((failure) => `${failure.id} ${failure.title}`) : [step.name]));
    return `${branch}@${shortSha(sha)}: its affected specs failed:\n${names.map((name) => `- ${name}`).join("\n")}\nLogs on the CI machine: ${proof.logDir}`;
  }
  const passed = steps.filter((step) => SPEC_STEPS.includes(step.name)).reduce((total, step) => total + (step.counts?.passed || 0), 0);
  if (!passed) return `${branch}@${shortSha(sha)}: the proof holds no passed test: ${howTo}`;
  return null;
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
