#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Continuity test: what the next engine still knows after a switch, with Noyau's handover, the one before 0.364 and T3 Code's selection.
// Usage: node scripts/memory-continuity.mjs [--set development|control] [--tokens 6000] [--ask] [--out results.json]
// Without --ask nothing is sent to a model: it only checks which information each text still holds.
import fs from "node:fs/promises";
import { TaskReviewerRunner } from "../apps/server/task-reviewer-runner.js";
import { METHODS } from "./memory-continuity/methods.mjs";
import { controlSet, developmentSet } from "./memory-continuity/scenarios.mjs";
import { POINTS, QUESTION, scoreAnswer, scoreText } from "./memory-continuity/score.mjs";

const option = (name, fallback = null) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const tokens = Number(option("tokens", 6000));
const isAsking = process.argv.includes("--ask");
const PARALLEL = 6;
const scenarios = option("set", "development") === "control" ? controlSet() : developmentSet();
const runner = new TaskReviewerRunner({ timeoutMs: 5 * 60_000 });

const jobs = scenarios.flatMap((scenario) => Object.entries(METHODS).map(([method, build]) => ({ scenario, method, prompt: build(scenario, tokens) })));
const results = [];
async function work() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { scenario, method, prompt } = job;
    const base = { scenario: scenario.id, from: scenario.source, to: scenario.target, method, tokens: Math.round(prompt.length / 4) };
    if (!isAsking) { results.push({ ...base, ...scoreText(prompt, scenario.expect) }); continue; }
    try {
      const reply = await runner.run({ engine: scenario.target, prompt: `${prompt}\n\n${QUESTION}` });
      results.push({ ...base, ...scoreAnswer(reply, scenario.expect), reply });
    } catch (error) { results.push({ ...base, error: error.message }); }
  }
}
await Promise.all(Array.from({ length: isAsking ? PARALLEL : 1 }, work));

const summary = Object.keys(METHODS).map((method) => {
  const rows = results.filter((row) => row.method === method);
  const answered = rows.filter((row) => !row.error);
  const points = Object.fromEntries(POINTS.map((key) => [key, answered.filter((row) => row[key]).length]));
  const total = Object.values(points).reduce((sum, value) => sum + value, 0);
  return { method, answered: `${answered.length}/${rows.length}`, ...points, score: `${total}/${answered.length * POINTS.length}`, percent: answered.length ? Math.round((1000 * total) / (answered.length * POINTS.length)) / 10 : null, stale: answered.filter((row) => row.isStale).length, tokens: Math.round(rows.reduce((sum, row) => sum + row.tokens, 0) / rows.length) };
});
console.table(summary);
for (const row of results.filter((item) => item.error)) console.error(`${row.scenario} ${row.method}: ${row.error}`);
if (option("out")) await fs.writeFile(option("out"), JSON.stringify({ set: option("set", "development"), budget: tokens, isAsking, summary, results }, null, 2));
