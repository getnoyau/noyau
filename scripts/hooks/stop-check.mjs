#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Claude Code Stop hook (.claude/settings.json): checks committed work only. When HEAD has commits ahead of origin/main
// that were not checked yet: changelog fragment, unit tests of the touched files and, when the web app changed, its build.
// Results are cached per base..HEAD, so stops without a new commit (questions, progress reports) pass at once, and
// uncommitted changes never block. Commits already on another main, or made before the agent's session, are not its own.
// A failure of the machine (no space, a socket path too long, a timeout) is never replayed from the cache. Exit 2 sends the reason back to the agent; exit 0 lets it stop. NOYAU_STOP_CHECK=0 turns it off.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CHECK_LOCK_FILE as LOCK_FILE, CHECK_LOCK_WAIT_MS as LOCK_WAIT_MS, acquireLock } from "../../apps/server/check-lock.js";
import { FRAGMENT_DIR, isFragmentPath, parseFragment } from "../changelog-fragments.mjs";
import { memoryBoundCommand } from "../memory-bound.mjs";
import { isMainScript } from "../main-script.mjs";
import { readyProblem } from "../ready.mjs";

const TEST_FILE = /(^|\/)(test\/.+\.(c|m)?js|[^/]+\.test\.(c|m)?js)$/;
const SOURCE_FILE = /\.(c|m)?jsx?$/;
const BUILD_ROOTS = /^(apps\/web|packages\/shared)\//;
const MAX_TEST_FILES = 30;
// Blocks allowed for one commit before the hook lets the agent stop with a warning (no endless loop).
const MAX_BLOCKS = 3;
const CACHE_DIR = path.join(os.tmpdir(), "noyau-stop-check-cache");
// macOS's own temporary folder is so long that a tmux socket under it passes the system's limit (104 characters).
export const tmpBase = (platform = process.platform) => (platform === "darwin" ? "/tmp" : os.tmpdir());
const ENVIRONMENT_FAILURE = /ENOSPC|No space left on device|ENAMETOOLONG|File name too long|EADDRINUSE|ENOMEM|Cannot allocate memory|EMFILE/;
export const isEnvironmentFailure = (result) => Boolean(result.timedOut || ENVIRONMENT_FAILURE.test(result.output || ""));
const TEST_TIMEOUT_MS = 150_000;
const BUILD_TIMEOUT_MS = 240_000;

