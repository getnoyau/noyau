#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Automatic suites, CI machine side: one job at a time from a queue fed by scripts/suites.mjs over ssh.
// Installed in ~/noyau-suites/bin with the other scripts/suites-*.mjs it needs (suites.mjs install); run by the noyau-suites user unit (docs/auto-suites.md).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { cancelJobs, checksScript, countLockWaiters, dropStaleJobs, enqueueJob, findStackingBranch, isFullSuiteJob, isStackedBySubjects, jobId, parseListeners, pickPorts, PORT_IN_USE, RUNNER_PORT_RANGE, takenPortsMessage, nightlyDue, parseAffectedSpecs, SITE_SPECS, MAIN_BRANCH, staleReason, loadQuarantine, mergeParsedReports, parseFinishedSpecs, parsePlaywrightReport, parseTap, restoreState, runStatus, specPattern, splitQuarantined, takeNextJob } from "./suites-queue.mjs";
import { checkTmpSpace, createRunTmpDir, removeDeadRunTmpDirs, removeRunTmpDir, SUITES_TMP_PREFIX } from "./suites-tmp.mjs";

const ROOT = process.env.NOYAU_SUITES_ROOT || path.join(os.homedir(), "noyau-suites");
const REPO = path.join(ROOT, "repo.git");
const INBOX = path.join(ROOT, "inbox");
const RUNS = path.join(ROOT, "runs");
const WORK = path.join(ROOT, "work");
const STATE_FILE = path.join(ROOT, "state.json");
// Origin's branch heads and main as of the last poll (scripts/suites.mjs sync-refs), to drop deleted or merged branches.
const LIVE_REFS_FILE = path.join(ROOT, "live-refs.json");
// Shared with the integrator's manual suites (flock ~/.suite.lock ...), so full runs queue instead of overlapping.
const MACHINE_LOCK = process.env.NOYAU_SUITES_LOCK || path.join(os.homedir(), ".suite.lock");
const WAITING_FOR_LOCK = "waiting for the machine lock";
const IDLE_POLL_MS = 10_000;
const KEPT_RUNS = 60;
const E2E_WORKERS = Number(process.env.NOYAU_SUITES_WORKERS) || 8;
const BROWSERS = ["chromium", "webkit", "firefox"];
// The full app suite is written for Chromium: WebKit and Firefox runs are reported against main, never gating.
const GATING_E2E_BROWSER = "chromium";
const SERVER_WAIT_MS = 90_000;
const MINUTE_MS = 60_000;
const STEP_TIMEOUT_MS = { install: 20 * MINUTE_MS, e2e: 120 * MINUTE_MS, other: 30 * MINUTE_MS };
const KILL_GRACE_MS = 5_000;

let current = null; // { job, child, isCancelled, tmpDir } while a job runs
let ports = null; // { app, site, demo }: picked free in RUNNER_PORT_RANGE when a job takes the lock

const commands = { serve, enqueue, cancel, "sync-refs": syncRefs, status, results, static: serveStatic };
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) {
  console.error("Usage: suites-runner.mjs serve | enqueue <branch> <sha> [pushedAt] [manual] | cancel <branch|all> | sync-refs < refs.json | status | results [count] | static <root> <port>");
  process.exit(2);
}
await commands[command](...args);

// --- Commands -------------------------------------------------------------

function enqueue(branch, sha, pushedAt = new Date().toISOString(), manual) {
  if (!branch || !/^[0-9a-f]{40}$/.test(sha || "")) throw new Error("enqueue needs a branch and a full sha");
  const job = { id: jobId(branch, sha), branch, sha, pushedAt, isManual: manual === "manual" };
  writeInboxEntry(job.id, job);
  console.log(job.id);
}

function cancel(target) {
  if (!target) throw new Error("cancel needs a branch or all");
  writeInboxEntry(jobId(`cancel-${target}`, ""), { cancel: target });
  console.log(`cancel ${target} requested`);
}

function syncRefs() {
  const liveRefs = JSON.parse(fs.readFileSync(0, "utf8"));
  if (!/^[0-9a-f]{40}$/.test(liveRefs.main || "") || typeof liveRefs.heads !== "object") throw new Error("sync-refs needs { main, heads }");
  writeJsonAtomic(LIVE_REFS_FILE, liveRefs);
}

