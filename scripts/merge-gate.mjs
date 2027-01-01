#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, CI machine side (docs/merge-queue.md): checks one commit, then prints its verdict as the last line.
// scripts/merge-queue.mjs copies it with the other GATE_SCRIPTS of branch-proof.mjs to ~/noyau-merge-queue/bin and starts it over ssh, under the
// machine lock: node merge-gate.mjs '{ "sha", "base", "isFailFast", "only", "onlySpecs", "proofBranches", "canReuse", "fullReason" }'. It stops when its stdin closes (ssh gone).
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { buildProof, isStoppedBy, keptResults, pinReleases, PROOF_STEPS, PROOFS_FOLDER, readEnvironment, readProofs, RELEASES_FILE, reuseProblem, siteReuseProblem, treeProofFile, UNIT_STEPS, unitReuseProblem, writeProof } from "./branch-proof.mjs";
import { loadQuarantine, onlyFailed, parsePlaywrightReport, parseTap, resultsBySpec, splitQuarantined } from "./suites-queue.mjs";
import { checkTmpSpace, createRunTmpDir, GATE_TMP_PREFIX, processesIn, readProcesses, removeDeadRunTmpDirs, removeRunTmpDir } from "./suites-tmp.mjs";
import { isMainScript } from "./main-script.mjs";

/** Starts the line that tells a failure as soon as its second run confirms it: the verdict comes with the end of the run, a quarter of an hour later at times. */
export const RED_PREFIX = "NOYAU_GATE_RED ";
export const VERDICT_PREFIX = "VERDICT ";
export const SMOKE_SPECS = ["e2e/a11y-smoke.spec.mjs", "e2e/stable-loading.spec.mjs", "e2e/stable-nav.spec.mjs"];
const SITE_SPEC = "e2e/site.spec.mjs";
// The tour of the app's demo: it needs a demo server, not the site.
const TOUR_SPEC = "e2e/demo-tour.spec.mjs";
const SITE_SPECS = [SITE_SPEC, TOUR_SPEC];
// What scripts/build-site.mjs reads, besides the documents its manifest names.
const SITE_SOURCES = /^(apps\/site\/|docs\/store\/|examples\/plugins\/|catalog\/skills\/|scripts\/(build-site|build-demo|og-images|sync-plugin-registry)\.mjs$|scripts\/install\.|docker-compose\.yml$|apps\/server\/plugins\/installer\.js$|apps\/web\/src\/plugins\/catalog-model\.js$|packages\/shared\/plugin-manifest\.js$|e2e\/site\.spec)/;
const SITE_MANIFEST = "apps/site/docs/manifest.mjs";
const VERSION_FILES = /^(apps\/site\/changelog\.mjs|docs\/(adr|audits)\/)/;
const ROOT = process.env.NOYAU_MERGE_GATE_ROOT || path.join(os.homedir(), "noyau-merge-queue");
const REPO = path.join(ROOT, "repo.git");
const WORK = path.join(ROOT, "work");
const EXPORT = path.join(ROOT, "export");
const RUNS = path.join(ROOT, "runs");
const KEPT_RUNS = 40;
const WORKERS = Number(process.env.NOYAU_SUITES_WORKERS) || 16;
// The full e2e in this many passes, one after the other: each starts with new browsers, which keeps a small machine out of trouble.
const PARTS = Number(process.env.NOYAU_SUITES_PARTS) || 1;
// A selection of specs gets one pass per this many files, never more than the full e2e.
const SPECS_PER_PART = 90;
const MEMORY_SAMPLE_MS = 2000;
const OTHER_RUNS_SAMPLE_MS = 10_000;
const RUN_PROGRAMS = /^(node|npm|npx|chrom|firefox|webkit|esbuild)/i;
// The automatic suites' service is always there and gives up the lock for its jobs.
const AUTO_SUITES_FOLDER = "noyau-suites";
const MAX_RERUN_TESTS = 20;
const NOT_STARTED_EXIT_CODE = 4;
const STEP_TIMEOUT_MS = 25 * 60_000;
const SERVER_WAIT_MS = 90_000;
const CHECKS = ["node scripts/i18n-check.mjs", "node scripts/perf/bundle-budget.mjs", ...["check:colors", "lint", "typecheck", "check:architecture", "lint:css", "lint:text"].map((name) => `npm run -s --if-present ${name}`)];
// The public CI checks that the export can break on its own: it adds license lines and leaves private files out.
const EXPORT_CHECKS = ["lint", "typecheck", "check:architecture"].map((name) => `npm run -s --if-present ${name}`);

