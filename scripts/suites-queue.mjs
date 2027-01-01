// SPDX-License-Identifier: AGPL-3.0-only
// Pure logic of the automatic suites: queue order, report parsing, quarantine and the summary sent to agents.
// Used by scripts/suites.mjs (this server) and scripts/suites-runner.mjs (CI machine); no I/O here.
import { stripVTControlCharacters } from "node:util";

export const MAIN_BRANCH = "main";
export const INTEGRATE_PREFIX = "integrate/";
export const CANCEL_ALL = "all";
// Older branch lists are not trusted for "deleted": the poller may be stopped or run older code.
export const LIVE_REFS_MAX_AGE_MS = 10 * 60_000;
export const MAX_LISTED_FAILURES = 15;
// The full suite of main runs each night from this local hour. Branches are tested by the merge gate, all in one run.
export const NIGHTLY_HOUR = 2;
const NIGHTLY_WINDOW_HOURS = 4;
/** How long ssh waits for the test machine: one that starts on demand may first wait for memory (scripts/suites-vm.mjs). */
export const connectSeconds = ({ onDemand = false } = {}) => (onDemand ? 1200 : 10);
// Served by a static dist-site and a demo vite: run in the site step, not with the app's e2e.
export const SITE_SPECS = ["e2e/site.spec.mjs", "e2e/demo-tour.spec.mjs"];
// Ports on the CI machine: the runner picks its free ones in its range at each job; agents' own servers there use
// AGENT_PORT_RANGE and the integrator's manual runs 4381-4384.
export const RUNNER_PORT_RANGE = [4390, 4399];
export const AGENT_PORT_RANGE = [4500, 4599];
// Playwright's message when its web server port is already taken by another process.
export const PORT_IN_USE = /is already used, make sure that nothing is running on the port/;
const SHORT_SHA_LENGTH = 8;
const MS_PER_MINUTE = 60_000;

export function shortSha(sha) {
  return String(sha || "").slice(0, SHORT_SHA_LENGTH);
}

export function jobId(branch, sha, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const slug = String(branch).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60);
  return `${stamp}-${slug}-${shortSha(sha)}`;
}

// state: { queue: Job[], running: Job | null }, Job: { id, branch, sha, pushedAt }.
// The newest push of a branch wins: older queued jobs of that branch are dropped, and a running one is cancelled.
// main runs only when nothing else waits (the integrator runs the full suite before pushing it): a branch job drops a
// queued main and stops a running one, and main is not queued while a branch job waits.
export function enqueueJob(state, job) {
  const queue = state.queue || [];
  const running = state.running || null;
  const isKnown = (other) => other.branch === job.branch && other.sha === job.sha;
  if ((running && isKnown(running)) || queue.some(isKnown)) return { state, dropped: [], isDuplicate: true, shouldCancelRunning: false };
  const isMain = job.branch === MAIN_BRANCH;
  const yieldsToJob = (other) => other.branch === job.branch || (!isMain && other.branch === MAIN_BRANCH && !other.isNightly);
  const kept = queue.filter((other) => !yieldsToJob(other));
  const isMainBehindBranch = isMain && !job.isNightly && !job.isManual && kept.length > 0;
  const dropped = [...queue.filter(yieldsToJob), ...(isMainBehindBranch ? [job] : [])];
  const nextQueue = isMainBehindBranch ? kept : [...kept, job];
  const shouldCancelRunning = Boolean(running && !isMainBehindBranch && yieldsToJob(running));
  return { state: { ...state, queue: nextQueue }, dropped, isDuplicate: false, shouldCancelRunning };
}

// The nightly main run and integrate/* jobs queued by hand first, then branches in push order; another main last,
// when it is all that is left.
export function nextJob(queue) {
  if (!queue?.length) return null;
  const first = queue.filter((job) => job.isNightly || job.branch.startsWith(INTEGRATE_PREFIX));
  const branches = queue.filter((job) => job.branch !== MAIN_BRANCH);
  const candidates = first.length ? first : branches.length ? branches : queue;
  return [...candidates].sort((a, b) => String(a.pushedAt).localeCompare(String(b.pushedAt)))[0];
}

