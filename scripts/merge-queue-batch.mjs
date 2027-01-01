// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, pure logic (docs/merge-queue.md): lands everything that is finished in one gate run. A red batch is fixed, never split: each split costs a whole run.

import { suspectsOf } from "./branch-proof.mjs";

/** The queue cannot go on (CI machine unreachable, main itself red): entries stay queued. */
export class QueueStop extends Error {}

const MAX_MAIN_MOVES = 5;

/**
 * Lands entries in order. ops:
 *   prepare(entries) -> { tip, main, kept, refused: [{ entry, reason }] }  replayed on the latest main
 *   gate(prepared)   -> { ok, reason, steps }
 *   confirm(prepared, verdict) -> the red verdict, gated again when the failure may be the machine's
 *   merge(prepared, verdict) -> true, or false when main moved meanwhile
 *   isMainRed(prepared, verdict) -> whether main fails the same way without the branch
 *   eject(entry, reason)
 * Returns { merged, ejected, deferred }.
 */
export async function landBatch(entries, ops) {
  const outcome = { merged: [], ejected: [], deferred: [] };
  const eject = async (entry, reason) => { outcome.ejected.push(entry); await ops.eject(entry, reason); };

  for (let list = entries, moves = 0; ; moves += 1) {
    const prepared = await ops.prepare(list);
    for (const { entry, reason } of prepared.refused) {
      // It may only conflict with a branch before it that is not on main yet: judged again on the next round.
      if (prepared.kept.some((kept) => list.indexOf(kept) < list.indexOf(entry))) outcome.deferred.push(entry);
      else await eject(entry, reason);
    }
    const kept = prepared.kept;
    if (!kept.length) return outcome;
    let verdict = await ops.gate(prepared);
    if (!verdict.ok) verdict = await ops.confirm(prepared, verdict);
    if (!verdict.ok) {
      if (kept.length > 1) throw new QueueStop(`the batch is red and stays queued: fix these on the branches concerned, add them again, then run once more.\n${verdict.reason}`);
      if (await ops.isMainRed(prepared, verdict)) throw new QueueStop(`main itself is red: ${verdict.reason}`);
      await eject(kept[0], verdict.reason);
      return outcome;
    }
    if (await ops.merge(prepared, verdict)) {
      outcome.merged.push(...kept);
      return outcome;
    }
    if (moves >= MAX_MAIN_MOVES) throw new QueueStop("main keeps moving: someone else pushes to it");
    list = kept;
  }
}

/** Gives onLine each whole line of a stream cut anywhere. */
export function eachLine(onLine) {
  let rest = "";
  return (chunk) => {
    const lines = `${rest}${chunk}`.split("\n");
    rest = lines.pop();
    lines.forEach(onLine);
  };
}

/** One line per step, with counts, for the messages. */
export function describeSteps(steps) {
  return steps.map(({ name, ok, counts, flaky, kept, provenAt, durationMs }) => {
    const detail = counts ? ` ${counts.passed} passed${counts.failed && !ok ? `, ${counts.failed} failed` : ""}${flaky?.length ? `, ${flaky.length} passed on rerun` : ""}` : "";
    return `${name} ${ok ? "ok" : "FAILED"}${detail} (${provenAt ? `reused from the proof of ${provenAt.slice(0, 16)}Z` : `${Math.round(durationMs / 1000)} s${kept ? `, ${kept.specs} of ${kept.of} specs kept from earlier proofs` : ""}`})`;
  }).join(" · ");
}

const MAX_LISTED = 10;

/**
 * What to say of a failure that its second run confirmed, while the run goes on: { text, agents }, agents being the authors to tell.
 * red: { step, failures: [{ id, title, error }], logDir }. entries: [{ branch, sha, agent }], agent null when unknown.
 */
export function describeRed(red, { entries, selections }) {
  const agents = new Set();
  const lines = red.failures.slice(0, MAX_LISTED).flatMap(({ id, title, error }) => {
    const file = id.replace(/:\d+$/, "");
    const branches = suspectsOf(file, selections);
    const suspects = entries.filter(({ branch }) => branches.includes(branch));
    for (const { agent } of suspects) if (agent) agents.add(agent);
    const named = suspects.map(({ branch, sha, agent }) => `${branch}@${sha.slice(0, 8)} (${agent || "author unknown"})`).join(", ");
    return [`- ${id}${title === id ? "" : ` ${title}`}`, ...(error ? [`  error: ${error}`] : []), `  may come from: ${named || (file.startsWith("e2e/") ? "none of these branches selects it" : `a unit test, any of ${entries.map(({ branch }) => branch).join(", ")}`)}`];
  });
  if (red.failures.length > MAX_LISTED) lines.push(`- … ${red.failures.length - MAX_LISTED} more`);
  return { agents: [...agents], text: [`RED in ${red.step}, confirmed by a second run. The run goes on to its end and stays red: start the fix now.`, ...lines, `Logs on the CI machine: ${red.logDir}`].join("\n") };
}

export function failureReason(verdict) {
  const lines = verdict.steps.filter((step) => !step.ok).flatMap((step) => {
    const failures = step.failures.slice(0, MAX_LISTED).map((failure) => `- [${step.name}] ${failure.id}${failure.title !== failure.id ? ` ${failure.title}` : ""}`);
    if (step.failures.length > MAX_LISTED) failures.push(`- [${step.name}] … ${step.failures.length - MAX_LISTED} more`);
    return failures.length ? failures : [`- [${step.name}] failed`];
  });
  return [...lines, ...(verdict.logDir ? [`Logs on the CI machine: ${verdict.logDir}`] : [])].join("\n");
}

/** Whether every failure is a named test that failed again when run alone: otherwise the machine may be the cause. */
export function isConfirmedFailure(verdict) {
  return Boolean(verdict.isExportProblem) || verdict.steps.filter((step) => !step.ok).every((step) => step.isConfirmed);
}

/** Whether main's own verdict has every failure of the branch's. */
export function isSameFailure(branch, main) {
  const keys = (verdict) => verdict.steps.filter((step) => !step.ok).flatMap((step) => (step.failures.length ? step.failures.map((failure) => `${step.name} ${failure.id.replace(/:\d+$/, "")}`) : [step.name]));
  const onMain = new Set(keys(main));
  return keys(branch).every((key) => onMain.has(key));
}
