// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LONG_SPECS, longSpecsFirst } from "../e2e/long-specs.mjs";
import { quarantineProjects } from "../e2e/quarantine.mjs";

const E2E = path.resolve(import.meta.dirname, "../e2e");

test("long specs: each listed file exists, once", () => {
  const files = LONG_SPECS.flat();
  assert.deepEqual(files.filter((file) => !fs.existsSync(path.join(E2E, file))), []);
  assert.equal(new Set(files).size, files.length);
});

test("long specs: they run in first projects, the longest first, that take the options of main, which leaves them out", () => {
  const quarantined = { id: "e2e/a.spec.mjs:1", title: "t" };
  const [longest, long, main, quarantine] = longSpecsFirst(quarantineProjects({ retries: 2, tests: [quarantined] }, { browserName: "webkit" }), [["x.spec.mjs"], ["y.spec.mjs"]]);
  assert.deepEqual([longest.name, long.name, main.name, quarantine.name], ["long-1", "long-2", "main", "quarantine"]);
  assert.deepEqual([longest.testMatch, long.testMatch, main.testIgnore, quarantine.testIgnore], [["**/x.spec.mjs"], ["**/y.spec.mjs"], ["**/x.spec.mjs", "**/y.spec.mjs"], undefined]);
  assert.deepEqual([long.use, long.grepInvert], [main.use, main.grepInvert]);
});

test("long specs: without projects (--browser), nothing changes", () => {
  assert.equal(longSpecsFirst(undefined), undefined);
});
