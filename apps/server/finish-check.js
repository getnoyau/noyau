// SPDX-License-Identifier: AGPL-3.0-only
// Project rules an agent must satisfy before it ends a turn: targeted tests, a build when the interface changed,
// a version and changelog bump, custom commands. Fast by design: nothing runs when no file changed since the last
// passing check, and every command has a time limit.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { finishRules } from "../../packages/shared/agent-guardrails.js";
import { acquireLockAsync } from "./check-lock.js";

const TEST_TIMEOUT_MS = 120_000;
const BUILD_TIMEOUT_MS = 300_000;
const COMMAND_TIMEOUT_MS = 120_000;
const GIT_TIMEOUT_MS = 15_000;
// Waiting this long for the machine's lock explains a check that ran out of time: not the project's fault.
const LONG_LOCK_WAIT_MS = 30_000;
const OUTPUT_TAIL_CHARS = 1_500;
const MAX_OUTPUT_CHARS = 200_000;
// After this many refusals in a row the agent may stop anyway: a rule it cannot satisfy must not trap it forever.
export const MAX_CONSECUTIVE_BLOCKS = 3;
const SOURCE_FILE = /\.(c|m)?(j|t)sx?$/;
const TEST_FILE = /\.test\.(c|m)?(j|t)sx?$/;
const NODE_TEST_FILE = /\.test\.(c|m)?js$/;
const FRAGMENT_FILE = /^(changelog\.d|\.changeset)\/(?!README\.md$)[^/]+\.(json|md)$/i;
const INTERFACE_FILE = /\.(jsx|tsx|vue|svelte|css|scss|less|html)$/;

/** Runs a command without a shell (unless asked), kills its process group on timeout. Resolves { code, output }. */
export function runCommand(command, args, { cwd, timeoutMs, shell = false } = {}) {
  return new Promise((resolve) => {
    let output = "";
    let isTimedOut = false;
    // Inside a test runner, NODE_TEST_CONTEXT would make a nested `node --test` report to the parent instead of failing.
    const { NODE_TEST_CONTEXT: _testContext, ...env } = process.env;
    const child = spawn(command, args, { cwd, shell, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...env, CI: "1" } });
    const collect = (chunk) => { output = `${output}${chunk}`.slice(-MAX_OUTPUT_CHARS); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(() => {
      isTimedOut = true;
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }, timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); resolve({ code: 127, output: error.message }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: isTimedOut ? 124 : code ?? 1, output: isTimedOut ? `${output}\n[stopped after ${Math.round(timeoutMs / 1000)} s]` : output });
    });
  });
}

/**
 * Checks the project rules in cwd. state ({ base, versionBase, lastOk, lastFail, blocks }) is read and returned updated:
 * the caller stores it between turns. A result is kept per HEAD and working tree: a failing check is not run again
 * until something changes. Tests, build and commands take the machine-wide check lock (check-lock.js).
 * budgetMs bounds the whole check, lock included: a Claude hook is cancelled after its timeout and its verdict lost.
 * Resolves { ok, skipped, reasons, state }.
 */