// The runner's state file as read back: fields it does not list here, such as lastNightlyDay, are kept.
export function restoreState(saved) {
  return { ...saved, queue: saved?.queue || [], running: saved?.running || null };
}

export function takeNextJob(state) {
  const job = nextJob(state.queue);
  if (!job) return { state, job: null };
  const queue = state.queue.filter((other) => other !== job && !(job.branch !== MAIN_BRANCH && other.branch === MAIN_BRANCH && !other.isNightly));
  return { state: { ...state, queue, running: job }, job };
}

// The integrator re-applies a branch's commits on the integrate branch (renumbered versions, new shas): a branch is
// stacked when every commit it adds over main has its subject among the integrate branch's commits over main.
export function isStackedBySubjects(branchSubjects, integrateSubjects) {
  const stacked = new Set(integrateSubjects.map((subject) => subject.trim()));
  const own = branchSubjects.map((subject) => subject.trim()).filter(Boolean);
  return own.length > 0 && own.every((subject) => stacked.has(subject));
}

// The first live integrate/* branch (other than the job's own) whose head contains sha, or null.
export function findStackingBranch(branch, sha, heads, contains) {
  for (const [name, head] of Object.entries(heads || {})) {
    if (name === branch || !name.startsWith(INTEGRATE_PREFIX) || branch === MAIN_BRANCH) continue;
    if (head === sha || contains(head, sha)) return name;
  }
  return null;
}

// How many processes wait for the flock on this inode, from /proc/locks (waiters are the "->" lines).
export function countLockWaiters(procLocks, inode) {
  return String(procLocks).split("\n").filter((line) => {
    const fields = line.trim().split(/\s+/);
    return fields[1] === "->" && fields[2] === "FLOCK" && fields[6]?.split(":")[2] === String(inode);
  }).length;
}

// The public CI job's checks (.github/workflows/ci.yml): npm scripts run only when the tested tree has them, so older
// branches still pass the step.
export const CHECKS = [
  { name: "typecheck", npmScript: "typecheck" },
  { name: "lint", npmScript: "lint" },
  { name: "architecture", npmScript: "check:architecture" },
  { name: "i18n", file: "scripts/i18n-check.mjs" },
  { name: "lint:css", npmScript: "lint:css" },
  { name: "lint:text", npmScript: "lint:text" },
  { name: "bundle budget", file: "scripts/perf/bundle-budget.mjs" },
];

// One shell script running every available check, each under a header with its errors, failing if any failed.
export function checksScript(scripts, hasFile) {
  const lines = ["status=0"];
  for (const check of CHECKS) {
    const isAvailable = check.npmScript ? Boolean(scripts?.[check.npmScript]) : hasFile(check.file);
    const command = check.npmScript ? `npm run ${check.npmScript}` : `node ${check.file}`;
    lines.push(isAvailable ? `echo "== ${check.name}: ${command}"; ${command} 2>&1 || { echo "== ${check.name} FAILED"; status=1; }` : `echo "== ${check.name}: not in this tree, skipped"`);
  }
  lines.push("exit $status");
  return lines.join("\n");
}

// The full suite for main, the nightly run, integrate/* and jobs queued by hand; a pushed branch runs its affected specs.
export function isFullSuiteJob(job) {
  return job.branch === MAIN_BRANCH || Boolean(job.isNightly || job.isManual) || job.branch.startsWith(INTEGRATE_PREFIX);
}

// stdout of scripts/affected-specs.mjs -> { isFull: true, isChromiumOnly: true } or { isFull: false, appSpecs, siteSpecs }.
// A branch whose change touches everything still runs Chromium only: WebKit and Firefox run on main each night.
export function parseAffectedSpecs(stdout) {
  const lines = String(stdout).split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.includes("all")) return { isFull: true, isChromiumOnly: true };
  return { isFull: false, appSpecs: lines.filter((spec) => !SITE_SPECS.includes(spec)), siteSpecs: lines.filter((spec) => SITE_SPECS.includes(spec)) };
}

