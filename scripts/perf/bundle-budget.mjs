#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// CI guard: fails when the JS + CSS or the language table loaded before first paint (gzip) exceeds its budget by more than the tolerance.
// Run after `npm run build -- --manifest`. Lower the budget when a change shrinks the bundle; raise it only on purpose.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureBundles } from './bundles.mjs';
import { isMainScript } from "../main-script.mjs";

const budgetFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bundle-budget.json');

export function checkBudget(report, budget) {
  const check = (actual, allowed) => {
    const limit = Math.round(allowed * (1 + budget.tolerance));
    return { ok: actual <= limit, actual, budget: allowed, limit };
  };
  const language = check(report.languageTable?.gzip || 0, budget.languageTableGzipBytes);
  // A build whose tables are no longer found would otherwise pass for free.
  return { ...check(report.initial.gzip, budget.initialGzipBytes), language: { ...language, ok: Boolean(report.languageTable) && language.ok } };
}

if (isMainScript(import.meta.url)) {
  const report = measureBundles(path.resolve(process.argv[2] || 'dist'));
  const result = checkBudget(report, JSON.parse(fs.readFileSync(budgetFile, 'utf8')));
  const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
  console.log(`Initial JS + CSS: ${kb(result.actual)} gzip (budget ${kb(result.budget)}, limit ${kb(result.limit)})`);
  for (const chunk of report.chunks.filter((item) => item.initial)) console.log(`  ${chunk.file}  ${kb(chunk.gzip)} gzip`);
  console.log(`First language table: ${kb(result.language.actual)} gzip (budget ${kb(result.language.budget)}, limit ${kb(result.language.limit)})`);
  if (!result.language.ok) {
    console.error('First language table missing or over budget: scripts/first-texts.mjs decides which texts it holds.');
    process.exitCode = 1;
  }
  if (!result.ok) {
    console.error(`Initial bundle over budget by ${kb(result.actual - result.limit)}: load the new code on demand (React.lazy / import()) or update scripts/perf/bundle-budget.json deliberately.`);
    process.exit(1);
  }
}
