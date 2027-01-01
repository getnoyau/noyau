// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, pure logic (docs/merge-queue.md): lands everything that is finished in one gate run. In a red batch, the branches that cause it leave and the others go on.

/** The queue cannot go on (CI machine unreachable, main itself red): entries stay queued. */
export class QueueStop extends Error {}

const MAX_MAIN_MOVES = 5;

/**
 * Lands entries in order. ops:
 *   prepare(entries) -> { tip, main, kept, refused: [{ entry, reason }] }  replayed on the latest main
 *   gate(prepared)   -> { ok, reason, steps }
 *   confirm(prepared, verdict) -> the red verdict, gated again when the failure may be the machine's
 *   merge(prepared, verdict) -> true, or false when main moved meanwhile
 *   failuresOf(entries, verdict) -> Set of the verdict's failures (failureKeys) that these branches alone give; main's own for []
 *   eject(entry, reason)
 * Returns { merged, ejected, deferred }.
 */
export async function landBatch(entries, ops) {
  const outcome = { merged: [], ejected: [], deferred: [] };
  const eject = async (entry, reason) => { outcome.ejected.push(entry); await ops.eject(entry, reason); };

  for (let list = entries, moves = 0; ;) {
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
      const { culprits, isMainRed } = await findCulprits(kept, (some) => ops.failuresOf(some, verdict));
      if (!culprits.length) throw new QueueStop(isMainRed ? `main itself is red: ${verdict.reason}` : `the batch is red, but these passed when run again with the same branches. Nothing was merged and every branch stays queued: find why before the next run.\n${verdict.reason}`);
      for (const { entry, keys } of culprits) await eject(entry, failureReason(verdict, keys) || verdict.reason);
      list = kept.filter((entry) => !culprits.some((culprit) => culprit.entry === entry));
      if (!list.length) return outcome;
      continue;
    }
    if (await ops.merge(prepared, verdict)) {
      outcome.merged.push(...kept);
      return outcome;
    }
    moves += 1;
    if (moves > MAX_MAIN_MOVES) throw new QueueStop("main keeps moving: someone else pushes to it");
    list = kept;
  }
}

/**
 * The branches that turn a batch red, each with the failures it brings: the first one without which the branches before it are
 * green, then the same again on the others. failuresOf(entries) repeats only what failed, so a step costs seconds, not a run.
 * Returns { culprits: [{ entry, keys }], isMainRed }; no culprit when main alone fails the same way, or when nothing fails again.
 */
export async function findCulprits(entries, failuresOf) {
  const onMain = await failuresOf([]);
  const added = async (list) => (list.length ? [...await failuresOf(list)].filter((key) => !onMain.has(key)) : []);
  const culprits = [];
  let rest = entries;
  for (let keys = await added(rest); keys.length;) {
    let [green, red] = [0, rest.length];
    while (red - green > 1) {
      const middle = Math.ceil((green + red) / 2);
      const found = await added(rest.slice(0, middle));
      if (found.length) [red, keys] = [middle, found];
      else green = middle;
    }
    const entry = rest[red - 1];
    culprits.push({ entry, keys });
    rest = rest.filter((other) => other !== entry);
    keys = await added(rest);
  }
  return { culprits, isMainRed: onMain.size > 0 };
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
  return steps.map(({ name, ok, counts, flaky, provenAt, durationMs }) => {
    const detail = counts ? ` ${counts.passed} passed${counts.failed && !ok ? `, ${counts.failed} failed` : ""}${flaky?.length ? `, ${flaky.length} passed on rerun` : ""}` : "";
    return `${name} ${ok ? "ok" : "FAILED"}${detail} (${provenAt ? `reused from the proof of ${provenAt.slice(0, 16)}Z` : `${Math.round(durationMs / 1000)} s`})`;
  }).join(" · ");
}

const MAX_LISTED = 10;

/**
 * What to say of a failure that its second run confirmed, while the run goes on: { text, agents }, agents being the authors to tell.
 * red: { step, failures: [{ id, title, error }], logDir }. entries: [{ branch, sha, agent }], agent null when unknown.
 */
export function describeRed(red, { entries }) {
  const lines = red.failures.slice(0, MAX_LISTED).flatMap(({ id, title, error }) => {
    return [`- ${id}${title === id ? "" : ` ${title}`}`, ...(error ? [`  error: ${error}`] : [])];
  });
  if (red.failures.length > MAX_LISTED) lines.push(`- … ${red.failures.length - MAX_LISTED} more`);
  const branches = entries.map(({ branch, sha, agent }) => `${branch}@${sha.slice(0, 8)} (${agent || "author unknown"})`).join(", ");
  return { agents: [...new Set(entries.map(({ agent }) => agent).filter(Boolean))], text: [`RED in ${red.step}, confirmed by a second run. The run goes on to its end, to name every failure. The queue then takes out the branch that causes it, and the others go on.`, ...lines, `Branches of the batch: ${branches}`, `Logs on the CI machine: ${red.logDir}`].join("\n") };
}

const stepKeys = (step) => (step.failures.length ? step.failures.map((failure) => `${step.name} ${failure.id.replace(/:\d+$/, "")}`) : [step.name]);

/** The failures of a verdict, without the line numbers that another tree moves. A step that names no test counts as one. */
export const failureKeys = (verdict) => new Set(verdict.isExportProblem ? ["public export"] : verdict.steps.filter((step) => !step.ok).flatMap(stepKeys));

/** keys: only these failures; all of them without it. */
export function failureReason(verdict, keys = null) {
  const kept = (step) => (keys ? { ...step, failures: step.failures.filter((failure) => keys.includes(stepKeys({ ...step, failures: [failure] })[0])) } : step);
  const lines = verdict.steps.filter((step) => !step.ok && (!keys || stepKeys(step).some((key) => keys.includes(key)))).map(kept).flatMap((step) => {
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