// The local day (YYYY-MM-DD) whose nightly run is due at now, or null: once a day, from NIGHTLY_HOUR for a few hours
// in case the runner was down at that hour.
export function nightlyDue(now, lastNightlyDay) {
  const local = new Date(now);
  if (local.getHours() < NIGHTLY_HOUR || local.getHours() >= NIGHTLY_HOUR + NIGHTLY_WINDOW_HOURS) return null;
  const day = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
  return day === lastNightlyDay ? null : day;
}

// Why a queued or running job is no longer worth its machine time, or null. liveRefs: { main, heads, syncedAt } from
// the last poll (null before the first one); isMergedIntoMain tells whether the job's commit is contained in main.
export function staleReason(job, { liveRefs, isMergedIntoMain = false, stackedIn = null, now = Date.now() }) {
  if (job.branch === MAIN_BRANCH) return null;
  const isFresh = now - Date.parse(liveRefs?.syncedAt) <= LIVE_REFS_MAX_AGE_MS;
  if (isFresh && liveRefs.heads && !(job.branch in liveRefs.heads)) return "branch deleted";
  if (isMergedIntoMain) return "already in main";
  if (isFresh && stackedIn && !job.isManual) return `already stacked in ${stackedIn}`;
  return null;
}

export function dropStaleJobs(state, reasonOf) {
  const dropped = [];
  const queue = state.queue.filter((job) => {
    const reason = reasonOf(job);
    if (reason) dropped.push({ job, reason });
    return !reason;
  });
  return { state: { ...state, queue }, dropped };
}

// target: a branch name or "all".
export function cancelJobs(state, target) {
  const isTarget = (job) => target === CANCEL_ALL || job.branch === target;
  const dropped = state.queue.filter(isTarget);
  const shouldCancelRunning = Boolean(state.running && isTarget(state.running));
  return { state: { ...state, queue: state.queue.filter((job) => !isTarget(job)) }, dropped, shouldCancelRunning };
}

export function parseLsRemote(text) {
  const refs = {};
  for (const line of String(text).split("\n")) {
    const match = line.match(/^([0-9a-f]{40})\s+refs\/heads\/(.+)$/);
    if (match) refs[match[2]] = match[1];
  }
  return refs;
}

export function parseWorktreeList(porcelain) {
  return String(porcelain).split(/\n\n+/).map((block) => {
    const worktreePath = block.match(/^worktree (.+)$/m)?.[1];
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
    return worktreePath && branch ? { path: worktreePath, branch } : null;
  }).filter(Boolean);
}

// Agents working in a worktree of the branch. main is the integrator's: it is not mapped to whoever sits in the main checkout.
export function agentsForBranch(branch, { agents, worktrees }) {
  if (branch === MAIN_BRANCH) return [];
  const paths = worktrees.filter((worktree) => worktree.branch === branch).map((worktree) => worktree.path);
  const isInside = (cwd) => paths.some((worktreePath) => cwd === worktreePath || String(cwd).startsWith(`${worktreePath}/`));
  return [...new Set(agents.filter((agent) => agent.cwd && isInside(agent.cwd)).map((agent) => agent.id))];
}

// Playwright JSON reporter output → counts and failing tests ("e2e/<file>:<line>").
const MAX_ERROR = 300;
// The start of an error on one line, without colours: enough to know what broke, for a message.
const shortError = (text) => stripVTControlCharacters(String(text)).replace(/\s+/g, " ").trim().slice(0, MAX_ERROR);
const withError = (failure, text) => (text ? { ...failure, error: shortError(text) } : failure);

