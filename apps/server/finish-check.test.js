// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { encodeConfig } from "./agent-guardrails.js";
import { acquireLockAsync, tryLock } from "./check-lock.js";
import { checkFinishRules as checkWithMachineLock, MAX_CONSECUTIVE_BLOCKS, runCommand } from "./finish-check.js";
import { handleHook } from "./guardrail-hook.js";

// The real machine-wide lock would make these tests wait for other agents' checks.
const freeLock = async () => () => {};
const checkFinishRules = (options) => checkWithMachineLock({ lock: freeLock, ...options });
const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "guardrail-hook.js");

async function repo(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "finish-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
  await fs.writeFile(path.join(dir, "CHANGELOG.md"), "# Changes\n");
  await fs.writeFile(path.join(dir, "sum.js"), "export const sum = (a, b) => a + b;\n");
  await fs.writeFile(path.join(dir, "sum.test.js"), "import assert from 'node:assert'; import test from 'node:test'; import { sum } from './sum.js'; test('sum', () => assert.equal(sum(1, 2), 3));\n");
  await fs.writeFile(path.join(dir, "other.js"), "export const other = 1;\n");
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", type: "module" }));
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return { dir, git };
}

test("nothing runs when no file changed", async (t) => {
  const { dir } = await repo(t);
  const calls = [];
  const result = await checkFinishRules({ cwd: dir, rules: { tests: true, version: true, commands: ["false"] }, run: async (command, args, options) => { calls.push(command); return runCommand(command, args, options); } });
  assert.equal(result.ok, true);
  assert.equal(result.skipped, "no-change");
  assert.ok(calls.every((command) => command.startsWith("git")), "only git looked at the tree");
});

test("version rule: a changelog fragment stands in for the bump, its README does not", async (t) => {
  const { dir } = await repo(t);
  await fs.mkdir(path.join(dir, "changelog.d"));
  await fs.writeFile(path.join(dir, "changelog.d", "README.md"), "How to\n");
  const refused = await checkFinishRules({ cwd: dir, rules: { version: true } });
  assert.match(refused.reasons.join(), /Bump the version/);
  await fs.writeFile(path.join(dir, "changelog.d", "fix.json"), "{}");
  const passed = await checkFinishRules({ cwd: dir, rules: { version: true }, state: refused.state });
  assert.equal(passed.ok, true, passed.reasons.join("\n"));
});

test("targeted tests, version and changelog, custom commands; refusal then success", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "sum.js"), "export const sum = (a, b) => a - b;\n");
  const rules = { tests: true, version: true, commands: ["test -f READY"] };
  const failed = await checkFinishRules({ cwd: dir, rules });
  assert.equal(failed.ok, false);
  assert.equal(failed.reasons.length, 4, failed.reasons.join("\n"));
  assert.match(failed.reasons[0], /Bump the version in package.json \(still 1\.0\.0\)/);
  assert.match(failed.reasons[1], /changelog entry \(CHANGELOG\.md\)/);
  assert.match(failed.reasons[2], /Tests fail \(node --test sum\.test\.js\)/);
  assert.match(failed.reasons[3], /`test -f READY` fails/);
  assert.equal(failed.state.blocks, 1);

  await fs.writeFile(path.join(dir, "sum.js"), "export const sum = (a, b) => a + b;\n");
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.1.0", type: "module" }));
  await fs.appendFile(path.join(dir, "CHANGELOG.md"), "- 1.1.0\n");
  await fs.writeFile(path.join(dir, "READY"), "");
  const passed = await checkFinishRules({ cwd: dir, rules, state: failed.state });
  assert.equal(passed.ok, true, passed.reasons.join("\n"));
  assert.equal(passed.state.blocks, 0);
  const again = await checkFinishRules({ cwd: dir, rules, state: passed.state });
  assert.equal(again.skipped, "unchanged", "the same tree is not checked twice");
});

test("an untested file triggers no test run, and an agent that cannot comply stops after a few tries", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "other.js"), "export const other = 2;\n");
  const ok = await checkFinishRules({ cwd: dir, rules: { tests: true } });
  assert.equal(ok.ok, true, "no test next to other.js");

  await fs.writeFile(path.join(dir, "other.js"), "export const other = 3;\n");
  let state = {};
  let result;
  for (let attempt = 1; attempt <= MAX_CONSECUTIVE_BLOCKS; attempt += 1) {
    result = await checkFinishRules({ cwd: dir, rules: { commands: ["exit 1"] }, state });
    state = result.state;
  }
  assert.equal(result.ok, false);
  assert.equal(result.isGivingUp, true);
  const after = await checkFinishRules({ cwd: dir, rules: { commands: ["exit 1"] }, state });
  assert.deepEqual([after.ok, after.skipped], [true, "given-up"], "the same tree is not refused again once given up");
});