function writeInboxEntry(name, entry) {
  fs.mkdirSync(INBOX, { recursive: true });
  const tmpPath = path.join(INBOX, `.${name}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(entry));
  fs.renameSync(tmpPath, path.join(INBOX, `${name}.json`));
}

function status() {
  const state = readState();
  const isServiceActive = spawnSync("systemctl", ["--user", "is-active", "--quiet", "noyau-suites.service"]).status === 0;
  const pending = readInbox().map(({ job }) => job).filter((entry) => !entry.cancel);
  const [last] = readResults(1);
  console.log(JSON.stringify({ isServiceActive, running: state.running, queue: [...state.queue, ...pending], last: last || null }));
}

function results(count = "30") {
  console.log(JSON.stringify(readResults(Number(count))));
}

async function serve() {
  for (const dir of [INBOX, RUNS, WORK]) fs.mkdirSync(dir, { recursive: true });
  let state = readState();
  if (state.running) {
    // A restart interrupted this job: run it again.
    state = { ...state, queue: [state.running, ...state.queue], running: null };
    writeState(state);
  }
  sweepTmpDirs();
  log("waiting for jobs");
  for (;;) {
    queueNightlyRun();
    absorbInbox();
    const taken = takeNextJob(readState());
    if (!taken.job) {
      await sleep(IDLE_POLL_MS);
      continue;
    }
    writeState(taken.state);
    const yielded = await runJob(taken.job);
    const after = readState();
    // A job that gave the lock to a waiting suite resumes later where it stopped, unless a newer push of its branch is queued.
    const isSuperseded = after.queue.some((other) => other.branch === taken.job.branch);
    const queue = yielded && !isSuperseded ? [yielded, ...after.queue] : after.queue;
    writeState({ ...after, queue, running: null });
    removeStaleWorkDirs();
    pruneRuns();
  }
}

// --- Queue ----------------------------------------------------------------

// The full suite of main, once a night: queued like a push, at main's head from the last poll.
function queueNightlyRun() {
  const state = readState();
  const day = nightlyDue(Date.now(), state.lastNightlyDay);
  const mainSha = readJson(LIVE_REFS_FILE)?.main;
  if (!day || !mainSha) return;
  const job = { id: jobId("nightly-main", mainSha), branch: MAIN_BRANCH, sha: mainSha, pushedAt: new Date().toISOString(), isNightly: true };
  writeState({ ...state, lastNightlyDay: day });
  writeInboxEntry(job.id, job);
  log(`nightly full run of main@${mainSha.slice(0, 8)} queued`);
}

// Applies queued requests (new jobs, cancels), then drops the jobs whose branch was deleted or merged into main,
// the running one included.
function absorbInbox() {
  let state = readState();
  for (const { file, job: entry } of readInbox()) {
    const outcome = entry.cancel ? cancelJobs(state, entry.cancel) : enqueueJob(state, entry);
    const reasonFor = (other) => (entry.cancel ? "cancelled by hand" : other.branch === entry.branch && other !== entry ? "newer push" : "main runs only when no branch waits");
    state = outcome.state;
    for (const dropped of outcome.dropped) log(`dropped ${dropped.branch}@${dropped.sha.slice(0, 8)}: ${reasonFor(dropped)}`);
    if (outcome.shouldCancelRunning) cancelRunning(reasonFor(current?.job || {}));
    fs.rmSync(file, { force: true });
  }
  const liveRefs = readJson(LIVE_REFS_FILE);
  const stale = dropStaleJobs(state, (job) => jobStaleReason(job, liveRefs));
  state = stale.state;
  for (const { job, reason } of stale.dropped) log(`dropped ${job.branch}@${job.sha.slice(0, 8)}: ${reason}`);
  if (current && !current.isCancelled) {
    const reason = jobStaleReason(current.job, liveRefs);
    if (reason) cancelRunning(reason);
  }
  writeState(state);
}

function jobStaleReason(job, liveRefs) {
  const mainSha = liveRefs?.main;
  const isMergedIntoMain = Boolean(mainSha) && job.branch !== MAIN_BRANCH
    && spawnSync("git", ["-C", REPO, "merge-base", "--is-ancestor", job.sha, mainSha]).status === 0;
  const contains = (head, sha) => spawnSync("git", ["-C", REPO, "merge-base", "--is-ancestor", sha, head]).status === 0
    || (Boolean(mainSha) && isStackedBySubjects(commitSubjects(mainSha, sha), commitSubjects(mainSha, head)));
  const stackedIn = findStackingBranch(job.branch, job.sha, liveRefs?.heads, contains);
  return staleReason(job, { liveRefs, isMergedIntoMain, stackedIn });
}

function commitSubjects(mainSha, head) {
  const listed = spawnSync("git", ["-C", REPO, "log", "--no-merges", "--format=%s", `${mainSha}..${head}`], { encoding: "utf8" });
  return listed.status === 0 ? listed.stdout.split("\n").filter(Boolean) : [];
}

function cancelRunning(reason) {
  if (!current || current.isCancelled) return;
  log(`cancelling ${current.job.branch}@${current.job.sha.slice(0, 8)}: ${reason}`);
  Object.assign(current, { isCancelled: true, cancelReason: reason });
  killGroup(current.child);
}

function readInbox() {
  if (!fs.existsSync(INBOX)) return [];
  return fs.readdirSync(INBOX).filter((name) => name.endsWith(".json")).sort().map((name) => {
    const file = path.join(INBOX, name);
    try {
      return { file, job: JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch {
      fs.rmSync(file, { force: true });
      return null;
    }
  }).filter(Boolean);
}

function readState() {
  try {
    return restoreState(JSON.parse(fs.readFileSync(STATE_FILE, "utf8")));
  } catch {
    return restoreState(null);
  }
}

function writeState(state) {
  writeJsonAtomic(STATE_FILE, state);
}

function writeJsonAtomic(file, value) {
  const tmpPath = `${file}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2));
  fs.renameSync(tmpPath, file);
}