export function parsePlaywrightReport(report) {
  const failures = [];
  const flaky = [];
  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      const id = `e2e/${spec.file}:${spec.line}`;
      for (const test of spec.tests || []) {
        if (test.status === "unexpected") failures.push(withError({ id, title: spec.title }, test.results?.findLast(({ error }) => error)?.error.message));
        if (test.status === "flaky") flaky.push({ id, title: spec.title });
      }
    }
    for (const child of suite.suites || []) visit(child);
  };
  for (const suite of report?.suites || []) visit(suite);
  const stats = report?.stats || {};
  const errors = (report?.errors || []).map((error) => String(error.message || error).split("\n")[0]);
  return {
    counts: { passed: stats.expected || 0, failed: stats.unexpected || 0, flaky: stats.flaky || 0, skipped: stats.skipped || 0 },
    failures: dedupeTests(failures),
    flaky: dedupeTests(flaky),
    errors,
  };
}

/** What each spec file did in a Playwright JSON report: { "e2e/a.spec.mjs": { passed, skipped, failed } }. A test that passed on a retry counts as failed. */
export function resultsBySpec(report) {
  const results = {};
  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      const result = (results[`e2e/${spec.file}`] ??= { passed: 0, skipped: 0, failed: 0 });
      for (const { status } of spec.tests || []) result[{ expected: "passed", skipped: "skipped" }[status] || "failed"] += 1;
    }
    for (const child of suite.suites || []) visit(child);
  };
  for (const suite of report?.suites || []) visit(suite);
  return results;
}

// Lines of scripts/suites-reporter.mjs, from the runs of a step stopped halfway → what is over and what is left to run.
// remaining is null when nothing is known yet: the step then runs whole.
export function parseFinishedSpecs(text) {
  const entries = String(text || "").split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; } // cut short by the kill
  });
  const finished = new Map(entries.filter((entry) => entry.file).map((entry) => [entry.file, entry]));
  // The first run plans every file, the next ones only what was left.
  const planned = entries.find((entry) => entry.planned)?.planned || null;
  const suites = [...finished.values()];
  const count = (status) => suites.flatMap((suite) => suite.specs).filter((spec) => spec.tests[0].status === status).length;
  const stats = { expected: count("expected"), unexpected: count("unexpected"), flaky: count("flaky"), skipped: count("skipped") };
  return {
    parsed: parsePlaywrightReport({ suites, stats }),
    finishedCount: finished.size,
    remaining: planned && finished.size ? planned.filter((file) => !finished.has(file)) : null,
    elapsedMs: entries.reduce((total, entry) => total + (entry.elapsedMs || 0), 0),
  };
}

