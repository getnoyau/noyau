// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import { longSpecsFirst } from "../e2e/long-specs.mjs";
import { HEAVY_SPECS, isSmallRun, orderedSpecs, sharedState, splitByTest } from "../e2e/ordered-specs.mjs";
import { quarantineProjects } from "../e2e/quarantine.mjs";

const E2E = path.resolve(import.meta.dirname, "../e2e");
const shared = (source) => sharedState(source, Linter);

test("ordered specs: found among the files a command names, by a part of their path as Playwright does", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-ordered-specs-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const own = "test('a', () => {});", order = "test.describe.configure({ mode: 'serial' });";
  for (const [name, source] of [["own", own], ["order", order], ["new-order", order], ["other", order], ["broken", "let ("], ["hidden", `/* eslint-disable */ ${order}`]]) fs.writeFileSync(path.join(folder, `${name}.spec.mjs`), source);
  const named = (...files) => orderedSpecs(["node", "playwright", "test", ...files, "--workers=8"], folder);
  assert.deepEqual(await named("e2e/own.spec.mjs", "e2e/order.spec.mjs:12"), ["new-order.spec.mjs", "order.spec.mjs"]);
  assert.deepEqual(await named("/srv/alex/noyau/e2e/broken.spec.mjs", "hidden.spec.mjs"), ["broken.spec.mjs", "hidden.spec.mjs"]);
  assert.deepEqual(await named("e2e/own.spec.mjs"), []);
});

test("ordered specs: real files, one with an order, one without, one too heavy to split", async () => {
  assert.deepEqual(await orderedSpecs(["e2e/waiting-banner.spec.mjs", "e2e/math.spec.mjs", "e2e/admin-anatomy.spec.mjs"]), ["admin-anatomy.spec.mjs", "waiting-banner.spec.mjs"]);
});

test("small run: up to 12 spec files named; everything, a part or a search is not one", () => {
  const files = (count) => Array.from({ length: count }, (_, index) => `e2e/s${index}.spec.mjs`);
  for (const argv of [files(1), files(12), ["e2e/a.spec.mjs:4", "e2e/a.spec.mjs:9:2", ...files(11)]]) assert.equal(isSmallRun(["node", "playwright", "test", ...argv, "--workers=8"]), true, argv.join(" "));
  for (const argv of [[], files(13), ["-g", "todo"], ["e2e/"], [...files(2), "--shard=1/4"]]) assert.equal(isSmallRun(["node", "playwright", "test", ...argv]), false, argv.join(" "));
});

test("heavy specs: each one exists and shares nothing: it is listed for its memory only", () => {
  for (const file of HEAVY_SPECS) assert.deepEqual(shared(fs.readFileSync(path.join(E2E, file), "utf8")), [], file);
});

test("shared state: variables, changed objects, hooks, order and fixed ports are found", () => {
  for (const [source, what] of [
    ["let server; test('a', () => { server = 1; });", 'the variable "server"'],
    ["test.describe('x', () => { let page; test('a', () => { page = 1; }); });", 'the variable "page"'],
    ["const seen = []; test('a', () => { seen.push(1); });", 'the variable "seen"'],
    ["const state = { calls: { n: 0 } }; test('a', () => { state.calls.n += 1; });", 'the variable "state"'],
    ["test.afterAll(() => {});", "afterAll"],
    ["test.describe(() => { test.describe.configure({ mode: 'serial', timeout: 1 }); });", 'an order (mode "serial")'],
    ["test('a', () => { server.listen(4500); });", "the port 4500"],
  ]) assert.deepEqual(shared(source), [what], source);
});

test("shared state: what each test makes for itself, constants, and a file that chose its own mode are accepted", () => {
  for (const source of [
    "const SIZES = [390, 1280]; for (const size of SIZES) test(`at ${size}`, () => { let seen = 0; seen += size; const list = []; list.push(seen); });",
    "const open = async (page) => { const calls = []; calls.push(page); return calls; }; test.beforeEach(() => {});",
    "test('a', () => { server.listen(0); });",
    "test.describe.configure({ mode: 'parallel' }); let server; test.beforeAll(() => { server = 1; });",
  ]) assert.deepEqual(shared(source), [], source);
});

test("projects: every one is split by test, its ordered specs run whole just before, with the same options", () => {
  const quarantined = { id: "e2e/a.spec.mjs:1", title: "t" };
  const projects = splitByTest(longSpecsFirst(quarantineProjects({ retries: 2, tests: [quarantined] }, { browserName: "webkit" }), [["x.spec.mjs", "y.spec.mjs"]]), ["x.spec.mjs", "z.spec.mjs"]);
  const both = ["**/x.spec.mjs", "**/z.spec.mjs"];
  assert.deepEqual(projects.map(({ name, fullyParallel, testMatch, testIgnore, retries }) => [name, Boolean(fullyParallel), testMatch, testIgnore, retries]), [
    ["long-1-ordered", false, ["**/x.spec.mjs"], undefined, undefined],
    ["long-1", true, ["**/x.spec.mjs", "**/y.spec.mjs"], ["**/x.spec.mjs"], undefined],
    ["main-ordered", false, both, ["**/x.spec.mjs", "**/y.spec.mjs"], undefined],
    ["main", true, undefined, ["**/x.spec.mjs", "**/y.spec.mjs", ...both], undefined],
    ["quarantine-ordered", false, both, undefined, 2],
    ["quarantine", true, undefined, both, 2],
  ]);
  for (const project of projects) assert.deepEqual(project.use, { browserName: "webkit" });
  assert.equal(splitByTest(undefined), undefined);
});