export async function checkFinishRules({ cwd, rules: rawRules, state = {}, run = runCommand, lock = acquireLockAsync, budgetMs = Infinity, now = Date.now } = {}) {
  const deadline = now() + budgetMs;
  const rules = finishRules(rawRules);
  const git = async (args) => {
    const result = await run("git", args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
    return result.code === 0 ? result.output.trim() : null;
  };
  const top = await git(["rev-parse", "--show-toplevel"]);
  if (!top) return { ok: true, skipped: "no-repository", reasons: [], state };
  const head = await git(["rev-parse", "HEAD"]) || "";
  const fingerprint = await workTreeFingerprint({ git, run, top, head });
  if (state.lastOk === fingerprint) return { ok: true, skipped: "unchanged", reasons: [], state: { ...state, blocks: 0 } };
  if (state.lastFail?.fingerprint === fingerprint) {
    // Already refused MAX_CONSECUTIVE_BLOCKS times for this exact state: let the agent stop.
    if (Number(state.blocks) >= MAX_CONSECUTIVE_BLOCKS) return { ok: true, skipped: "given-up", reasons: [], state };
    return blocked(state.lastFail.reasons, state, { fingerprint, skipped: "cached" });
  }
  const firstBase = state.base || await startingPoint(git) || head;
  const versionBase = state.versionBase || firstBase;
  const changed = await changedFiles(git, firstBase);
  if (!changed.length) return { ok: true, skipped: "no-change", reasons: [], state: { ...state, base: firstBase, versionBase, lastOk: fingerprint, blocks: 0 } };

  const reasons = [];
  const packageJson = await readJson(path.join(top, "package.json"));
  if (rules.version) reasons.push(...await versionReasons({ git, versionBase, changed, packageJson }));
  const tests = rules.tests ? await targetedTests(top, changed) : [];
  const build = rules.build && packageJson?.scripts?.build && changed.some((file) => INTERFACE_FILE.test(file));
  if (tests.length || build || rules.commands.length) {
    const lockedAt = now();
    const release = await lock();
    const waitedMs = now() - lockedAt;
    // Machine busy with other checks for too long: the rules are not checked and nothing is cached, the next turn tries again.
    if (!release) return reasons.length ? blocked(reasons, { ...state, base: firstBase, versionBase }, { skipped: "busy" }) : { ok: true, skipped: "busy", reasons, state: { ...state, base: firstBase, versionBase } };
    const checks = [
      ...(tests.length ? [{ command: process.execPath, args: ["--test", ...tests], timeoutMs: TEST_TIMEOUT_MS, failure: `Tests fail (node --test ${tests.join(" ")})` }] : []),
      ...(build ? [{ command: "npm", args: ["run", "build"], timeoutMs: BUILD_TIMEOUT_MS, failure: "The build fails (npm run build)" }] : []),
      ...rules.commands.map((command) => ({ command, args: [], timeoutMs: COMMAND_TIMEOUT_MS, shell: true, failure: `\`${command}\` fails` })),
    ];
    let isOutOfTime = false;
    try {
      for (const { command, args, timeoutMs, shell = false, failure } of checks) {
        const leftMs = deadline - now();
        const result = leftMs > 0 ? await run(command, args, { cwd: top, timeoutMs: Math.min(timeoutMs, leftMs), shell }) : null;
        isOutOfTime = now() >= deadline;
        if (isOutOfTime) break;
        if (result.code !== 0) reasons.push(`${failure}:\n${tail(result.output)}`);
      }
    } finally {
      release();
    }
    if (isOutOfTime && waitedMs >= LONG_LOCK_WAIT_MS && !reasons.length) return { ok: true, skipped: "busy", reasons, state: { ...state, base: firstBase, versionBase } };
    if (isOutOfTime) reasons.push(`The checks take more than ${Math.round(budgetMs / 60_000)} minutes together, so they were not finished. Ask the project owner to shorten them in the project settings.`);
  }
  if (!reasons.length) return { ok: true, skipped: null, reasons, state: { ...state, base: head || firstBase, versionBase, lastOk: fingerprint, lastFail: null, blocks: 0 } };
  return blocked(reasons, { ...state, base: firstBase, versionBase }, { fingerprint });
}

// A refusal, counted per working-tree state: at MAX_CONSECUTIVE_BLOCKS the agent may stop, until something changes.
function blocked(reasons, state, { fingerprint = null, skipped = null } = {}) {
  const isSameState = !fingerprint || state.lastFail?.fingerprint === fingerprint;
  const blocks = (isSameState ? Number(state.blocks) || 0 : 0) + 1;
  const lastFail = fingerprint ? { fingerprint, reasons } : state.lastFail ?? null;
  return { ok: false, skipped, reasons, isGivingUp: blocks >= MAX_CONSECUTIVE_BLOCKS, state: { ...state, lastFail, blocks } };
}

// HEAD plus the content of uncommitted and untracked files: any edit gives a new fingerprint.
async function workTreeFingerprint({ git, run, top, head }) {
  const diff = await run("git diff HEAD --no-ext-diff --binary | git hash-object --stdin", [], { cwd: top, timeoutMs: GIT_TIMEOUT_MS, shell: true });
  const untracked = (await git(["ls-files", "--others", "--exclude-standard"]) || "").split("\n").filter(Boolean);
  const stamps = await Promise.all(untracked.map((file) => fs.stat(path.join(top, file)).then((stat) => `${file}:${stat.size}:${stat.mtimeMs}`, () => file)));
  return crypto.createHash("sha256").update([head, diff.code === 0 ? diff.output.trim() : "", ...stamps].join("\0")).digest("hex").slice(0, 16);
}

/** The message an agent reads when it may not finish yet. */
export function finishMessage(reasons) {
  return [
    "The project's rules are not met yet, so you cannot finish. Fix the following, then end your turn again:",
    ...reasons.map((reason) => `- ${reason}`),
  ].join("\n");
}

// Where this branch left the default branch (or its upstream): commits made during the task count as changes.
async function startingPoint(git) {
  for (const ref of ["@{upstream}", "origin/HEAD"]) {
    const base = await git(["merge-base", "HEAD", ref]);
    if (base) return base;
  }
  return null;
}

async function changedFiles(git, base) {
  const [tracked, untracked] = await Promise.all([
    base ? git(["diff", "--name-only", base]) : git(["diff", "--name-only", "HEAD"]),
    git(["ls-files", "--others", "--exclude-standard"]),
  ]);
  return [...new Set(`${tracked || ""}\n${untracked || ""}`.split("\n").map((line) => line.trim()).filter(Boolean))];
}

async function versionReasons({ git, versionBase, changed, packageJson }) {
  // Projects whose merge tool bumps the version: the branch carries a changelog fragment instead.
  if (changed.some((file) => FRAGMENT_FILE.test(file))) return [];
  const reasons = [];
  if (packageJson?.version) {
    const before = await git(["show", `${versionBase}:package.json`]);
    let previous = null;
    try { previous = JSON.parse(before || "{}").version || null; } catch { previous = null; }
    if (previous && previous === packageJson.version) reasons.push(`Bump the version in package.json (still ${previous}).`);
  }
  const changelogs = (await git(["ls-files"]) || "").split("\n").filter((file) => /changelog/i.test(path.basename(file)) && !TEST_FILE.test(file));
  if (changelogs.length && !changed.some((file) => changelogs.includes(file))) reasons.push(`Add a changelog entry (${changelogs.slice(0, 2).join(" or ")}).`);
  return reasons;
}

// Tests next to the changed files (foo.js -> foo.test.js), plus changed test files; only what Node can run directly.
async function targetedTests(top, changed) {
  const tests = new Set();
  for (const file of changed) {
    if (NODE_TEST_FILE.test(file)) { tests.add(file); continue; }
    if (!SOURCE_FILE.test(file)) continue;
    const stem = file.replace(SOURCE_FILE, "");
    for (const extension of [".test.js", ".test.mjs", ".test.cjs"]) tests.add(`${stem}${extension}`);
  }
  const existing = [];
  for (const file of tests) if (await fs.stat(path.join(top, file)).then((stat) => stat.isFile(), () => false)) existing.push(file);
  return existing.sort();
}

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { return null; }
}

function tail(output) {
  const text = String(output || "").trim();
  return text.length > OUTPUT_TAIL_CHARS ? `…${text.slice(-OUTPUT_TAIL_CHARS)}` : text;
}