function setRunningStep(step) {
  const state = readState();
  if (state.running) writeState({ ...state, running: { ...state.running, step } });
}

function readResults(count) {
  if (!fs.existsSync(RUNS)) return [];
  return fs.readdirSync(RUNS).sort().reverse().map((id) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(RUNS, id, "result.json"), "utf8"));
    } catch {
      return null;
    }
  }).filter(Boolean).sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt))).slice(0, count);
}

// A yielded job keeps its worktree to resume in it; once that job is gone from the queue, so is its worktree.
function removeStaleWorkDirs() {
  const state = readState();
  const kept = new Set([state.running, ...state.queue].filter((job) => job?.resume).map((job) => job.id));
  for (const id of fs.readdirSync(WORK).filter((name) => !kept.has(name))) removeWorkDir(path.join(WORK, id));
}

function removeWorkDir(workDir) {
  killLeftovers(workDir);
  git(["worktree", "remove", "--force", workDir], { isChecked: false });
  fs.rmSync(workDir, { recursive: true, force: true });
  git(["worktree", "prune"], { isChecked: false });
}

function pruneRuns() {
  const ids = fs.readdirSync(RUNS).sort();
  for (const id of ids.slice(0, Math.max(0, ids.length - KEPT_RUNS))) fs.rmSync(path.join(RUNS, id), { recursive: true, force: true });
}

// --- Job ------------------------------------------------------------------

