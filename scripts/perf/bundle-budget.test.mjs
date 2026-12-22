// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { measureBundles } from './bundles.mjs';
import { checkBudget } from './bundle-budget.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noyau-bundle-budget-'));
  fs.mkdirSync(path.join(dir, '.vite'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets/index.js'), 'console.log("entry");'.repeat(50));
  fs.writeFileSync(path.join(dir, 'assets/index.css'), 'body{color:red}'.repeat(50));
  fs.writeFileSync(path.join(dir, 'assets/shared.js'), 'export const shared = 1;');
  fs.writeFileSync(path.join(dir, 'assets/fr.js'), 'export default {}');
  fs.writeFileSync(path.join(dir, 'assets/lazy.js'), 'export const lazy = "x".repeat(10000);'.repeat(100));
  fs.writeFileSync(path.join(dir, '.vite/manifest.json'), JSON.stringify({
    'index.html': { file: 'assets/index.js', css: ['assets/index.css'], isEntry: true, imports: ['_shared.js'], dynamicImports: ['src/lazy.jsx'] },
    '_shared.js': { file: 'assets/shared.js' },
    'src/locales/fr.first.js': { file: 'assets/fr.js', isDynamicEntry: true },
    'src/locales/fr.rest.js': { file: 'assets/lazy.js', isDynamicEntry: true },
    'src/lazy.jsx': { file: 'assets/lazy.js', isDynamicEntry: true, imports: ['_shared.js'] },
  }));
  return dir;
}

test('initial size counts the entry closure and its CSS, not lazy chunks', (t) => {
  const dir = fixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const report = measureBundles(dir);
  assert.equal(report.initial.files, 3);
  assert.deepEqual(report.chunks.filter((chunk) => chunk.initial).map((chunk) => chunk.file).sort(), ['assets/index.css', 'assets/index.js', 'assets/shared.js']);
  assert.equal(report.chunks.find((chunk) => chunk.file === 'assets/lazy.js').initial, false);
});

test('budget passes up to the tolerance and fails beyond it', () => {
  const report = (gzip) => ({ initial: { gzip }, languageTable: { gzip: 100 } });
  const budget = { initialGzipBytes: 1000, languageTableGzipBytes: 100, tolerance: 0.05 };
  assert.equal(checkBudget(report(1050), budget).ok, true);
  assert.equal(checkBudget(report(1051), budget).ok, false);
  assert.equal(checkBudget(report(1051), budget).limit, 1050);
});

test('a missing manifest says how to produce it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noyau-bundle-budget-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => measureBundles(dir), /--manifest/);
});

test('the language table awaited before the first paint has its own budget, and cannot go missing', (t) => {
  const dir = fixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const report = measureBundles(dir);
  assert.equal(report.languageTable.key, 'src/locales/fr.first.js');
  const budget = { initialGzipBytes: 1e6, languageTableGzipBytes: report.languageTable.gzip, tolerance: 0 };
  assert.equal(checkBudget(report, budget).language.ok, true);
  assert.equal(checkBudget(report, { ...budget, languageTableGzipBytes: report.languageTable.gzip - 1 }).language.ok, false);
  assert.equal(checkBudget({ ...report, languageTable: null }, budget).language.ok, false);
});
