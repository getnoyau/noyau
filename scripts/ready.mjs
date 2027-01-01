#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// npm run ready: the quick checks of a finished branch, before it is handed over (docs/merge-queue.md). On the machine of the
// live server, so: one pass at a time, two minutes at most, no browser, and no test that starts a Noyau or stops processes.
// The result is kept for the exact commit: the merge queue refuses a commit without one.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireLock } from "../apps/server/check-lock.js";
import { changedFiles, judgedBase, needsBuild, targetedTests } from "./hooks/stop-check.mjs";
import { isMainScript } from "./main-script.mjs";

const LIMIT_MS = 120_000;
const NICE = 10;
const TEST_FILES_AT_ONCE = 4;
// A name found in more test files than this is a common word, not the function that changed.
const MAX_FILES_PER_NAME = 12;
const MIN_NAME_CHARS = 5;
// Rules that read every source or document, so no changed file is named in them: always run, 1 s together. They only read,
// whatever words their source holds. A new test of this kind goes here: each one left out turned a whole batch red.
export const RULE_TESTS = [
  "apps/server/backup/catalogue.test.js",
  "apps/web/src/design/theme-maps.test.js",
  "test/app-icon-names.test.js",
  "test/doc-links.test.js",
  "test/public-hygiene.test.js",
  "test/tmux-kill-server.test.js",
  "test/tmux-test-isolation.test.js",
];
const RESULTS_DIR = path.join(process.env.NOYAU_MERGE_QUEUE_STATE || path.join(os.homedir(), ".local", "state", "noyau-merge-queue"), "ready");
const KEEP_MS = 14 * 24 * 3600_000;
// What a test that starts a whole Noyau, a tmux or a browser, or that stops processes, writes in its source.
const UNSAFE = /real-server|isolated-noyau|tmux|playwright|chromium|launchctl|pkill|killall|\bdetached\b|process\.kill|\.kill\(|\bindex\.js\b|bin\/noyau/i;

// Product code that stops processes by itself: a test that imports it directly stays there too.
const STOPS_PROCESSES = /process\.kill\(|pkill|killall|kill-(?:server|session)/;

const resultFile = (sha, folder = RESULTS_DIR) => path.join(folder, `${sha}.json`);

/** Why this commit cannot enter the queue, or "" when its checks passed. */
export function readyProblem(branch, sha, folder = RESULTS_DIR) {
  const how = `In the checkout of ${branch}, at that commit: npm run ready`;
  let result;
  try { result = JSON.parse(fs.readFileSync(resultFile(sha, folder), "utf8")); } catch { return `${branch}@${sha.slice(0, 9)}: its quick checks were not run on this commit. ${how}`; }
  if (result.sha === sha && result.ok === true) return "";
  return `${branch}@${sha.slice(0, 9)}: its quick checks are red (${(result.failed || []).join(", ") || "unreadable result"}). Fix them in a new commit, push it, then: npm run ready`;
}

/** Functions, classes and constants whose lines changed, or that hold a changed line. diff: text of git diff -U0. */
export function changedNames(diff) {
  const declared = /(?:function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/;
  const names = new Set();
  for (const line of diff.split("\n")) {
    const code = /^@@ [^@]+ @@ (.*)/.exec(line)?.[1] ?? (/^[+-](?![+-]{2} )(?:export |async |default )*((?:function|class|const|let)\b.*)/.exec(line)?.[1] || "");
    const name = declared.exec(code)?.[1];
    if (name && name.length >= MIN_NAME_CHARS) names.add(name);
  }
  return [...names];
}

/** Whether a test, with the test helpers it imports, must stay on the test machine. */
export function isUnsafeTest(file, read = (name) => fs.readFileSync(name, "utf8"), seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  let source;
  try { source = read(file); } catch { return false; }
  if (UNSAFE.test(source)) return true;
  const imported = [...source.matchAll(/(?:from|import\()\s*["'](\.[^"']+)["']/g)].map(([, name]) => path.join(path.dirname(file), name));
  return imported.some((name) => {
    if (/test-support|(^|\/)(test|e2e)\/|\.test\./.test(name)) return isUnsafeTest(name, read, seen);
    try { return STOPS_PROCESSES.test(read(name)); } catch { return false; }
  });
}

// A worktree often links the packages of another checkout: Git lists the link, which is no part of the work.
const uncommitted = () => git("status", "--porcelain", "--", ".", ":!node_modules");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 2 ** 20 }).trim();
function testsNaming(text, ...flags) {
  try { return git("grep", "-l", "-F", ...flags, "-e", text, "--", "*.test.js", "*.test.mjs").split("\n").filter(Boolean); } catch { return []; }
}

function chooseTests(base, files) {
  const mentioning = (file) => testsNaming(`/${path.basename(file)}`);
  const picked = new Set(targetedTests(files, { mentioning, limit: Infinity }));
  const sources = files.filter((file) => /\.[cm]?jsx?$/.test(file) && !/\.(test|spec)\./.test(file));
  for (const name of sources.length ? changedNames(git("diff", "-U0", base, "HEAD", "--", ...sources)) : []) {
    const found = testsNaming(name, "-w");
    if (found.length <= MAX_FILES_PER_NAME) for (const file of found) picked.add(file);
  }
  for (const file of RULE_TESTS) picked.add(file);
  const all = [...picked].filter((file) => fs.existsSync(file)).sort();
  const isLeft = (file) => !RULE_TESTS.includes(file) && isUnsafeTest(file);
  return { tests: all.filter((file) => !isLeft(file)), left: all.filter(isLeft) };
}

// Each step has its own process group, so that the limit ends what it started and nothing else.
function run(name, command, deadline, env = {}) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn("nice", ["-n", String(NICE), ...command], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
    let output = "";
    let isLate = false;
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
    const timer = setTimeout(() => { isLate = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* it has just ended */ } }, Math.max(1, deadline - Date.now()));
    const end = (code) => { clearTimeout(timer); resolve({ name, ok: code === 0 && !isLate, isLate, seconds: Math.round((Date.now() - startedAt) / 1000), output }); };
    child.on("error", (error) => { output += error.message; end(1); });
    child.on("close", end);
  });
}

