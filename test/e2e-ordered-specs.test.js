// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Linter } from "eslint";
import { longSpecsFirst } from "../e2e/long-specs.mjs";
import { HEAVY_SPECS, isSmallRun, ORDERED_SPECS, sharedStateRule, splitByTest } from "../e2e/ordered-specs.mjs";
import { quarantineProjects } from "../e2e/quarantine.mjs";

const E2E = path.resolve(import.meta.dirname, "../e2e");
const shared = (source) => new Linter().verify(source, { plugins: { e2e: { rules: { "no-shared-state": sharedStateRule } } }, rules: { "e2e/no-shared-state": "error" }, linterOptions: { reportUnusedDisableDirectives: "off" } })
  .filter(({ fatal, ruleId }) => fatal || ruleId === "e2e/no-shared-state").map(({ message }) => /shares (.*?) between/.exec(message)?.[1] ?? message);

test("ordered specs: every spec that shares state is listed, and no other", () => {
  const specs = fs.readdirSync(E2E).filter((name) => name.endsWith(".spec.mjs"));
  assert.deepEqual(specs.filter((name) => shared(fs.readFileSync(path.join(E2E, name), "utf8")).length), [...ORDERED_SPECS].sort());
});

test("small run: up to 12 spec files named; everything, a part or a search is not one", () => {
  const files = (count) => Array.from({ length: count }, (_, index) => `e2e/s${index}.spec.mjs`);
  for (const argv of [files(1), files(12), ["e2e/a.spec.mjs:4", "e2e/a.spec.mjs:9:2", ...files(11)]]) assert.equal(isSmallRun(["node", "playwright", "test", ...argv, "--workers=8"]), true, argv.join(" "));
  for (const argv of [[], files(13), ["-g", "todo"], ["e2e/"], [...files(2), "--shard=1/4"]]) assert.equal(isSmallRun(["node", "playwright", "test", ...argv]), false, argv.join(" "));
});

test("heavy specs: each one exists, shares nothing, and keeps one worker", () => {
  const isOrdered = (file) => splitByTest([{ name: "main" }]).find(({ name }) => name === "main-ordered").testMatch.includes(`**/${file}`);
  for (const file of HEAVY_SPECS) assert.deepEqual([fs.existsSync(path.join(E2E, file)), ORDERED_SPECS.includes(file), isOrdered(file)], [true, false, true], file);
});

test("shared state: variables, changed objects, hooks, order and fixed ports are refused", () => {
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
  const projects = splitByTest(longSpecsFirst(quarantineProjects({ retries: 2, tests: [quarantined] }, { browserName: "webkit" }), ["x.spec.mjs", "y.spec.mjs"]), ["x.spec.mjs", "z.spec.mjs"]);
  const both = ["**/x.spec.mjs", "**/z.spec.mjs"];
  assert.deepEqual(projects.map(({ name, fullyParallel, testMatch, testIgnore, retries }) => [name, Boolean(fullyParallel), testMatch, testIgnore, retries]), [
    ["long-ordered", false, ["**/x.spec.mjs"], undefined, undefined],
    ["long", true, ["**/x.spec.mjs", "**/y.spec.mjs"], ["**/x.spec.mjs"], undefined],
    ["main-ordered", false, both, ["**/x.spec.mjs", "**/y.spec.mjs"], undefined],
    ["main", true, undefined, ["**/x.spec.mjs", "**/y.spec.mjs", ...both], undefined],
    ["quarantine-ordered", false, both, undefined, 2],
    ["quarantine", true, undefined, both, 2],
  ]);
  for (const project of projects) assert.deepEqual(project.use, { browserName: "webkit" });
  assert.equal(splitByTest(undefined), undefined);
});
