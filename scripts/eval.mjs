#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Runs an eval set of evals/<feature>/ against the real LLM path and prints pass@1 and pass^k.
// Spends quota (local model, LLM proxy or an engine account): never part of npm test. See evals/README.md.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatReport, loadSuite, runSuite, summarize, trialCount } from "../apps/server/evals/eval-runner.js";
import { FEATURES, gradeWith } from "../apps/server/evals/features.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_LLM_EVAL_PORT = 8111;
const USAGE = `Usage: node scripts/eval.mjs <${Object.keys(FEATURES).join("|")}> [options]
  --trials <n>        trials per case (default 3)
  --case <id>         run one case only (repeatable)
  --engine <engine>   task-review: reviewing engine (claude, codex, antigravity; default claude)
  --model <id>        task-review: model of that engine
  --grader <engine>   also grade rubric cases with this engine (model grader)
  --llm-url <url>     task-autoclose: chat completions URL (default NOYAU_LLM_PROXY_URL or the local proxy)
  --data-dir <dir>    todo-triage: Noyau data folder holding the local model (default .data)
  --concurrency <n>   trials run at once (default 1)
  --json <file>       also write the full results as JSON`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      trials: { type: "string" }, case: { type: "string", multiple: true }, engine: { type: "string" }, model: { type: "string" },
      grader: { type: "string" }, "llm-url": { type: "string" }, "data-dir": { type: "string" }, concurrency: { type: "string" },
      json: { type: "string" }, help: { type: "boolean" },
    },
  });
  const feature = FEATURES[positionals[0]];
  if (!feature || values.help) {
    console.log(USAGE);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const suite = await loadSuite(path.join(ROOT, "evals", feature.name));
  const cases = values.case?.length ? suite.cases.filter((item) => values.case.includes(item.id)) : suite.cases;
  if (!cases.length) throw new Error(`No case matches ${values.case.join(", ")}.`);

  const { TaskReviewerRunner } = await import("../apps/server/task-reviewer-runner.js");
  const reviewer = new TaskReviewerRunner();
  const context = { reviewer, engine: values.engine || "claude", model: values.model || null, llmUrl: values["llm-url"] || null, localLlm: null };
  if (feature.name === "todo-triage") {
    const { LocalLlm } = await import("../apps/server/local-llm.js");
    context.localLlm = new LocalLlm({ dataDir: path.resolve(values["data-dir"] || path.join(ROOT, ".data")), port: LOCAL_LLM_EVAL_PORT });
  }
  const grade = values.grader ? (prompt) => reviewer.run({ engine: values.grader, prompt }) : null;
  const trials = trialCount(values.trials);
  console.log(`Running ${feature.name}: ${cases.length} cases × ${trials} trials…`);
  try {
    const results = await runSuite({
      cases, trials, concurrency: Number(values.concurrency) || 1,
      attempt: (item) => feature.attempt(item, context),
      grade: (item, output) => gradeWith(feature, item, output, { grade }),
      onTrial: ({ caseId, index, result }) => process.stderr.write(`${result.pass ? "✓" : "✗"} ${caseId} #${index + 1}\n`),
    });
    console.log(formatReport(feature.name, results));
    if (values.json) await fs.writeFile(values.json, `${JSON.stringify({ feature: feature.name, at: new Date().toISOString(), summary: summarize(results), results }, null, 2)}\n`);
  } finally {
    await context.localLlm?.stopAndWait();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