test("a failing tree is not checked again until a file changes, even an already modified one", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "other.js"), "export const other = 5;\n");
  const runs = [];
  const run = (command, args, options) => { if (!command.startsWith("git")) runs.push(command); return runCommand(command, args, options); };
  const rules = { commands: ["grep -q 6 other.js"] };
  const first = await checkFinishRules({ cwd: dir, rules, run });
  const second = await checkFinishRules({ cwd: dir, rules, run, state: first.state });
  assert.equal(second.ok, false);
  assert.equal(second.skipped, "cached");
  assert.equal(second.state.blocks, 2);
  assert.equal(runs.length, 1, "the command ran once");

  await fs.writeFile(path.join(dir, "other.js"), "export const other = 6;\n");
  const fixed = await checkFinishRules({ cwd: dir, rules, run, state: second.state });
  assert.equal(fixed.ok, true, fixed.reasons.join("\n"));
  assert.equal(runs.length, 2);
});

test("checks wait for the machine-wide lock and step aside, uncached, when it stays busy", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "other.js"), "export const other = 7;\n");
  const lockFile = path.join(dir, ".git", "check.lock");
  const holder = tryLock(lockFile, { pid: 4242, alive: () => true });
  assert.ok(holder);
  const busy = await checkWithMachineLock({ cwd: dir, rules: { commands: ["exit 1"] }, lock: () => acquireLockAsync(lockFile, { waitMs: 60, pollMs: 10, alive: () => true }) });
  assert.deepEqual([busy.ok, busy.skipped, busy.state.lastOk, busy.state.lastFail], [true, "busy", undefined, undefined]);
  holder();
  const order = [];
  const checked = await checkWithMachineLock({ cwd: dir, rules: { commands: ["exit 1"] }, lock: async () => { order.push("lock"); return () => order.push("release"); }, run: (command, args, options) => { if (!command.startsWith("git")) order.push("run"); return runCommand(command, args, options); } });
  assert.equal(checked.ok, false);
  assert.deepEqual(order, ["lock", "run", "release"]);
});

test("the whole check fits in its budget, so Claude never cancels the hook before its verdict", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "note.txt"), "changed\n");
  let clock = 0;
  const limits = [];
  const run = async (command, args, options) => {
    if (!command.startsWith("slow")) return runCommand(command, args, options);
    limits.push(options.timeoutMs);
    clock += 100_000;
    return { code: 0, output: "" };
  };
  const check = (lockWaitMs) => checkFinishRules({ cwd: dir, rules: { commands: ["slow 1", "slow 2", "slow 3", "slow 4"] }, run, budgetMs: 240_000, now: () => clock, lock: async () => { clock += lockWaitMs; return () => {}; } });
  const late = await check(0);
  assert.deepEqual(limits, [120_000, 120_000, 40_000], "the last command gets what is left, the fourth never starts");
  assert.equal(late.ok, false);
  assert.match(late.reasons[0], /more than 4 minutes/);
  const afterLongWait = await check(60_000);
  assert.equal(afterLongWait.ok, true, "time lost waiting for other checks is not the agent's fault");
  assert.equal(afterLongWait.skipped, "busy");
  assert.equal(afterLongWait.state.lastOk, undefined, "nothing is cached: the next turn checks again");
});

test("outside a repository the check steps aside", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "finish-none-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const result = await checkFinishRules({ cwd: dir, rules: { tests: true } });
  assert.deepEqual([result.ok, result.skipped], [true, "no-repository"]);
});

test("Stop hook script: exit 2 with the reasons, state kept between turns", async (t) => {
  const { dir } = await repo(t);
  await fs.writeFile(path.join(dir, "other.js"), "export const other = 4;\n");
  const stateFile = path.join(dir, ".git", "finish-state.json");
  const config = encodeConfig({ rules: { version: true }, stateFile });
  const event = JSON.stringify({ hook_event_name: "Stop", session_id: "s1", cwd: dir });
  const blocked = spawnSync(process.execPath, [HOOK, "stop", config], { input: event, encoding: "utf8" });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /cannot finish[\s\S]*Bump the version/);
  assert.equal(blocked.stdout, "Noyau guardrails: refused\n");
  assert.equal(JSON.parse(await fs.readFile(stateFile, "utf8")).s1.blocks, 1);

  const pre = spawnSync(process.execPath, [HOOK, "pre", encodeConfig({ secrets: true, danger: true })], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "cat .env" } }), encoding: "utf8" });
  assert.equal(pre.status, 2);
  assert.match(pre.stderr, /noyau-secrets\.mjs/);
  const allowed = spawnSync(process.execPath, [HOOK, "pre", encodeConfig({ secrets: true, danger: true })], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm test" } }), encoding: "utf8" });
  assert.deepEqual([allowed.status, allowed.stdout, allowed.stderr], [0, "", ""], "an allowed call adds nothing to the transcript");
});

test("hook handler lets the agent stop once it gave up, and ignores unknown kinds", async () => {
  const check = async () => ({ ok: false, isGivingUp: true, reasons: ["Tests fail"], state: {} });
  const result = await handleHook("stop", { stateFile: path.join(os.tmpdir(), `noyau-hook-${process.pid}.json`), rules: {} }, { session_id: "x" }, { check });
  assert.equal(result.exitCode, 0);
  assert.match(result.message, /stops anyway/);
  assert.deepEqual(await handleHook("other", {}, {}), { exitCode: 0 });
});