/** The specs to run: the affected ones when the tree can tell, else the smoke set plus the specs the change touches. */
export function pickSpecs({ affected, changed, exists }) {
  if (affected) return affected;
  const touched = changed.filter((file) => /^e2e\/.+\.spec\.mjs$/.test(file));
  return [...new Set([...SMOKE_SPECS, ...touched])].filter(exists);
}

/** Whether the published site can change with this file. manifest: the text of its list of documents. */
export function isSiteInput(file, manifest) {
  if (VERSION_FILES.test(file)) return false;
  const name = /^docs\/([\w-]+)\.md$/.exec(file)?.[1];
  return SITE_SOURCES.test(file) || Boolean(name && new RegExp(`["'/]${name}["'.]`).test(manifest));
}

/** Output of scripts/affected-specs.mjs: "all", or one spec path per line. */
export function parseAffected({ status, stdout }) {
  const lines = String(stdout || "").split("\n").map((line) => line.trim()).filter(Boolean);
  return status !== 0 || lines.includes("all") ? "all" : lines;
}

/** Test files named by the failures of a node --test TAP report, relative to the tree. */
export function failedTestFiles(tap, root) {
  const files = [...String(tap).matchAll(/^\s*location: '(.+?):\d+:\d+'$/gm)].map((match) => path.relative(root, match[1]));
  return [...new Set(files)].filter((file) => !file.startsWith(".."));
}

const children = new Set();
let tmpDir = null; // this gate's own TMPDIR, given to everything it starts

function killGroup(child) {
  try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
}

