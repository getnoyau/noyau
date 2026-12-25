// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LONG_SPECS, longSpecsFirst } from "../e2e/long-specs.mjs";
import { quarantineProjects } from "../e2e/quarantine.mjs";

const E2E = path.resolve(import.meta.dirname, "../e2e");

test("long specs: each listed file exists, once", () => {
  assert.deepEqual(LONG_SPECS.filter((file) => !fs.existsSync(path.join(E2E, file))), []);
  assert.equal(new Set(LONG_SPECS).size, LONG_SPECS.length);
});

test("long specs: they run in a first project that takes the options of main, which leaves them out", () => {
  const quarantined = { id: "e2e/a.spec.mjs:1", title: "t" };
  const [long, main, quarantine] = longSpecsFirst(quarantineProjects({ retries: 2, tests: [quarantined] }, { browserName: "webkit" }), ["x.spec.mjs"]);
  assert.deepEqual([long.name, main.name, quarantine.name], ["long", "main", "quarantine"]);
  assert.deepEqual([long.testMatch, main.testIgnore, quarantine.testIgnore], [["**/x.spec.mjs"], ["**/x.spec.mjs"], undefined]);
  assert.deepEqual([long.use, long.grepInvert], [main.use, main.grepInvert]);
});

test("long specs: without projects (--browser), nothing changes", () => {
  assert.equal(longSpecsFirst(undefined), undefined);
});