async function runJob(job) {
  const runDir = path.join(RUNS, job.id);
  const workDir = path.join(WORK, job.id);
  // A yielded job resumes in its worktree after its finished steps; any other job starts from scratch.
  const resume = job.resume && fs.existsSync(workDir) ? job.resume : null;
  if (!resume) {
    removeWorkDir(workDir);
    fs.rmSync(runDir, { recursive: true, force: true });
  }
  fs.mkdirSync(runDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const running = { ...job, startedAt };
  writeState({ ...readState(), running });
  current = { job, child: null, isCancelled: false };
  const steps = resume ? [...resume.steps] : [];
  log(`${resume ? "resume" : "start"} ${job.branch}@${job.sha.slice(0, 8)}${resume ? ` after ${steps.map((step) => step.name).join(", ") || "checkout"}` : ""}`);
  let isFatal = false;
  let mainSha = resume?.mainSha ?? null;
  let scope = resume?.scope ?? null;
  setRunningStep(WAITING_FOR_LOCK);
  const releaseLock = await acquireMachineLock();
  try {
    if (!releaseLock) throw new Error("cancelled while waiting for the machine lock");
    openJobTmpDir(runDir);
    if (!resume) {
      git(["worktree", "prune"], { isChecked: false });
      git(["worktree", "add", "--detach", "--force", workDir, job.sha]);
      mainSha = mergeMain(job, workDir, runDir);
      scope = selectScope(job, workDir, runDir, mainSha);
    }
    ports = pickJobPorts();
    const quarantine = readQuarantine(workDir);
    const finished = new Set(steps.map((step) => step.name));
    for (const step of jobSteps(workDir, runDir, scope ?? { isFull: true })) {
      if (finished.has(step.name)) continue;
      absorbInbox(); // a branch deleted or merged meanwhile is cancelled here
      if (current.isCancelled) break;
      if (isFatal) {
        steps.push({ name: step.name, ok: false, skipped: true });
        continue;
      }
      setRunningStep(step.name);
      const outcome = await runStep(step, workDir, runDir, quarantine);
      if (current.isYielded) break; // stopped halfway: it runs again on resume
      steps.push(outcome);
      if (!outcome.ok && step.isFatal) isFatal = true;
    }
  } catch (error) {
    steps.push({ name: error.step || "checkout", ok: false, log: path.join(runDir, "runner.txt"), ...(error.isEnvironmentError ? { isEnvironmentError: true, error: error.message } : {}) });
    fs.appendFileSync(path.join(runDir, "runner.txt"), `${error.stack || error}\n`);
  } finally {
    if (current.isYielded) killLeftovers(workDir);
    else removeWorkDir(workDir);
    const keptTmp = removeRunTmpDir(current.tmpDir);
    if (keptTmp) log(keptTmp);
    releaseLock?.();
  }
  if (current.isYielded) {
    log(`yielded ${job.branch}@${job.sha.slice(0, 8)} after ${steps.map((step) => step.name).join(", ") || "checkout"}`);
    current = null;
    return { ...job, resume: { steps, mainSha, scope } };
  }
  const result = {
    ...job,
    startedAt,
    finishedAt: new Date().toISOString(),
    mainSha,
    ...(scope ? { scope } : {}),
    status: current.isCancelled ? "cancelled" : runStatus(steps),
    ...(current.cancelReason ? { cancelReason: current.cancelReason } : {}),
    logDir: runDir,
    steps,
  };
  fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result, null, 2));
  log(`end ${job.branch}@${job.sha.slice(0, 8)}: ${result.status}`);
  current = null;
  return null;
}

// Everything a job starts writes its temp files (browser profiles, test folders) in the job's own folder.
function openJobTmpDir(runDir) {
  sweepTmpDirs();
  const { refusal, warning } = checkTmpSpace();
  if (warning) {
    log(warning);
    fs.appendFileSync(path.join(runDir, "runner.txt"), `${warning}\n`);
  }
  const machineError = (message) => Object.assign(new Error(message), { step: "temp space", isEnvironmentError: true });
  if (refusal) {
    log(refusal);
    throw machineError(refusal);
  }
  try {
    current.tmpDir = createRunTmpDir(SUITES_TMP_PREFIX);
  } catch (error) {
    throw machineError(`no temp folder for this run: ${error.message}`);
  }
}

function sweepTmpDirs() {
  for (const dir of removeDeadRunTmpDirs()) log(`deleted ${dir}, left by a run that died`);
}