// Tests leave detached processes (tmux servers): only those working inside our own folders, found by cwd.
function killLeftovers() {
  for (const pid of processesIn([WORK, EXPORT])) {
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

function start(argv, { cwd, env = {}, log }) {
  const out = fs.openSync(log, "a");
  const child = spawn(argv[0], argv.slice(1), { cwd, env: { ...process.env, TMPDIR: tmpDir, ...env }, stdio: ["ignore", out, out], detached: true });
  fs.closeSync(out);
  children.add(child);
  return child;
}

function run(argv, options) {
  return new Promise((resolve) => {
    const child = start(argv, options);
    const finish = (code) => { clearTimeout(timer); killGroup(child); children.delete(child); resolve(code); };
    const timer = setTimeout(() => { fs.appendFileSync(options.log, `\n[merge-gate] stopped after ${STEP_TIMEOUT_MS / 60_000} min\n`); killGroup(child); }, STEP_TIMEOUT_MS);
    child.on("close", (code) => finish(code ?? 1));
    child.on("error", (error) => { fs.appendFileSync(options.log, `\n[merge-gate] ${error.message}\n`); finish(1); });
  });
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

async function waitForUrl(url) {
  for (const deadline = Date.now() + SERVER_WAIT_MS; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 500))) {
    try { await fetch(url); return; } catch { /* not up yet */ }
  }
}

function git(args, cwd = WORK) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function checkout(sha) {
  if (!fs.existsSync(path.join(WORK, ".git"))) {
    git(["worktree", "prune"], REPO);
    git(["worktree", "add", "--quiet", "--detach", "--force", WORK, sha], REPO);
  }
  git(["checkout", "--quiet", "--detach", "--force", sha]);
  // .cache holds the site's preview images, named after what they draw (scripts/og-images.mjs): 75 s to draw them all again.
  git(["clean", "-ffdxq", "-e", "node_modules", "-e", "/.cache"]);
}

// Dependencies are reinstalled only when the lock file changes, the project's own version aside.
async function install(log) {
  const lock = JSON.parse(fs.readFileSync(path.join(WORK, "package-lock.json"), "utf8"));
  delete lock.version;
  if (lock.packages?.[""]) delete lock.packages[""].version;
  const hash = crypto.createHash("sha256").update(JSON.stringify(lock)).digest("hex");
  const stamp = path.join(ROOT, "installed-lock.txt");
  if (fs.existsSync(path.join(WORK, "node_modules")) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === hash) return 0;
  fs.rmSync(stamp, { force: true });
  const code = await run(["npm", "ci", "--no-audit", "--no-fund"], { cwd: WORK, log, env: { NOYAU_SKIP_PREPARE: "1" } });
  if (code === 0) fs.writeFileSync(stamp, hash);
  return code;
}

const tellRed = (log, failures) => process.stdout.write(`${RED_PREFIX}${JSON.stringify({ step: path.basename(log, ".txt").replace(/-\d+$/, ""), failures, logDir: path.dirname(log) })}\n`);

async function runUnit({ cwd, log, only = [] }) {
  const code = await run(["npm", "test", ...(only.length ? ["--", ...only] : [])], { cwd, log });
  const tap = fs.readFileSync(log, "utf8");
  const parsed = parseTap(tap);
  if (code === 0) return { ok: true, counts: parsed.counts, failures: [] };
  const files = failedTestFiles(tap, cwd);
  if (!only.length && files.length && files.length <= MAX_RERUN_TESTS) {
    const again = await runUnit({ cwd, log: log.replace(/\.txt$/, "-rerun.txt"), only: files });
    if (again.ok) return { ok: true, counts: parsed.counts, failures: [], flaky: parsed.failures };
    if (again.failures.length) tellRed(log, again.failures);
    return { ok: false, counts: parsed.counts, failures: again.failures.length ? again.failures : parsed.failures, isConfirmed: again.failures.length > 0 };
  }
  return { ok: false, counts: parsed.counts, failures: parsed.failures };
}

/** Folders where the failed tests of a Playwright report left their files (page state, screenshots, trace). */
export function failureFolders(report, resultsRoot) {
  const folders = new Set();
  const visit = (suite) => {
    for (const test of (suite.specs || []).flatMap((spec) => spec.tests || [])) {
      if (test.status !== "unexpected") continue;
      for (const { path: file } of (test.results || []).flatMap((result) => result.attachments || [])) {
        const [folder] = file ? path.relative(resultsRoot, file).split(path.sep) : [];
        if (folder && folder !== ".." && !path.isAbsolute(folder)) folders.add(folder);
      }
    }
    for (const child of suite.suites || []) visit(child);
  };
  for (const suite of report?.suites || []) visit(suite);
  return [...folders];
}

// Playwright empties its results folder at the next run, the rerun included: a test that then passes would leave no trace.
function keepFailures(report, runDir, name) {
  const resultsRoot = path.join(WORK, ".data", "e2e-results");
  try {
    for (const folder of failureFolders(report, resultsRoot)) fs.cpSync(path.join(resultsRoot, folder), path.join(runDir, `${name}-failures`, folder), { recursive: true });
  } catch (error) {
    console.error(`the files of the failed tests were not kept: ${error.message}`);
  }
}

// A file can be shared between two parts. One part whose report is missing leaves a doubt on all of them.
function joinResults(parts) {
  if (parts.some((part) => !part.specResults)) return null;
  const joined = {};
  for (const part of parts) for (const [file, result] of Object.entries(part.specResults)) {
    const total = (joined[file] ??= { passed: 0, skipped: 0, failed: 0 });
    for (const key of Object.keys(total)) total[key] += result[key];
  }
  return joined;
}

/** One outcome out of those of the parts. A failure is confirmed only when every part that failed says so. */
export function joinParts(parts) {
  const all = (key) => parts.flatMap((part) => part[key] || []);
  const counts = {};
  for (const part of parts) for (const [key, count] of Object.entries(part.counts || {})) counts[key] = (counts[key] || 0) + count;
  const failed = parts.filter((part) => !part.ok);
  return { counts, quarantined: all("quarantined"), flaky: all("flaky"), failures: all("failures"), specResults: joinResults(parts), ok: !failed.length, ...(failed.length ? { isConfirmed: failed.every((part) => part.isConfirmed) } : {}) };
}

/** Passes for this many selected spec files; none selected means all of them. */
export const partsFor = (selected, most = PARTS) => (selected ? Math.min(most, Math.ceil(selected / SPECS_PER_PART)) : most);

async function runAppSpecs(options) {
  const count = partsFor(options.specs.length);
  if (count === 1) return runSpecs(options);
  const parts = [];
  for (let part = 1; part <= count; part += 1) {
    parts.push(await runSpecs({ ...options, name: `${options.name}-${part}`, shard: [`--shard=${part}/${count}`] }));
    // The next part needs the memory that what a test left behind still holds.
    killLeftovers();
  }
  return joinParts(parts);
}

// The specs already proven run no more; the counts say what holds for this tree, `kept` how much of it was not run now.
async function runMissing(specs, kept, runThem) {
  const missing = specs.filter((spec) => !kept[spec]);
  const known = specs.filter((spec) => kept[spec]).map((spec) => kept[spec]);
  const ran = missing.length ? await runThem(missing) : { ok: true, failures: [], flaky: [], specResults: {} };
  if (!known.length) return ran;
  const counts = { failed: 0, flaky: 0, ...ran.counts };
  for (const key of ["passed", "skipped"]) counts[key] = known.reduce((total, result) => total + result[key], ran.counts?.[key] || 0);
  return { ...ran, counts, kept: { specs: known.length, of: specs.length, oldestAt: known.map(({ at }) => at).sort()[0] } };
}

async function runSpecs({ name, specs, env = {}, runDir, quarantine, shard = [], isRerun = false }) {
  const log = path.join(runDir, `${name}${isRerun ? "-rerun" : ""}.txt`);
  const report = log.replace(/\.txt$/, ".json");
  // A fresh port each time: fixed ones collide with other runs on this shared machine.
  const code = await run(["npx", "playwright", "test", ...specs, ...shard, `--workers=${isRerun ? 1 : WORKERS}`, "--reporter=line,json"], {
    cwd: WORK, log, env: { PW_BROWSER: "chromium", PW_PORT: String(await freePort()), PLAYWRIGHT_JSON_OUTPUT_NAME: report, ...env },
  });
  let parsed;
  let specResults;
  try {
    const content = JSON.parse(fs.readFileSync(report, "utf8"));
    parsed = parsePlaywrightReport(content);
    specResults = parsed.errors.length ? null : resultsBySpec(content);
    keepFailures(content, runDir, path.basename(log, ".txt"));
  } catch { return { ok: false, failures: [] }; }
  const { blocking, quarantined } = splitQuarantined(parsed.failures, quarantine, "chromium");
  const outcome = { counts: parsed.counts, quarantined, flaky: parsed.flaky, specResults };
  if (code === 0 || (parsed.failures.length && !blocking.length && !parsed.errors.length)) return { ...outcome, ok: true, failures: [] };
  if (!isRerun && blocking.length && new Set(blocking.map(({ id }) => id)).size <= MAX_RERUN_TESTS && !parsed.errors.length) {
    const again = await runSpecs({ name, specs: onlyFailed(blocking), env, runDir, quarantine, isRerun: true });
    // A test the rerun did not find has not passed.
    const passed = again.counts ? again.counts.passed + again.counts.flaky : 0;
    if (again.ok && passed >= blocking.length) return { ...outcome, ok: true, failures: [], flaky: [...parsed.flaky, ...blocking] };
    if (again.failures.length) tellRed(log, again.failures);
    return { ...outcome, ok: false, failures: again.failures.length ? again.failures : blocking, isConfirmed: again.failures.length > 0 };
  }
  return { ...outcome, ok: false, failures: blocking };
}

async function runSiteSpecs({ specs, runDir, quarantine }) {
  const [sitePort, demoPort] = [await freePort(), await freePort()];
  const isSiteBuilt = specs.includes(SITE_SPEC);
  const servers = [
    ...(isSiteBuilt ? [start(["node", "scripts/suites-runner.mjs", "static", "dist-site", String(sitePort)], { cwd: WORK, log: path.join(runDir, "site-server.txt") })] : []),
    start(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(demoPort), "--strictPort"], { cwd: WORK, env: { VITE_NOYAU_DEMO: "1" }, log: path.join(runDir, "demo-server.txt") }),
  ];
  const urls = { ...(isSiteBuilt ? { SITE_URL: `http://127.0.0.1:${sitePort}` } : {}), DEMO_URL: `http://127.0.0.1:${demoPort}` };
  await Promise.all(Object.values(urls).map((url) => waitForUrl(`${url}/`)));
  try {
    // Two files, one worker each otherwise. Their tests share nothing that changes, so every worker takes some.
    return await runSpecs({ name: "site", specs, env: urls, runDir, quarantine, shard: ["--fully-parallel"] });
  } finally {
    for (const server of servers) { killGroup(server); children.delete(server); }
  }
}