async function buildAndMeasure(deadline) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-ready-"));
  try {
    // Never the checkout's own dist, which a live server may be serving.
    const build = await run("build", [process.execPath, "node_modules/vite/bin/vite.js", "build", "--outDir", folder, "--emptyOutDir", "--logLevel", "error", "--manifest"], deadline);
    return build.ok ? [build, await run("bundle budget", [process.execPath, "scripts/perf/bundle-budget.mjs", folder], deadline)] : [build];
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

function keepResult(result) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  for (const name of fs.readdirSync(RESULTS_DIR)) {
    const file = path.join(RESULTS_DIR, name);
    if (/^[0-9a-f]{40}\.json$/.test(name) && Date.now() - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
  }
  const file = resultFile(result.sha);
  fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(result));
  fs.renameSync(`${file}.${process.pid}`, file);
}

const failureLines = (output) => {
  const lines = output.trim().split("\n");
  const failures = lines.filter((line) => /^\s*not ok /.test(line));
  return [...new Set([...failures.slice(0, 10), ...lines.slice(-25)])].join("\n");
};

async function main() {
  process.chdir(git("rev-parse", "--show-toplevel"));
  // The checks read the files of the folder, and their result is kept for the commit: both must be the same.
  const dirty = uncommitted();
  if (dirty) throw new Error(`ready: commit first, these files are not in the commit:\n${dirty}`);
  const sha = git("rev-parse", "HEAD");
  const base = judgedBase(process.cwd(), sha);
  const files = base ? changedFiles(process.cwd(), base, sha) : [];
  if (!files.length) throw new Error("ready: no commit ahead of main, nothing to check");

  const release = acquireLock();
  if (!release) throw new Error("ready: another check has held the machine for 5 minutes. Nothing was checked: run it again.");
  try {
    const startedAt = Date.now();
    const deadline = startedAt + LIMIT_MS;
    const { tests, left } = chooseTests(base, files);
    const npm = (name, ...args) => [name, ["npm", "run", "-s", name, ...args]];
    const hasCode = files.some((file) => /\.([cm]?jsx?|json)$/.test(file));
    const hasWeb = needsBuild(files);
    const steps = [
      ...(hasCode ? [npm("lint"), npm("typecheck"), npm("check:architecture"), ["translations", [process.execPath, "scripts/i18n-check.mjs"]]] : []),
      ...(hasWeb ? [npm("lint:css"), npm("lint:text")] : []),
      ...(tests.length ? [["unit tests", ["npm", "test", "--", `--test-concurrency=${TEST_FILES_AT_ONCE}`, ...tests], { NODE_TEST_CONTEXT: undefined }]] : []),
    ].map(([name, command, env]) => run(name, command, deadline, env));
    const results = (await Promise.all([...steps, ...(hasWeb ? [buildAndMeasure(deadline)] : [])])).flat();
    if (git("rev-parse", "HEAD") !== sha || uncommitted()) throw new Error("ready: the files changed during the checks. Nothing is kept: run it again.");
    const failed = results.filter((result) => !result.ok);
    for (const result of failed) console.error(`\n${result.name}: ${result.isLate ? `stopped, the whole pass takes ${LIMIT_MS / 1000} s at most` : "red"}\n${failureLines(result.output)}`);
    keepResult({ sha, ok: !failed.length, failed: failed.map((result) => result.name), at: new Date().toISOString(), tests: tests.length, left });
    console.log(`\n${results.map((result) => `${result.ok ? "ok " : "RED"} ${result.name}, ${result.seconds} s`).join("\n")}`);
    if (left.length) console.log(`Left to the gate, they start a Noyau or stop processes:\n${left.map((file) => `  ${file}`).join("\n")}`);
    console.log(`${failed.length ? "NOT READY" : "READY"} ${sha}, ${files.length} files changed, ${tests.length} test files, ${Math.round((Date.now() - startedAt) / 1000)} s`);
    process.exitCode = failed.length ? 1 : 0;
  } finally {
    release();
  }
}

if (isMainScript(import.meta.url)) await main().catch((error) => { console.error(error.message); process.exitCode = 1; });