// A branch is tested merged with the latest main: old branch code alone may run outdated, unsafe test servers.
// Returns the main sha merged in, or null for main itself.
function mergeMain(job, workDir, runDir) {
  if (job.branch === MAIN_BRANCH) return null;
  const mainSha = git(["rev-parse", "--verify", "--quiet", `refs/heads/${MAIN_BRANCH}`], { isChecked: false }).trim();
  if (!mainSha) throw Object.assign(new Error("main is missing from the CI repo: the poller pushes it with each branch"), { step: "merge main" });
  const merge = spawnSync("git", ["-C", workDir, "-c", "user.name=noyau-suites", "-c", "user.email=noyau-suites@localhost", "merge", "--no-edit", "--quiet", mainSha], { encoding: "utf8" });
  fs.writeFileSync(path.join(runDir, "merge-main.txt"), `${merge.stdout}${merge.stderr}`);
  if (merge.status !== 0) throw Object.assign(new Error(`does not merge cleanly with main @${mainSha.slice(0, 8)}: rebase the branch on origin/main`), { step: "merge main" });
  return mainSha;
}

// A pushed branch runs the specs its change affects (scripts/affected-specs.mjs, on the branch merged with main);
// anything else, or a tree without the script, runs the full suite.
function selectScope(job, workDir, runDir, mainSha) {
  const script = path.join(workDir, "scripts", "affected-specs.mjs");
  if (isFullSuiteJob(job) || !mainSha || !fs.existsSync(script)) return { isFull: true };
  const selection = spawnSync(process.execPath, [script, "--base", mainSha, "--explain"], { cwd: workDir, encoding: "utf8" });
  fs.writeFileSync(path.join(runDir, "affected-specs.txt"), `${selection.stderr}\n${selection.stdout}`);
  if (selection.status !== 0) return { isFull: true };
  return parseAffectedSpecs(selection.stdout);
}

function jobSteps(workDir, runDir, scope = { isFull: true }) {
  const browsers = scope.isFull && !scope.isChromiumOnly ? BROWSERS : [GATING_E2E_BROWSER];
  // Branches older than the config quarantine ignore PW_BROWSER: they get the --browser flag instead.
  const browserFlag = (browser) => (readText(path.join(workDir, "playwright.config.mjs")).includes("PW_BROWSER") ? [] : [`--browser=${browser}`]);
  // specs: what to run, all of them when empty. A resumed step passes only the spec files it has not finished.
  const playwright = (browser) => (specs) => ["npx", "playwright", "test", ...specs, ...browserFlag(browser), `--workers=${E2E_WORKERS}`, `--reporter=line,json,${path.join(import.meta.dirname, "suites-reporter.mjs")}`];
  const e2e = browsers.map((browser) => ({
    name: `e2e ${browser}`,
    browser,
    kind: "e2e",
    isGating: browser === GATING_E2E_BROWSER,
    specs: scope.isFull ? [] : scope.appSpecs,
    argvFor: playwright(browser),
    env: { PW_BROWSER: browser, PW_PORT: String(ports.app), PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(runDir, `e2e-${browser}.json`) },
  }));
  const siteEnv = { PW_PORT: String(ports.app), SITE_URL: `http://127.0.0.1:${ports.site}`, DEMO_URL: `http://127.0.0.1:${ports.demo}` };
  const site = browsers.map((browser) => ({
    name: `site ${browser}`,
    browser,
    kind: "e2e",
    needsSiteServers: true,
    specs: scope.isFull ? SITE_SPECS : scope.siteSpecs,
    argvFor: playwright(browser),
    env: { ...siteEnv, PW_BROWSER: browser, PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(runDir, `site-${browser}.json`) },
  }));
  const common = [
    { name: "install", kind: "install", isFatal: true, argv: ["npm", "ci", "--no-audit", "--no-fund"] },
    { name: "browsers", kind: "install", isFatal: true, argv: ["npx", "playwright", "install", ...browsers] },
    { name: "build", isFatal: true, argv: ["npm", "run", "build", "--", "--manifest"] },
  ];
  const checks = [
    { name: "checks", argv: ["bash", "-c", checksScript(readJson(path.join(workDir, "package.json"))?.scripts, (file) => fs.existsSync(path.join(workDir, file)))] },
    { name: "unit", kind: "unit", argv: ["npm", "test"] },
  ];
  const siteBuild = { name: "site build", isFatal: true, argv: ["npm", "run", "build:site"] };
  if (scope.isFull) return [...common, siteBuild, ...checks, ...e2e.filter((step) => step.isGating), ...site, ...e2e.filter((step) => !step.isGating)];
  // Affected specs: Chromium only (WebKit and Firefox run each night on main), the site step only for site specs.
  const isGatingBrowser = (step) => step.browser === GATING_E2E_BROWSER;
  return [
    ...common,
    ...(scope.siteSpecs.length ? [siteBuild] : []),
    ...checks,
    ...(scope.appSpecs.length ? e2e.filter(isGatingBrowser) : []),
    ...(scope.siteSpecs.length ? site.filter(isGatingBrowser) : []),
  ];
}

