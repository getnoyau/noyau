// SPDX-License-Identifier: AGPL-3.0-only
// Eval runner: every case is tried `trials` times against a subject (an LLM feature), each trial is graded,
// and the report gives pass@1 (share of passing trials) and pass^k (share of cases that pass on every trial).
import fs from "node:fs/promises";
import path from "node:path";

export const DEFAULT_TRIALS = 3;
export const MAX_TRIALS = 10;
const DEFAULT_CONCURRENCY = 1;
const MAX_OUTPUT_CHARS = 4000;
const MAX_REASON_CHARS = 300;

/** Reads `<dir>/cases.json`; a case's `context` and `diff` fields are resolved into its data. */
export async function loadSuite(dir) {
  const suite = JSON.parse(await fs.readFile(path.join(dir, "cases.json"), "utf8"));
  const contexts = suite.contexts || {};
  const cases = [];
  for (const item of suite.cases || []) {
    const resolved = { ...item };
    if (item.context) {
      if (!contexts[item.context]) throw new Error(`Case ${item.id}: unknown context "${item.context}".`);
      Object.assign(resolved, contexts[item.context], { ...item });
    }
    if (item.diff) resolved.patch = await fs.readFile(path.join(dir, item.diff), "utf8");
    cases.push(resolved);
  }
  return { ...suite, cases };
}

/** Clamps the trial count to 1..MAX_TRIALS. */
export function trialCount(value) {
  const count = Number.parseInt(value ?? DEFAULT_TRIALS, 10);
  return Number.isInteger(count) && count >= 1 ? Math.min(count, MAX_TRIALS) : DEFAULT_TRIALS;
}

function clip(value, max = MAX_OUTPUT_CHARS) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  return text && text.length > max ? `${text.slice(0, max)}…` : text;
}

async function runTrial({ item, index, attempt, grade }) {
  const started = Date.now();
  try {
    const output = await attempt(item, index);
    const checks = (await grade(item, output)).filter(Boolean);
    return { pass: checks.length > 0 && checks.every((check) => check.pass !== false), checks, output: clip(output), durationMs: Date.now() - started };
  } catch (error) {
    return { pass: false, checks: [{ name: "run", pass: false, detail: clip(error?.message || String(error), MAX_REASON_CHARS) }], output: null, error: true, durationMs: Date.now() - started };
  }
}

/**
 * Runs every case `trials` times.
 * attempt(case, trialIndex) -> the subject's output; grade(case, output) -> [{ name, pass, detail }].
 * A trial passes when every check passes; a check with pass: null (not graded) does not fail it.
 */
export async function runSuite({ cases, trials = DEFAULT_TRIALS, attempt, grade, concurrency = DEFAULT_CONCURRENCY, onTrial = () => {} }) {
  const count = trialCount(trials);
  const jobs = cases.flatMap((item) => Array.from({ length: count }, (_, index) => ({ item, index })));
  const byCase = new Map(cases.map((item) => [item.id, Array(count)]));
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const result = await runTrial({ ...job, attempt, grade });
      byCase.get(job.item.id)[job.index] = result;
      onTrial({ caseId: job.item.id, index: job.index, result });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker));
  return cases.map((item) => ({ id: item.id, trials: byCase.get(item.id) }));
}

/** pass@1: passing trials over all trials. pass^k: cases that passed every one of their k trials. */
export function summarize(results) {
  const trials = results.flatMap((item) => item.trials);
  const passed = trials.filter((trial) => trial.pass).length;
  const constant = results.filter((item) => item.trials.length && item.trials.every((trial) => trial.pass)).length;
  const k = results[0]?.trials.length || 0;
  return {
    cases: results.length,
    trials: k,
    passAt1: trials.length ? passed / trials.length : 0,
    passHatK: results.length ? constant / results.length : 0,
    flaky: results.filter((item) => item.trials.some((trial) => trial.pass) && !item.trials.every((trial) => trial.pass)).map((item) => item.id),
    failing: results.filter((item) => !item.trials.some((trial) => trial.pass)).map((item) => item.id),
  };
}

const percent = (value) => `${Math.round(value * 1000) / 10}%`;

export function formatReport(feature, results) {
  const summary = summarize(results);
  const lines = [
    `${feature}: ${summary.cases} cases × ${summary.trials} trials`,
    `pass@1 ${percent(summary.passAt1)}   pass^${summary.trials} ${percent(summary.passHatK)}`,
  ];
  for (const item of results) {
    const marks = item.trials.map((trial) => (trial.pass ? "✓" : "✗")).join("");
    const failed = item.trials.find((trial) => !trial.pass);
    const why = failed ? failed.checks.filter((check) => check.pass === false).map((check) => `${check.name}: ${check.detail || "failed"}`).join("; ") : "";
    lines.push(`  ${marks}  ${item.id}${why ? `  — ${why}` : ""}`);
  }
  return lines.join("\n");
}

/** Grades an output against a rubric with a model: run(prompt) returns its raw reply. */
export async function modelGrade({ rubric, input, output, run }) {
  const prompt = [
    "You grade the output of an AI feature against a rubric. Be strict: pass only when the rubric is clearly met.",
    `Rubric: ${rubric}`,
    `Input:\n${clip(input, 6000)}`,
    `Output:\n${clip(output, 6000)}`,
    "Reply with one JSON object and nothing else: {\"pass\":true|false,\"reason\":\"one sentence\"}",
  ].join("\n\n");
  const reply = String(await run(prompt));
  const match = reply.match(/\{[^{}]*"pass"[^{}]*\}/);
  if (!match) return { name: "model", pass: false, detail: "The grader returned no verdict." };
  try {
    const verdict = JSON.parse(match[0]);
    return { name: "model", pass: verdict.pass === true, detail: clip(String(verdict.reason || ""), MAX_REASON_CHARS) };
  } catch {
    return { name: "model", pass: false, detail: "The grader returned an unreadable verdict." };
  }
}