const newer = (a, b) => { const [x, y] = [a, b].map((value) => String(value).split(".").map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// A branch carries a changelog fragment and leaves the version to the merge queue (docs/merge-queue.md). A commit that
// raises the version itself (a release, or a branch older than the queue) must keep package-lock.json in step.
export function versionProblems({ baseVersion, version, lockVersions, fragments = [] }) {
  const problems = [];
  for (const { file, text } of fragments) try { parseFragment(text, file); } catch (error) { problems.push(error.message); }
  if (version === baseVersion && !fragments.length) problems.push(`no changelog fragment: node scripts/changelog-fragments.mjs new --kind patch|minor|major "What changes for users." (${FRAGMENT_DIR}/README.md). Leave the version alone.`);
  if (version !== baseVersion && !newer(version, baseVersion)) problems.push(`package.json version ${version} is below origin/main's ${baseVersion}: rebase, and leave the version to the merge queue.`);
  if (lockVersions.some((value) => value !== version)) problems.push(`package-lock.json says ${lockVersions.join(" / ")}, package.json ${version}: leave both at origin/main's version.`);
  return problems;
}

// Unit tests for the touched files: changed test files, then tests that name a changed file (sibling first).
export function targetedTests(files, { exists = fs.existsSync, mentioning = () => [], limit = MAX_TEST_FILES } = {}) {
  const picked = new Set();
  for (const file of files) {
    if (file.startsWith("test/journey/") || file.endsWith(".spec.mjs")) continue;
    if (TEST_FILE.test(file)) { if (exists(file)) picked.add(file); continue; }
    if (!SOURCE_FILE.test(file)) continue;
    const stem = file.replace(/\.(c|m)?jsx?$/, "");
    for (const candidate of [`${stem}.test.js`, `${stem}.test.mjs`, `test/${path.basename(stem)}.test.js`]) if (exists(candidate)) picked.add(candidate);
    for (const candidate of mentioning(file)) picked.add(candidate);
  }
  if (files.some((file) => ["package.json", "package-lock.json", "apps/site/changelog.mjs"].includes(file) || isFragmentPath(file))) picked.add("test/changelog.test.js");
  return [...picked].filter((file) => !file.startsWith("test/journey/") && exists(file)).slice(0, limit);
}

/** Files the commits changed, deleted ones included. */
export const changedFiles = (root, base, head) => git(root, ["diff", "--name-only", base, head])?.split("\n").filter(Boolean) || [];

export const needsBuild = (files) => files.some((file) => BUILD_ROOTS.test(file));

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

export { acquireLock };

// When the agent's session began, from the first dated line of its transcript; null when that cannot be read.
export function sessionStartedAt(file) {
  if (!file) return null;
  let handle = null;
  try {
    handle = fs.openSync(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const text = buffer.toString("utf8", 0, fs.readSync(handle, buffer, 0, buffer.length, 0));
    const at = Date.parse(/"timestamp"\s*:\s*"([^"]+)"/.exec(text)?.[1] || "");
    return Number.isFinite(at) ? at : null;
  } catch { return null; } finally { if (handle !== null) fs.closeSync(handle); }
}

// Where the branch leaves the closest main: origin/main may be far behind the private or local one, and what is already
// there belongs to others. The checked-out branch itself does not count, or its own commits would never be judged.
export function judgedBase(root, head, preferred = "origin/main") {
  const current = git(root, ["symbolic-ref", "-q", "HEAD"]);
  const mains = (git(root, ["for-each-ref", "--format=%(refname)", "refs/heads/main", "refs/remotes/*/main"]) || "").split("\n").filter((ref) => ref && ref !== current);
  const bases = [...new Set([preferred, ...mains].map((ref) => git(root, ["merge-base", head, ref])).filter(Boolean))];
  const ahead = (base) => Number(git(root, ["rev-list", "--count", `${base}..${head}`]) ?? Infinity);
  return bases.sort((a, b) => ahead(a) - ahead(b))[0] || null;
}

// Result per checked commit range: { ok, problems, blocks }.
export function commitCache(directory = CACHE_DIR) {
  const file = (key) => path.join(directory, `${key.replace(/[^\w.-]/g, "_")}.json`);
  return {
    get(key) { try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch { return null; } },
    set(key, value) { fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.writeFileSync(file(key), JSON.stringify(value)); return value; },
  };
}

// What the hook does for a commit range already seen: pass, block again from the cache, or let go after MAX_BLOCKS.
export function cachedVerdict(entry) {
  if (!entry) return null;
  if (entry.ok) return { exit: 0 };
  if (entry.blocks >= MAX_BLOCKS) return { exit: 0, warning: true };
  // The machine failed, not the commit: checked again, the block count kept.
  if (entry.isEnvironment) return null;
  return { exit: 2, block: true };
}

function readHookInput() {
  try { return JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { return {}; }
}

function run(root, command, timeout) {
  const tmp = fs.mkdtempSync(path.join(tmpBase(), "nsc-"));
  // NODE_TEST_CONTEXT would make a nested node --test report to its parent and always exit 0.
  const env = { ...process.env, TMPDIR: tmp, NOYAU_STOP_CHECK: "0" };
  delete env.NODE_TEST_CONTEXT;
  try {
    const result = spawnSync(command[0], command.slice(1), { cwd: root, encoding: "utf8", timeout, env, maxBuffer: 64 * 2 ** 20 });
    return { ok: result.status === 0, timedOut: result.error?.code === "ETIMEDOUT", output: `${result.stdout || ""}${result.stderr || ""}` };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const failedTests = (output) => [...new Set([...output.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((match) => match[1]))].slice(0, 5);

function report(problems, blocks) {
  process.stderr.write(`Not done yet (stop-check on your commits ahead of origin/main, block ${blocks}/${MAX_BLOCKS}):\n- ${problems.join("\n- ")}\nFix them in a new commit, or say plainly why one cannot be fixed now.\n`);
  return 2;
}

function main() {
  if (process.env.NOYAU_STOP_CHECK === "0") return 0;
  const input = readHookInput();
  const root = git(input.cwd || process.cwd(), ["rev-parse", "--show-toplevel"]);
  if (!root || !fs.existsSync(path.join(root, "apps/site/changelog.mjs"))) return 0;
  const head = git(root, ["rev-parse", "HEAD"]);
  const base = head && (process.env.NOYAU_STOP_BASE ? git(root, ["merge-base", "HEAD", process.env.NOYAU_STOP_BASE]) : judgedBase(root, head));
  if (!head || !base || head === base) return 0;
  const startedAt = sessionStartedAt(input.transcript_path);
  // Commit times are whole seconds.
  if (startedAt && !git(root, ["rev-list", "-1", `--since=${Math.floor(startedAt / 1000)}`, `${base}..${head}`])) return 0;
  const cache = commitCache(process.env.NOYAU_STOP_CACHE_DIR || CACHE_DIR);
  const key = `${base}..${head}`;
  const cached = cache.get(key);
  const verdict = cachedVerdict(cached);
  if (verdict) {
    if (!verdict.block) { if (verdict.warning) process.stderr.write(`stop-check: ${head.slice(0, 8)} was blocked ${MAX_BLOCKS} times, letting you stop. Report these as open: ${cached.problems.join(" ")}\n`); return 0; }
    return report(cached.problems, cache.set(key, { ...cached, blocks: cached.blocks + 1 }).blocks);
  }
  const files = changedFiles(root, base, head);
  if (!files.length) return 0;

  const problems = [];
  let isEnvironment = false;
  const pkg = (text) => { try { return JSON.parse(text); } catch { return {}; } };
  const committed = (file) => pkg(git(root, ["show", `${head}:${file}`]) || "{}");
  const lock = committed("package-lock.json");
  const fragments = files.filter(isFragmentPath).map((file) => ({ file, text: git(root, ["show", `${head}:${file}`]) })).filter(({ text }) => text !== null);
  problems.push(...versionProblems({ baseVersion: pkg(git(root, ["show", `${base}:package.json`]) || "{}").version, version: committed("package.json").version, lockVersions: [lock.version, lock.packages?.[""]?.version], fragments }));

  const exists = (file) => fs.existsSync(path.join(root, file));
  // Tests importing the file: by its repository path (from test/), or as ./name from its own folder.
  const mentioning = (file) => {
    const directory = path.dirname(file);
    const fromTest = git(root, ["grep", "-l", "-F", file, "--", "test/*.js", "test/*.mjs"])?.split("\n") || [];
    const sibling = git(root, ["grep", "-l", "-F", `./${path.basename(file)}`, "--", `${directory}/*.test.js`, `${directory}/*.test.mjs`])?.split("\n") || [];
    return [...sibling, ...fromTest].filter(Boolean);
  };
  const tests = targetedTests(files, { exists, mentioning });
  // npm run ready has just done the same on this very commit.
  if (readyProblem("", head) && (tests.length || needsBuild(files))) {
    const release = acquireLock(process.env.NOYAU_STOP_LOCK_FILE || LOCK_FILE);
    if (!release) {
      // Not cached: the next stop checks this commit again.
      process.stderr.write(`stop-check: another agent's check held the machine for ${LOCK_WAIT_MS / 1000} s; tests and build skipped for ${head.slice(0, 8)}. Run them yourself before reporting.\n`);
      return problems.length ? report(problems, 1) : 0;
    }
    try {
      if (tests.length) {
        const result = run(root, memoryBoundCommand([process.execPath, "--test", "--test-reporter=tap", "--test-concurrency=4", ...tests]), TEST_TIMEOUT_MS);
        isEnvironment ||= !result.ok && isEnvironmentFailure(result);
        if (result.timedOut) problems.push(`Unit tests timed out after ${TEST_TIMEOUT_MS / 1000} s: ${tests.join(" ")}`);
        else if (!result.ok) problems.push(`Unit tests fail (node --test ${tests.join(" ")}): ${failedTests(result.output).join("; ") || result.output.slice(-600)}`);
      }
      if (needsBuild(files)) {
        // Same vite build as npm run build, into a temporary folder: the live checkout's dist is never swapped under the server.
        const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-stop-build-"));
        try {
          const result = run(root, memoryBoundCommand([process.execPath, path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"]), BUILD_TIMEOUT_MS);
          isEnvironment ||= !result.ok && isEnvironmentFailure(result);
          if (!result.ok) problems.push(`Web build fails (apps/web changed): ${result.timedOut ? "timed out" : result.output.trim().slice(-600)}`);
        } finally {
          fs.rmSync(outDir, { recursive: true, force: true });
        }
      }
    } finally {
      release();
    }
  }

  const blocks = problems.length ? (cached?.blocks || 0) + 1 : 0;
  cache.set(key, { ok: !problems.length, problems, blocks, ...(isEnvironment ? { isEnvironment } : {}) });
  return problems.length ? report(problems, blocks) : 0;
}

if (isMainScript(import.meta.url)) process.exitCode = main();