// Other agents run servers on this machine: a job takes the first three free ports of its range.
function pickJobPorts() {
  const picked = pickPorts(listeners());
  if (!picked) throw Object.assign(new Error(`no three free ports in ${RUNNER_PORT_RANGE.join("-")}: ${takenPortsMessage(rangePorts(), listeners(), describeProcess)}`), { step: "ports", isEnvironmentError: true });
  return picked;
}

function rangePorts() {
  return Array.from({ length: RUNNER_PORT_RANGE[1] - RUNNER_PORT_RANGE[0] + 1 }, (_, index) => RUNNER_PORT_RANGE[0] + index);
}

function listeners() {
  return parseListeners(spawnSync("ss", ["-ltnpH"], { encoding: "utf8" }).stdout || "");
}

function describeProcess(pid) {
  const cmd = readText(`/proc/${pid}/cmdline`).split("\0").filter(Boolean).join(" ").slice(0, 120);
  let cwd = "";
  try {
    cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
  } catch {}
  return cmd ? `${cmd}${cwd ? ` in ${cwd}` : ""}` : null;
}

// The previous step's servers may take a moment to close: wait for them before blaming another process.
async function waitForFreePorts(wanted, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const taken = takenPortsMessage(wanted, listeners(), describeProcess);
    if (!taken || Date.now() > deadline) return taken;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function stepPorts(step) {
  return step.kind === "e2e" ? [ports.app, ...(step.needsSiteServers ? [ports.site, ports.demo] : [])] : [];
}

async function runStep(step, workDir, runDir, quarantine) {
  const logName = `${step.name.replace(/\s+/g, "-")}.txt`;
  const logPath = path.join(runDir, logName);
  const started = Date.now();
  const takenBefore = await waitForFreePorts(stepPorts(step));
  if (takenBefore) return environmentError(step, logPath, started, takenBefore);
  const timeoutMs = STEP_TIMEOUT_MS[step.kind] || STEP_TIMEOUT_MS.other;
  if (step.kind === "e2e") return runE2eStep(step, { workDir, runDir, logPath, timeoutMs, started, quarantine });
  const exitCode = await runLogged(step.argv, { cwd: workDir, env: step.env, logPath, timeoutMs });
  const outcome = stepOutcome(step, logPath, started, exitCode);
  return step.kind === "unit" ? withFailures(outcome, parseTap(fs.readFileSync(logPath, "utf8")), [], null) : outcome;
}

function stepOutcome(step, logPath, started, exitCode) {
  return { name: step.name, ok: exitCode === 0, exitCode, durationMs: Date.now() - started, log: logPath, isGating: step.isGating !== false };
}

// A step stopped halfway by a yield keeps the results of its finished spec files and runs only the others.
async function runE2eStep(step, { workDir, runDir, logPath, timeoutMs, started, quarantine }) {
  const finishedPath = path.join(runDir, `${step.name.replace(/\s+/g, "-")}-finished.jsonl`);
  const reportPath = step.env.PLAYWRIGHT_JSON_OUTPUT_NAME;
  const before = parseFinishedSpecs(readText(finishedPath));
  if (before.remaining) log(`${step.name}: ${before.finishedCount} spec files already finished, ${before.remaining.length} left`);
  const startedInAll = started - before.elapsedMs;
  const passed = (parsed) => withFailures({ ...stepOutcome(step, logPath, startedInAll, 0), ok: !parsed.failures.length }, parsed, quarantine, step.browser);
  if (before.remaining?.length === 0) return passed(before.parsed);
  fs.rmSync(reportPath, { force: true });
  const servers = step.needsSiteServers ? await startSiteServers(workDir, runDir) : [];
  const argv = step.argvFor(before.remaining ? before.remaining.map(specPattern) : step.specs);
  const exitCode = await runLogged(argv, { cwd: workDir, env: { ...step.env, NOYAU_SUITES_FINISHED: finishedPath }, logPath, timeoutMs });
  for (const server of servers) killGroup(server);
  // The leading line break closes a line the kill may have cut short.
  if (current.isYielded) fs.appendFileSync(finishedPath, `\n${JSON.stringify({ elapsedMs: Date.now() - started })}\n`);
  // Taken between the check and Playwright's start: still the machine, not the branch.
  if (exitCode !== 0 && PORT_IN_USE.test(readText(logPath))) {
    return environmentError(step, logPath, startedInAll, takenPortsMessage(stepPorts(step), listeners(), describeProcess) || "a port of this step was in use when Playwright started");
  }
  const report = readJson(reportPath);
  if (!report) return stepOutcome(step, logPath, startedInAll, exitCode);
  const parsed = parsePlaywrightReport(report);
  const merged = mergeParsedReports(before.parsed, parsed);
  if (exitCode === 0) return passed(merged);
  // Red without a failing test of its own: a crash, which the quarantined failures of an earlier part must not excuse.
  if (!parsed.failures.length && !merged.errors.length) merged.errors.push(`Playwright exited with ${exitCode}`);
  return withFailures(stepOutcome(step, logPath, startedInAll, exitCode), merged, quarantine, step.browser);
}

function environmentError(step, logPath, started, message) {
  fs.appendFileSync(logPath, `\n[suites] ${message}\n`);
  return { name: step.name, ok: false, isEnvironmentError: true, error: message, durationMs: Date.now() - started, log: logPath, isGating: step.isGating !== false };
}

// The step passes when its only failures are quarantined; a crash with no failing test stays red.
function withFailures(outcome, parsed, quarantine, browser) {
  const { blocking, quarantined } = splitQuarantined(parsed.failures, quarantine, browser);
  const hasOnlyQuarantined = !outcome.ok && parsed.failures.length > 0 && blocking.length === 0 && !parsed.errors?.length;
  return { ...outcome, ok: outcome.ok || hasOnlyQuarantined, counts: { ...parsed.counts, flaky: parsed.flaky?.length || 0 }, failures: blocking, quarantined };
}

async function startSiteServers(workDir, runDir) {
  const site = spawnLogged([process.execPath, path.join(import.meta.dirname, "suites-runner.mjs"), "static", path.join(workDir, "dist-site"), String(ports.site)], { cwd: workDir, logPath: path.join(runDir, "site-server.txt") });
  const demo = spawnLogged([process.execPath, "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(ports.demo), "--strictPort"], { cwd: workDir, env: { VITE_NOYAU_DEMO: "1" }, logPath: path.join(runDir, "demo-server.txt") });
  await Promise.all([waitForUrl(`http://127.0.0.1:${ports.site}/`), waitForUrl(`http://127.0.0.1:${ports.demo}/`)]);
  return [site, demo];
}

// --- Processes ------------------------------------------------------------

function spawnLogged(argv, { cwd, env = {}, logPath }) {
  const out = fs.openSync(logPath, "a");
  const child = spawn(argv[0], argv.slice(1), { cwd, env: { ...process.env, TMPDIR: current.tmpDir, ...env }, stdio: ["ignore", out, out], detached: true });
  fs.closeSync(out);
  return child;
}

function runLogged(argv, { cwd, env, logPath, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawnLogged(argv, { cwd, env, logPath });
    current.child = child;
    const timer = setTimeout(() => {
      fs.appendFileSync(logPath, `\n[suites] step timed out after ${Math.round(timeoutMs / MINUTE_MS)} min\n`);
      killGroup(child);
    }, timeoutMs);
    // While a step runs, newer pushes still arrive and may cancel it.
    const inboxTimer = setInterval(absorbInbox, IDLE_POLL_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(inboxTimer);
      killGroup(child); // leftovers such as a vite server started by Playwright
      resolve(code ?? 1);
    });
    child.on("error", (error) => {
      fs.appendFileSync(logPath, `\n[suites] ${error.message}\n`);
    });
  });
}

// Holds the machine lock through a flock child until the returned release is called; null if the job was cancelled meanwhile.
// The child keeps the lock while its stdin is open, so a crashed runner releases it too.
function acquireMachineLock() {
  return new Promise((resolve) => {
    const holder = spawn("flock", [MACHINE_LOCK, "sh", "-c", "echo locked; exec cat"], { stdio: ["pipe", "pipe", "ignore"], detached: true });
    current.child = holder;
    const inboxTimer = setInterval(absorbInbox, IDLE_POLL_MS);
    let isHeld = false;
    holder.stdout.once("data", () => {
      isHeld = true;
      clearInterval(inboxTimer);
      const yieldTimer = setInterval(yieldToWaitingSuite, IDLE_POLL_MS);
      resolve(() => {
        clearInterval(yieldTimer);
        holder.stdin.end();
        killGroup(holder);
      });
    });
    holder.on("close", () => {
      clearInterval(inboxTimer);
      if (!isHeld) resolve(null);
    });
  });
}

// A suite someone waits for (the merge gate's flock) always goes first: the job stops and is queued again.
function yieldToWaitingSuite() {
  if (!current || current.isCancelled) return;
  let waiters = 0;
  try {
    waiters = countLockWaiters(fs.readFileSync("/proc/locks", "utf8"), fs.statSync(MACHINE_LOCK).ino);
  } catch {
    return;
  }
  if (!waiters) return;
  current.isYielded = true;
  cancelRunning("yielding the machine lock to a waiting suite");
}

// Tests leave detached processes (tmux servers in their own session and scope): kill those working inside the job's
// folder, found by /proc/<pid>/cwd, never by name on this shared machine.
function killLeftovers(workDir) {
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    let cwd;
    try {
      cwd = fs.readlinkSync(`/proc/${pid}/cwd`).replace(/ \(deleted\)$/, "");
    } catch {
      continue;
    }
    if (Number(pid) === process.pid || (cwd !== workDir && !cwd.startsWith(`${workDir}/`))) continue;
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

// Only the group this runner started: never kill by name on this shared machine.
function killGroup(child) {
  if (!child?.pid) return;
  const signal = (name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      // Already gone.
    }
  };
  signal("SIGTERM");
  setTimeout(() => signal("SIGKILL"), KILL_GRACE_MS).unref();
}

function git(gitArgs, { isChecked = true } = {}) {
  const result = spawnSync("git", ["-C", REPO, ...gitArgs], { encoding: "utf8" });
  if (isChecked && result.status !== 0) throw new Error(`git ${gitArgs.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout;
}

async function waitForUrl(url) {
  const deadline = Date.now() + SERVER_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      await fetch(url);
      return;
    } catch {
      await sleep(1000);
    }
  }
}

// --- Helpers --------------------------------------------------------------

function readQuarantine(workDir) {
  const json = readJson(path.join(workDir, "e2e", "quarantine.json"));
  return json ? loadQuarantine(json) : [];
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function log(message) {
  console.log(`${new Date().toISOString()} ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Static server for dist-site that answers unknown paths with 404.html, like the production host.
function serveStatic(root, port) {
  const base = path.resolve(root);
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".mp4": "video/mp4", ".xml": "application/xml", ".txt": "text/plain", ".woff2": "font/woff2", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
  http.createServer((request, response) => {
    let file = path.join(base, decodeURIComponent(new URL(request.url, "http://localhost").pathname));
    if (!file.startsWith(base)) file = base;
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    else if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
    const isFound = fs.existsSync(file);
    response.writeHead(isFound ? 200 : 404, { "content-type": types[path.extname(isFound ? file : "404.html")] || "application/octet-stream" });
    fs.createReadStream(isFound ? file : path.join(base, "404.html")).pipe(response);
  }).listen(Number(port), "127.0.0.1");
}
