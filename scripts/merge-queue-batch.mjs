// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, pure logic (docs/merge-queue.md): lands a batch of branches, splitting it until the faulty ones are out.

/** The queue cannot go on (CI machine unreachable, main itself red): entries stay queued. */
export class QueueStop extends Error {}

const MAX_MAIN_MOVES = 5;

/**
 * Lands entries in order. ops:
 *   prepare(entries) -> { tip, main, kept, refused: [{ entry, reason }] }  replayed on the latest main
 *   gate(prepared)   -> { ok, reason, steps }
 *   merge(prepared, verdict) -> true, or false when main moved meanwhile
 *   isMainRed(prepared, verdict) -> whether main fails the same way without the branch
 *   eject(entry, reason)
 * Returns { merged, ejected, deferred }.
 */
export async function landBatch(entries, ops) {
  const outcome = { merged: [], ejected: [], deferred: [] };
  const eject = async (entry, reason) => { outcome.ejected.push(entry); await ops.eject(entry, reason); };

  // redVerdict: the batch these entries end is already known to fail on the current main.
  // Returns whether every entry landed.
  const land = async (list, redVerdict = null, moves = 0) => {
    const prepared = await ops.prepare(list);
    for (const { entry, reason } of prepared.refused) {
      // It may only conflict with a branch before it that is not on main yet: judged again on the next round.
      if (prepared.kept.some((kept) => list.indexOf(kept) < list.indexOf(entry))) outcome.deferred.push(entry);
      else await eject(entry, reason);
    }
    const kept = prepared.kept;
    if (!kept.length) return false;
    const isWhole = kept.length === list.length;
    const verdict = (isWhole && redVerdict) || await ops.gate(prepared);
    if (verdict.ok) {
      if (!await ops.merge(prepared, verdict)) {
        if (moves >= MAX_MAIN_MOVES) throw new QueueStop("main keeps moving: someone else pushes to it");
        return await land(kept, null, moves + 1) && isWhole;
      }
      outcome.merged.push(...kept);
      return isWhole;
    }
    if (kept.length === 1) {
      if (await ops.isMainRed(prepared, verdict)) throw new QueueStop(`main itself is red: ${verdict.reason}`);
      await eject(kept[0], verdict.reason);
      return false;
    }
    const middle = Math.ceil(kept.length / 2);
    const isFirstHalfIn = await land(kept.slice(0, middle));
    await land(kept.slice(middle), isFirstHalfIn ? verdict : null);
    return false;
  };

  await land(entries);
  return outcome;
}

/** One line per step, with counts, for the messages. */
export function describeSteps(steps) {
  return steps.map(({ name, ok, counts, flaky, durationMs }) => {
    const detail = counts ? ` ${counts.passed} passed${counts.failed && !ok ? `, ${counts.failed} failed` : ""}${flaky?.length ? `, ${flaky.length} passed on rerun` : ""}` : "";
    return `${name} ${ok ? "ok" : "FAILED"}${detail} (${Math.round(durationMs / 1000)} s)`;
  }).join(" · ");
}

const MAX_LISTED = 10;

export function failureReason(verdict) {
  const lines = verdict.steps.filter((step) => !step.ok).flatMap((step) => {
    const failures = step.failures.slice(0, MAX_LISTED).map((failure) => `- [${step.name}] ${failure.id}${failure.title !== failure.id ? ` ${failure.title}` : ""}`);
    if (step.failures.length > MAX_LISTED) failures.push(`- [${step.name}] … ${step.failures.length - MAX_LISTED} more`);
    return failures.length ? failures : [`- [${step.name}] failed`];
  });
  return [...lines, ...(verdict.logDir ? [`Logs on the CI machine: ${verdict.logDir}`] : [])].join("\n");
}

/** Whether main's own verdict has every failure of the branch's. */
export function isSameFailure(branch, main) {
  const keys = (verdict) => verdict.steps.filter((step) => !step.ok).flatMap((step) => (step.failures.length ? step.failures.map((failure) => `${step.name} ${failure.id.replace(/:\d+$/, "")}`) : [step.name]));
  const onMain = new Set(keys(main));
  return keys(branch).every((key) => onMain.has(key));
}
