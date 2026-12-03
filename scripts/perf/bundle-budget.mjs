#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// CI guard: fails when the JS + CSS loaded before first paint (gzip) exceeds the budget by more than the tolerance.
// Run after `npm run build -- --manifest`. Lower the budget when a change shrinks the bundle; raise it only on purpose.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureBundles } from './bundles.mjs';

const budgetFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bundle-budget.json');

export function checkBudget(report, budget) {
  const limit = Math.round(budget.initialGzipBytes * (1 + budget.tolerance));
  const actual = report.initial.gzip;
  return { ok: actual <= limit, actual, budget: budget.initialGzipBytes, limit };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = measureBundles(path.resolve(process.argv[2] || 'dist'));
  const result = checkBudget(report, JSON.parse(fs.readFileSync(budgetFile, 'utf8')));
  const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
  console.log(`Initial JS + CSS: ${kb(result.actual)} gzip (budget ${kb(result.budget)}, limit ${kb(result.limit)})`);
  for (const chunk of report.chunks.filter((item) => item.initial)) console.log(`  ${chunk.file}  ${kb(chunk.gzip)} gzip`);
  if (!result.ok) {
    console.error(`Initial bundle over budget by ${kb(result.actual - result.limit)}: load the new code on demand (React.lazy / import()) or update scripts/perf/bundle-budget.json deliberately.`);
    process.exit(1);
  }
}