// Every command runs, so that one red run names all of them.
async function runChecks(commands, { cwd, log }) {
  const failures = [];
  for (const command of commands) if (await run(["bash", "-c", command], { cwd, log }) !== 0) failures.push({ id: command.split(" ").at(-1), title: command });
  return { ok: !failures.length, failures };
}

// The exported tree, as the public CI sees it: no private files, license lines added, its own Git history.
function prepareExport() {
  for (const name of ["node_modules", "dist"]) {
    fs.rmSync(path.join(EXPORT, name), { recursive: true, force: true });
    if (fs.existsSync(path.join(WORK, name))) fs.symlinkSync(path.join(WORK, name), path.join(EXPORT, name));
  }
  fs.rmSync(path.join(EXPORT, ".git"), { recursive: true, force: true });
  git(["init", "--quiet"], EXPORT);
  fs.appendFileSync(path.join(EXPORT, ".git", "info", "exclude"), "node_modules\ndist\n");
  git(["add", "-A"], EXPORT);
  git(["-c", "user.name=merge-gate", "-c", "user.email=merge-gate@localhost", "commit", "--quiet", "-m", "export"], EXPORT);
  return git(["rev-parse", "HEAD^{tree}"], EXPORT);
}

// The run's own reading of what it tests, never the caller's. Null when a part cannot be read: nothing is then reused or proven.
function readTested(sha, base, specs) {
  try {
    const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), ".cache", "ms-playwright");
    return { tree: git(["rev-parse", `${sha}^{tree}`]), main: git(["rev-parse", `${base}^{commit}`]), environment: readEnvironment(WORK, { browsersPath }), specs };
  } catch (error) {
    console.error(`proof: ${error.message}`);
    return null;
  }
}