/** Playwright arguments for these failed tests alone: by line, and by title for the tests a loop writes on one line. */
export function onlyFailed(failures) {
  const titles = [...new Set(failures.map(({ title }) => title.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")))];
  // Playwright matches a title followed by its tags.
  return [...new Set(failures.map(({ id }) => id)), "--grep", `(?:^| )(?:${titles.join("|")})(?: @\\S+)*$`];
}

// Playwright's file arguments are patterns: this one matches that spec file only.
export function specPattern(file) {
  return `/e2e/${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

export function mergeParsedReports(first, second) {
  const counts = Object.fromEntries(Object.keys(first.counts).map((name) => [name, first.counts[name] + second.counts[name]]));
  const join = (name) => [...first[name], ...second[name]];
  return { counts, failures: dedupeTests(join("failures")), flaky: dedupeTests(join("flaky")), errors: join("errors") };
}

// Result of a Playwright step: before holds the finished spec files of its earlier parts, report the JSON report of the
// last one (null when missing or unreadable). A crash is an error, which no quarantined failure excuses.
export function judgePlaywrightStep({ exitCode, before, report }) {
  const last = parsePlaywrightReport(report);
  const crash = !report ? `Playwright exited with ${exitCode} and left no readable report`
    : exitCode !== 0 && !last.failures.length && !last.errors.length ? `Playwright exited with ${exitCode} without a failing test` : null;
  const parsed = mergeParsedReports(before, crash ? { ...last, errors: [...last.errors, crash] } : last);
  return { ok: exitCode === 0 && !crash && !parsed.failures.length, parsed, crash };
}

// The step passes when its only failures are quarantined; a crash with no failing test stays red.
export function withFailures(outcome, parsed, quarantine, browser) {
  const { blocking, quarantined } = splitQuarantined(parsed.failures, quarantine, browser);
  const hasOnlyQuarantined = !outcome.ok && parsed.failures.length > 0 && blocking.length === 0 && !parsed.errors?.length;
  return { ...outcome, ok: outcome.ok || hasOnlyQuarantined, counts: { ...parsed.counts, flaky: parsed.flaky?.length || 0 }, failures: blocking, quarantined };
}

// The error in the details that follow a "not ok" line: on its own line, or under "error: |-".
function tapError(lines, from) {
  for (let at = from; at < lines.length && !/^\s*(\.\.\.$|(not )?ok \d+ |# )/.test(lines[at]); at += 1) {
    const error = lines[at].match(/^\s*error: (.*)$/)?.[1];
    if (error === undefined) continue;
    if (!/^[|>]-?$/.test(error)) return error.replace(/^(['"])(.*)\1$/, "$2");
    const end = lines.findIndex((line, index) => index > at && (/^\s*\.\.\.$/.test(line) || /^\s*(code|name|expected|actual|operator|stack): /.test(line)));
    return lines.slice(at + 1, Math.min(end < 0 ? lines.length : end, at + 5)).join(" ");
  }
  return null;
}

// node --test TAP output → counts and the innermost failing tests (a failing file is reported only through its tests).
export function parseTap(text) {
  const failures = [];
  let lastIndent = -1;
  const lines = String(text).split("\n");
  for (const [index, line] of lines.entries()) {
    const match = line.match(/^(\s*)not ok \d+ - (.*)$/);
    if (!match || /#\s*(SKIP|TODO)\b/i.test(match[2])) continue;
    const indent = match[1].length;
    const isParentOfLast = lastIndent > indent;
    if (!isParentOfLast) failures.push(withError({ id: match[2].trim(), title: match[2].trim() }, tapError(lines, index + 1)));
    lastIndent = indent;
  }
  const count = (name) => Number(String(text).match(new RegExp(`^# ${name} (\\d+)$`, "m"))?.[1] || 0);
  return { counts: { passed: count("pass"), failed: count("fail"), skipped: count("skipped") }, failures: dedupeTests(failures) };
}

// e2e/quarantine.json: an array, or { tests: [...] }; each entry names a test by "file:line", a file, or a title.
// Optional "browser" limits the entry to one browser. Unknown fields (date, owner, reason, issue) are kept for the report.
export function loadQuarantine(json) {
  const entries = Array.isArray(json) ? json : json?.tests || json?.entries || [];
  return entries.map((entry) => (typeof entry === "string" ? { id: entry } : entry))
    .filter((entry) => entry && (entry.id || entry.test || entry.title));
}

export function isQuarantined(failure, entries, browser) {
  return entries.some((entry) => {
    if (entry.browser && browser && entry.browser !== browser) return false;
    const key = normalizeTestKey(entry.id || entry.test || "");
    const failureKey = normalizeTestKey(failure.id);
    if (key && (key === failureKey || (!/:\d+$/.test(key) && failureKey.startsWith(`${key}:`)))) return true;
    const title = entry.title || (!/\.spec|:\d+$/.test(key) ? entry.id || entry.test : "");
    return Boolean(title && failure.title?.includes(title));
  });
}

export function splitQuarantined(failures, entries, browser) {
  const quarantined = failures.filter((failure) => isQuarantined(failure, entries, browser));
  return { blocking: failures.filter((failure) => !quarantined.includes(failure)), quarantined };
}

// A run passes when every gating step passed; report-only steps (isGating false) and quarantined failures never block.
// "error" when only the CI machine is at fault (a port taken by another process), so the branch is not blamed.
export function runStatus(steps) {
  const failing = steps.filter((step) => step.isGating !== false && !step.ok && !step.skipped);
  if (!failing.length) return steps.some((step) => step.isGating !== false && step.skipped) ? "fail" : "pass";
  return failing.every((step) => step.isEnvironmentError) ? "error" : "fail";
}

// `ss -ltnpH` output -> Map of listening port -> { pid, name } (pid null when the process belongs to another user).
export function parseListeners(output) {
  const listeners = new Map();
  for (const line of String(output).split("\n")) {
    const fields = line.trim().split(/\s+/);
    const port = Number(fields[3]?.split(":").pop());
    if (!Number.isInteger(port) || port <= 0) continue;
    const pid = line.match(/pid=(\d+)/)?.[1];
    listeners.set(port, { pid: pid ? Number(pid) : null, name: line.match(/\(\("([^"]+)"/)?.[1] ?? null });
  }
  return listeners;
}

// The first free app, site and demo ports of the range, or null when fewer than three are free.
export function pickPorts(listeners, [first, last] = RUNNER_PORT_RANGE) {
  const free = [];
  for (let port = first; port <= last && free.length < 3; port += 1) if (!listeners.has(port)) free.push(port);
  return free.length === 3 ? { app: free[0], site: free[1], demo: free[2] } : null;
}

// "port 4391 taken by pid 123 (vite ...)" for each of the ports another process listens on, or null.
// describe(pid) gives the holder's command line and folder when known.
export function takenPortsMessage(ports, listeners, describe = () => null) {
  const taken = ports.filter((port) => listeners.has(port)).map((port) => {
    const { pid, name } = listeners.get(port);
    const detail = (pid && describe(pid)) || name || "another user's process";
    return `port ${port} taken by ${pid ? `pid ${pid} ` : ""}(${detail})`;
  });
  return taken.length ? taken.join("; ") : null;
}

export function stepLine(step) {
  if (step.skipped) return `${step.name} skipped`;
  const counts = step.counts;
  if (!counts) return `${step.name} ${step.ok ? "ok" : "FAILED"}`;
  const parts = [`${counts.passed} passed`];
  if (step.failures?.length || counts.failed) parts.push(`${step.failures?.length ?? counts.failed} failed`);
  if (step.quarantined?.length) parts.push(`${step.quarantined.length} quarantined`);
  if (counts.flaky) parts.push(`${counts.flaky} flaky`);
  return `${step.name}${step.isGating === false ? " (report only)" : ""} ${parts.join(", ")}`;
}

// Baseline of report-only failures, as "<step> <test id>" keys, kept from the latest main run.
export function failureKeys(result) {
  return (result?.steps || []).filter((step) => step.isGating === false).flatMap((step) => (step.failures || []).map((failure) => `${step.name} ${failure.id}`));
}

// Failures of report-only steps (WebKit and Firefox e2e), split into new ones and those the latest main run also has.
// baselineKeys null: no main run yet to compare with.
export function compareWithMain(result, baselineKeys) {
  const reportOnly = result.steps.filter((step) => step.isGating === false)
    .flatMap((step) => (step.failures || []).map((failure) => ({ step: step.name, ...failure })));
  const isComparable = result.branch !== MAIN_BRANCH && Array.isArray(baselineKeys);
  const known = new Set(isComparable ? baselineKeys : []);
  const isOnMain = (failure) => known.has(`${failure.step} ${failure.id}`);
  return { reportOnly, fresh: reportOnly.filter((failure) => !isOnMain(failure)), onMain: reportOnly.filter(isOnMain), isComparable };
}

export function formatSummary(result, { baselineKeys = null, host = "ci-machine" } = {}) {
  const minutes = Math.max(1, Math.round((Date.parse(result.finishedAt) - Date.parse(result.startedAt)) / MS_PER_MINUTE));
  const head = `Suites ${result.branch} @${shortSha(result.sha)}: ${result.status.toUpperCase()} in ${minutes} min on ${host} (gate: build, checks, unit, Chromium e2e, site specs).`;
  const lines = [head];
  if (result.mainSha) lines.push(`Tested merged with main @${shortSha(result.mainSha)}.`);
  if (result.scope) lines.push(result.scope.isFull ? (result.scope.isChromiumOnly ? "Full suite, Chromium only (WebKit and Firefox run on main each night)." : "Full suite.") : `Affected specs only: ${result.scope.appSpecs.length + result.scope.siteSpecs.length} (the full suite runs on main each night).`);
  lines.push(result.steps.map(stepLine).join(" · "));
  const gating = result.steps.filter((step) => step.isGating !== false)
    .flatMap((step) => (step.failures || []).map((failure) => ({ step: step.name, ...failure })));
  if (gating.length) {
    lines.push(`Failing (${gating.length}):`);
    lines.push(...listFailures(gating));
  }
  const broken = result.steps.filter((step) => step.isGating !== false && !step.ok && !step.failures?.length && !step.skipped);
  for (const step of broken) {
    lines.push(step.isEnvironmentError ? `- ${step.name}: CI machine error, not the branch: ${step.error}` : `- ${step.name} failed: see ${step.log}`);
  }
  if (result.status === "error") lines.push(`Nothing points at the branch: queue it again with \`node scripts/suites.mjs enqueue ${result.branch}\` once the port is free.`);
  const { reportOnly, fresh, onMain, isComparable } = compareWithMain(result, baselineKeys);
  if (reportOnly.length) {
    if (result.branch === MAIN_BRANCH) lines.push(`Report only, WebKit/Firefox e2e: ${countByStep(reportOnly)} (the baseline for branches).`);
    else if (!isComparable) lines.push(`Report only, WebKit/Firefox e2e: ${countByStep(reportOnly)}; no main run yet to compare with.`);
    else {
      lines.push(`Report only, WebKit/Firefox e2e failures new compared with main (${fresh.length}):`);
      lines.push(...listFailures(fresh));
      if (onMain.length) lines.push(`Also failing on main (not caused by this branch): ${countByStep(onMain)}.`);
    }
  }
  const quarantined = result.steps.reduce((total, step) => total + (step.quarantined?.length || 0), 0);
  if (quarantined) lines.push(`Quarantined failures (not blocking): ${quarantined}.`);
  lines.push(`Logs: ${host}:${result.logDir}`);
  return lines.join("\n");
}

function listFailures(failures) {
  const lines = failures.slice(0, MAX_LISTED_FAILURES).map((failure) => {
    const title = failure.title && failure.title !== failure.id ? ` ${failure.title}` : "";
    return `- [${failure.step}] ${failure.id}${title}`;
  });
  if (failures.length > MAX_LISTED_FAILURES) lines.push(`- … ${failures.length - MAX_LISTED_FAILURES} more in the logs`);
  return lines;
}

function countByStep(failures) {
  const counts = new Map();
  for (const failure of failures) counts.set(failure.step, (counts.get(failure.step) || 0) + 1);
  return [...counts].map(([step, count]) => `${count} in ${step}`).join(", ");
}

export function formatStatusLine(status, { now = Date.now(), host = "ci-machine" } = {}) {
  const parts = [];
  if (!status.isServiceActive) parts.push("service stopped");
  if (status.running) {
    const minutes = Math.round((now - Date.parse(status.running.startedAt)) / MS_PER_MINUTE);
    parts.push(`running ${status.running.branch}@${shortSha(status.running.sha)} (${status.running.step || "starting"}, ${minutes} min)`);
  } else if (status.isServiceActive) parts.push("idle");
  const queued = status.queue || [];
  parts.push(queued.length ? `queued ${queued.length}: ${queued.map((job) => `${job.branch}@${shortSha(job.sha)}`).join(", ")}` : "queue empty");
  const last = status.last;
  if (last) parts.push(`last ${last.branch}@${shortSha(last.sha)} ${last.status.toUpperCase()} at ${String(last.finishedAt).slice(11, 16)}Z`);
  return `${host}: ${parts.join(" · ")}`;
}

function normalizeTestKey(value) {
  return String(value).trim().replace(/^e2e\//, "").replace(/\.mjs(?=:|$)/, "");
}

// Tests written in a loop share their line: only the title tells them apart.
function dedupeTests(items) {
  const seen = new Set();
  const key = (item) => `${item.id}\n${item.title}`;
  return items.filter((item) => (seen.has(key(item)) ? false : seen.add(key(item))));
}