// The release list the queue sent with the scripts, copied to the run's folder. Null without one: the build then looks it up itself, and nothing is reused.
function readReleaseList(runDir) {
  try {
    const text = pinReleases(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, RELEASES_FILE), "utf8")));
    const file = path.join(runDir, RELEASES_FILE);
    fs.writeFileSync(file, text);
    return { file, digest: crypto.createHash("sha256").update(text).digest("hex") };
  } catch (error) {
    console.error(`release list not pinned: ${error.message}`);
    return null;
  }
}

// The steps `names` of a proof of the same tree, or why they have to run.
function findProven(tested, names, problemOf) {
  if (!tested) return { problem: "what this run tests cannot be read" };
  let proof = null;
  try {
    proof = JSON.parse(fs.readFileSync(path.join(ROOT, PROOFS_FOLDER, treeProofFile(tested.tree)), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") return { problem: `the proof cannot be read: ${error.message}` };
  }
  const problem = problemOf(proof, tested);
  if (problem) return { problem };
  return { steps: Object.fromEntries(proof.steps.filter(({ name }) => names.includes(name)).map(({ name, counts, flaky }) => [name, { ok: true, failures: [], counts, flaky, provenAt: proof.at, provenLogs: proof.logDir }])) };
}

// The specs that the difference with an already proven commit can touch, or null when that commit is gone.
function changedSince(proven, readAffected) {
  if (spawnSync("git", ["cat-file", "-e", `${proven}^^{commit}`], { cwd: WORK }).status !== 0) return null;
  return readAffected("--direct", "--base", `${proven}^`);
}

// only and onlySpecs: the steps and spec files to repeat on main, to tell a broken main from a broken branch.
// proofBranches: this run makes a proof for them. canReuse: a proof of the same tree may stand for the unit, e2e and site passes.
// fullReason: why the caller wants all of them in any case, for the verdict.
// canKeep: the specs that earlier proofs ran, and that nothing changed since can touch, are not run again.
async function gate({ sha, base, isFailFast = false, only = null, onlySpecs = null, proofBranches = null, canReuse = false, canKeep = false, fullReason = null }, runDir) {
  const steps = [];
  const step = async (name, action, { isFatal = false } = {}) => {
    if (only && !isFatal && !only.includes(name)) return;
    if (steps.some((done) => !done.ok && (done.isFatal || isFailFast || (proofBranches && isStoppedBy(done.name, name))))) return;
    process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${name}\n`);
    const started = Date.now();
    const outcome = await action(path.join(runDir, `${name}.txt`));
    steps.push({ name, isFatal, failures: [], ...(typeof outcome === "number" ? { ok: outcome === 0 } : outcome), durationMs: Date.now() - started });
  };
  const command = (argv) => (log) => run(argv, { cwd: WORK, log });

  checkout(sha);
  // Each commit comes on its own ref: drop the earlier ones.
  for (const ref of git(["for-each-ref", "--format=%(refname)", "refs/heads/gate-*"], REPO).split("\n").filter((name) => name && !name.endsWith(sha))) git(["update-ref", "-d", ref], REPO);
  const changed = git(["diff", "--name-only", base, sha]).split("\n").filter(Boolean);
  const exists = (file) => fs.existsSync(path.join(WORK, file));
  const quarantine = exists("e2e/quarantine.json") ? loadQuarantine(JSON.parse(fs.readFileSync(path.join(WORK, "e2e/quarantine.json"), "utf8"))) : [];

  await step("install", install, { isFatal: true });
  await step("build", command(["npm", "run", "build", "--", "--manifest"]), { isFatal: true });
  const isExported = fs.existsSync(path.join(EXPORT, "package.json"));
  const exported = isExported ? prepareExport() : null;
  await step("checks", (log) => runChecks(CHECKS, { cwd: WORK, log }));
  if (isExported) await step("export-checks", (log) => runChecks(EXPORT_CHECKS, { cwd: EXPORT, log }));

  // The last commit is the queue's version bump: it must not select the site suite (changelog) on every merge.
  const readAffected = (...from) => (exists("scripts/affected-specs.mjs") ? parseAffected(spawnSync("node", ["scripts/affected-specs.mjs", ...from, "--head", `${sha}^`], { cwd: WORK, encoding: "utf8" })) : null);
  const affected = onlySpecs ?? readAffected("--base", base);
  const specs = pickSpecs({ affected, changed, exists });
  const manifest = exists(SITE_MANIFEST) ? fs.readFileSync(path.join(WORK, SITE_MANIFEST), "utf8") : "";
  const isSiteChanged = changed.some((file) => isSiteInput(file, manifest));
  const siteSpecs = SITE_SPECS.filter((file) => specs === "all" || specs.includes(file) || (file === SITE_SPEC && isSiteChanged));
  const appSpecs = specs === "all" ? [] : specs.filter((file) => !SITE_SPECS.includes(file));
  const tested = readTested(sha, base, specs);
  if (tested) tested.exported = exported;
  const isReuseAllowed = canReuse && !fullReason;
  const runUnits = { unit: (log) => runUnit({ cwd: WORK, log }), export: () => runUnit({ cwd: EXPORT, log: path.join(runDir, "export-unit.txt") }) };
  for (const name of UNIT_STEPS.filter((name) => name !== "export" || isExported)) {
    const provenUnits = isReuseAllowed ? findProven(tested, [name], (proof) => unitReuseProblem(proof, tested, name)) : { problem: fullReason };
    if (provenUnits.problem) console.error(`${name} tests run: ${provenUnits.problem}`);
    await step(name, (log) => provenUnits.steps?.[name] ?? runUnits[name](log));
  }
  await step("browsers", command(["npx", "playwright", "install", "chromium", "webkit"]), { isFatal: true });
  const proven = isReuseAllowed ? findProven(tested, ["e2e"], reuseProblem) : { problem: fullReason };
  if (proven.problem) console.error(`e2e runs in full: ${proven.problem}`);
  const wanted = specs === "all" ? fs.readdirSync(path.join(WORK, "e2e")).filter((name) => name.endsWith(".spec.mjs")).map((name) => `e2e/${name}`).filter((file) => file !== SITE_SPEC) : specs.filter((file) => file !== SITE_SPEC);
  const kept = canKeep && !fullReason && tested ? keptResults(readProofs(path.join(ROOT, PROOFS_FOLDER)), { environment: tested.environment, wanted, affectedSince: (proven) => changedSince(proven, readAffected) }) : {};
  const specResults = { ...kept };
  // Null: a report was missing, nothing of this pass can be kept later.
  const keepResults = (outcome) => { const at = new Date().toISOString(); for (const [file, result] of Object.entries(outcome.specResults || {})) specResults[file] = { ...result, at }; const shown = { ...outcome }; delete shown.specResults; return shown; };
  const runApp = async () => {
    const all = wanted.filter((file) => file !== TOUR_SPEC);
    // No list at all means every spec: the files are only named when some of them are left out.
    return keepResults(await runMissing(all, kept, (missing) => runAppSpecs({ name: "e2e", specs: specs === "all" && missing.length === all.length ? [] : missing, runDir, quarantine })));
  };
  if (specs === "all" || appSpecs.length) await step("e2e", () => proven.steps?.e2e ?? runApp());
  let releases = null;
  let provenSite = {};
  if (siteSpecs.length) {
    const isSiteBuilt = siteSpecs.includes(SITE_SPEC);
    if (isSiteBuilt) releases = readReleaseList(runDir);
    if (tested) Object.assign(tested, { isSiteBuilt, releases: releases?.digest ?? null });
    provenSite = isReuseAllowed ? findProven(tested, ["site-build", "site"], siteReuseProblem) : { problem: fullReason };
    if (provenSite.problem) console.error(`the site is built and tested: ${provenSite.problem}`);
    if (isSiteBuilt) await step("site-build", (log) => provenSite.steps?.["site-build"] ?? run(["npm", "run", "build:site"], { cwd: WORK, log, env: releases ? { NOYAU_RELEASES_FILE: releases.file } : {} }));
    if (!isSiteBuilt || (steps.at(-1)?.name === "site-build" && steps.at(-1).ok)) await step("site", async () => provenSite.steps?.site ?? keepResults(await runMissing(siteSpecs, kept, (missing) => runSiteSpecs({ specs: missing, runDir, quarantine }))));
  }
  const verdict = { sha, status: steps.every((done) => done.ok) ? "pass" : "fail", specs: specs === "all" ? "all" : specs.length, steps, logDir: runDir, ...(proven.problem ? { notReused: proven.problem } : {}), ...(provenSite.problem ? { siteNotReused: provenSite.problem } : {}) };
  // A pass that fails here contradicts any proof of this tree: the next run must not reuse it.
  if (tested && steps.some((done) => [...UNIT_STEPS, ...PROOF_STEPS].includes(done.name) && !done.ok)) fs.rmSync(path.join(ROOT, PROOFS_FOLDER, treeProofFile(tested.tree)), { recursive: true, force: true });
  if (proofBranches && tested) writeProof(path.join(ROOT, PROOFS_FOLDER), buildProof({ branches: proofBranches, ...tested, specResults, verdict }));
  return verdict;
}

/** The margin a run left on the machine, from successive contents of /proc/meminfo. */
export function watchMemory(read, now = () => new Date().toISOString()) {
  let lowest = Infinity;
  let lowestAt = null;
  let swap = 0;
  const sample = () => {
    const mb = Object.fromEntries([...read().matchAll(/^(MemAvailable|SwapTotal|SwapFree): +(\d+) kB$/gm)].map(([, key, kb]) => [key, Math.round(kb / 1024)]));
    if (mb.MemAvailable < lowest) [lowest, lowestAt] = [mb.MemAvailable, now()];
    swap = Math.max(swap, mb.SwapTotal - mb.SwapFree);
  };
  return { sample, result: () => ({ lowestAvailableMb: lowest, lowestAvailableAt: lowestAt, highestSwapMb: swap }) };
}

/** What else ran on the machine, by folder of the account's home: a run without the lock takes memory from this one. */
export function watchOtherRuns(read, { home, own, now = () => new Date().toISOString() }) {
  const runs = new Map();
  const sample = () => {
    const at = now();
    const mbByFolder = new Map();
    for (const { cwd, name, mb } of read()) {
      const folder = path.relative(home, cwd).split(path.sep)[0];
      if (!folder || folder === ".." || folder === own || folder === AUTO_SUITES_FOLDER || !RUN_PROGRAMS.test(name)) continue;
      mbByFolder.set(folder, (mbByFolder.get(folder) || 0) + mb);
    }
    for (const [folder, mb] of mbByFolder) {
      const run = runs.get(folder) || { folder, firstSeenAt: at, peakMb: 0 };
      runs.set(folder, { ...run, lastSeenAt: at, peakMb: Math.max(run.peakMb, mb) });
    }
  };
  return { sample, result: () => [...runs.values()] };
}

/** Opens this gate's temp folder. Returns null, or why the gate must not start. */
function openTmpDir() {
  for (const dir of removeDeadRunTmpDirs()) console.error(`deleted ${dir}, left by a run that died`);
  const { refusal, warning } = checkTmpSpace();
  if (warning) console.error(warning);
  if (refusal) return refusal;
  try {
    tmpDir = createRunTmpDir(GATE_TMP_PREFIX);
    return null;
  } catch (error) {
    return `not started: no temp folder for this gate: ${error.message}`;
  }
}

function closeTmpDir() {
  const problem = removeRunTmpDir(tmpDir);
  if (problem) console.error(problem);
}

async function main() {
  const request = JSON.parse(process.argv[2]);
  const stop = () => { for (const child of children) killGroup(child); killLeftovers(); closeTmpDir(); process.exit(3); };
  process.stdin.resume().on("end", stop);
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, stop);
  // No verdict: the queue then stops with this message and keeps its branches, as when the machine is unreachable.
  const refusal = process.platform === "linux" ? openTmpDir() : "not started: the gate runs on Linux only, it reads /proc";
  if (refusal) {
    console.error(refusal);
    process.exit(NOT_STARTED_EXIT_CODE);
  }
  // Logs are appended to: two runs of one commit in one folder would read each other's counts.
  const stamp = path.join(RUNS, `${new Date().toISOString().replace(/[-:.]/g, "")}-${request.sha.slice(0, 8)}`);
  let runDir = stamp;
  for (let n = 2; fs.existsSync(runDir); n += 1) runDir = `${stamp}-${n}`;
  fs.mkdirSync(runDir, { recursive: true });
  for (const old of fs.readdirSync(RUNS).sort().slice(0, -KEPT_RUNS)) fs.rmSync(path.join(RUNS, old), { recursive: true, force: true });
  killLeftovers();
  const started = Date.now();
  const memory = watchMemory(() => fs.readFileSync("/proc/meminfo", "utf8"));
  memory.sample();
  const others = watchOtherRuns(() => readProcesses().processes, { home: os.homedir(), own: path.basename(ROOT) });
  others.sample();
  const sampling = [setInterval(memory.sample, MEMORY_SAMPLE_MS), setInterval(others.sample, OTHER_RUNS_SAMPLE_MS)];
  const verdict = await gate(request, runDir);
  for (const timer of sampling) clearInterval(timer);
  killLeftovers();
  closeTmpDir();
  const line = JSON.stringify({ ...verdict, memory: memory.result(), otherRuns: others.result(), durationMs: Date.now() - started });
  fs.writeFileSync(path.join(runDir, "verdict.json"), line);
  process.stdout.write(`${VERDICT_PREFIX}${line}\n`, () => process.exit(0));
}

if (isMainScript(import.meta.url)) {
  main().catch((error) => { for (const child of children) killGroup(child); closeTmpDir(); console.error(error.stack || error); process.exit(1); });
}
