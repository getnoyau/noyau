// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_PORT_RANGE, agentsForBranch, cancelJobs, CHECKS, checksScript, countLockWaiters, dropStaleJobs, enqueueJob, failureKeys, findStackingBranch, formatStatusLine, formatSummary, isFullSuiteJob, isQuarantined, isStackedBySubjects, jobId, judgePlaywrightStep, loadQuarantine, mergeParsedReports, nextJob, nightlyDue, onlyFailed, parseAffectedSpecs, parseFinishedSpecs, parseListeners, parseLsRemote, parsePlaywrightReport, parseTap, parseWorktreeList, pickPorts, PORT_IN_USE, restoreState, resultsBySpec, RUNNER_PORT_RANGE, runStatus, specPattern, splitQuarantined, staleReason, takeNextJob, takenPortsMessage, withFailures } from "./suites-queue.mjs";
import FinishedSpecsReporter from "./suites-reporter.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const job = (branch, sha, pushedAt) => ({ id: `${branch}-${sha.slice(0, 4)}`, branch, sha, pushedAt });

test("a newer push of a queued branch replaces the older job", () => {
  let state = { queue: [], running: null };
  state = enqueueJob(state, job("feat/x", SHA_A, "2026-12-17T10:00:00Z")).state;
  state = enqueueJob(state, job("fix/y", SHA_B, "2026-12-17T10:01:00Z")).state;
  const outcome = enqueueJob(state, job("feat/x", SHA_C, "2026-12-17T10:02:00Z"));
  assert.deepEqual(outcome.state.queue.map((queued) => `${queued.branch}@${queued.sha[0]}`), ["fix/y@b", "feat/x@c"]);
  assert.deepEqual(outcome.dropped.map((dropped) => dropped.sha), [SHA_A]);
  assert.equal(outcome.shouldCancelRunning, false);
});

test("a newer push of the running branch asks to cancel it; the same sha again is a duplicate", () => {
  const state = { queue: [], running: job("feat/x", SHA_A, "2026-12-17T10:00:00Z") };
  assert.equal(enqueueJob(state, job("feat/x", SHA_B, "2026-12-17T10:05:00Z")).shouldCancelRunning, true);
  assert.equal(enqueueJob(state, job("fix/y", SHA_B, "2026-12-17T10:05:00Z")).shouldCancelRunning, false);
  const duplicate = enqueueJob(state, job("feat/x", SHA_A, "2026-12-17T10:06:00Z"));
  assert.equal(duplicate.isDuplicate, true);
  assert.deepEqual(duplicate.state.queue, []);
});

test("branches run in push order; main only when nothing else waits", () => {
  const queue = [job("fix/y", SHA_B, "2026-12-17T10:02:00Z"), job("feat/x", SHA_A, "2026-12-17T10:01:00Z"), job("main", SHA_C, "2026-12-17T10:00:00Z")];
  assert.equal(nextJob(queue).branch, "feat/x");
  assert.equal(nextJob([queue[2]]).branch, "main");
  assert.equal(nextJob([]), null);
  const taken = takeNextJob({ queue, running: null });
  assert.equal(taken.state.running.branch, "feat/x");
  assert.deepEqual(taken.state.queue.map((queued) => queued.branch), ["fix/y"], "a queued main is dropped when a branch runs");
});

test("main yields: a branch job drops a queued main and stops a running one; main is not queued behind a branch", () => {
  const mainJob = job("main", SHA_C, "2026-12-17T10:00:00Z");
  const branchJob = job("feat/x", SHA_A, "2026-12-17T10:01:00Z");
  const queuedMain = enqueueJob({ queue: [mainJob], running: null }, branchJob);
  assert.deepEqual(queuedMain.state.queue.map((queued) => queued.branch), ["feat/x"]);
  assert.deepEqual(queuedMain.dropped, [mainJob]);
  assert.equal(enqueueJob({ queue: [], running: mainJob }, branchJob).shouldCancelRunning, true);
  const behindBranch = enqueueJob({ queue: [branchJob], running: null }, mainJob);
  assert.deepEqual(behindBranch.state.queue, [branchJob]);
  assert.deepEqual(behindBranch.dropped, [mainJob]);
  assert.equal(behindBranch.shouldCancelRunning, false);
  const idle = enqueueJob({ queue: [], running: branchJob }, mainJob);
  assert.deepEqual(idle.state.queue, [mainJob], "main waits for the running branch when nothing else is queued");
  assert.equal(idle.shouldCancelRunning, false);
  const newerMain = enqueueJob({ queue: [mainJob], running: null }, job("main", SHA_B, "2026-12-17T10:05:00Z"));
  assert.deepEqual(newerMain.state.queue.map((queued) => queued.sha), [SHA_B]);
  assert.equal(enqueueJob({ queue: [], running: mainJob }, job("main", SHA_B, "2026-12-17T10:05:00Z")).shouldCancelRunning, true);
});

test("the first poll only records heads; later polls return moved and new branches", () => {
  const refs = parseLsRemote(`${SHA_A}\trefs/heads/main\n${SHA_B}\trefs/heads/feat/x\n${SHA_C}\trefs/tags/v1\n`);
  assert.deepEqual(refs, { main: SHA_A, "feat/x": SHA_B });
});

test("job ids sort by time and stay path-safe", () => {
  assert.equal(jobId("feat/a b", SHA_A, new Date("2026-12-17T10:00:00.123Z")), "20261217T100000Z-feat-a-b-aaaaaaaa");
});

test("the agents of a branch are those working in its worktrees; main maps to nobody", () => {
  const worktrees = parseWorktreeList("worktree /p/main\nHEAD 1\nbranch refs/heads/main\n\nworktree /w/x\nHEAD 2\nbranch refs/heads/feat/x\n\nworktree /w/detached\nHEAD 3\ndetached\n");
  assert.deepEqual(worktrees, [{ path: "/p/main", branch: "main" }, { path: "/w/x", branch: "feat/x" }]);
  const agents = [{ id: "a1", cwd: "/w/x" }, { id: "a2", cwd: "/w/x/apps" }, { id: "a3", cwd: "/w/xy" }, { id: "a4", cwd: "/p/main" }];
  assert.deepEqual(agentsForBranch("feat/x", { agents, worktrees }), ["a1", "a2"]);
  assert.deepEqual(agentsForBranch("main", { agents, worktrees }), []);
  assert.deepEqual(agentsForBranch("fix/none", { agents, worktrees }), []);
});

const PLAYWRIGHT_REPORT = {
  stats: { expected: 10, unexpected: 2, flaky: 1, skipped: 3 },
  suites: [{
    specs: [
      { file: "agent-toasts.spec.mjs", line: 88, title: "toasts stack", tests: [{ status: "unexpected" }] },
      { file: "agent-toasts.spec.mjs", line: 120, title: "toasts snooze", tests: [{ status: "expected" }] },
    ],
    suites: [{ specs: [
      { file: "site.spec.mjs", line: 40, title: "home renders", tests: [{ status: "unexpected" }] },
      { file: "plans.spec.mjs", line: 46, title: "live plan", tests: [{ status: "flaky" }] },
    ] }],
  }],
};

test("Playwright JSON reports give counts and failing tests by file and line", () => {
  const parsed = parsePlaywrightReport(PLAYWRIGHT_REPORT);
  assert.deepEqual(parsed.counts, { passed: 10, failed: 2, flaky: 1, skipped: 3 });
  assert.deepEqual(parsed.failures.map((failure) => failure.id), ["e2e/agent-toasts.spec.mjs:88", "e2e/site.spec.mjs:40"]);
  assert.deepEqual(parsed.flaky.map((failure) => failure.id), ["e2e/plans.spec.mjs:46"]);
});

test("a failure carries the start of its last error, without colours, on one line", () => {
  const failed = { file: "a.spec.mjs", line: 1, title: "t", tests: [{ status: "unexpected", results: [{ error: { message: "first try" } }, { error: { message: `\u001b[31mError:\u001b[39m expected\n\n  not "REFUSED" ${"x".repeat(400)}` } }] }] };
  const [failure] = parsePlaywrightReport({ suites: [{ specs: [failed] }] }).failures;
  assert.match(failure.error, /^Error: expected not "REFUSED" x+$/);
  assert.equal(failure.error.length, 300);

  const tap = ["not ok 1 - one", "  ---", "  error: 'boom'", "  ...", "not ok 2 - two", "  ---", "  failureType: 'testCodeFailure'", "  error: |-", "    Expected values", "    1 !== 2", "  ...", "not ok 3 - three", "ok 4 - four", "  ---", "  error: 'of another test'"].join("\n");
  assert.deepEqual(parseTap(tap).failures.map(({ title, error }) => [title, error]), [["one", "boom"], ["two", "Expected values 1 !== 2"], ["three", undefined]]);
});

test("tests written in a loop on one line are told apart, and a rerun selects the failed one alone", () => {
  const titles = ["own answers, youtube: allowed (once)", "own answers, instagram: allowed (once)", "own answers, tiktok: allowed (once)"];
  const failed = [0, 1].map((index) => ({ file: "own.spec.mjs", line: 46, title: titles[index], tests: [{ status: "unexpected" }] }));
  const { failures } = parsePlaywrightReport({ suites: [{ specs: failed }] });
  assert.deepEqual(failures.map(({ title }) => title), titles.slice(0, 2), "neither failure hides the other");

  const [file, option, pattern, ...rest] = onlyFailed(failures);
  assert.deepEqual([file, option, rest], ["e2e/own.spec.mjs:46", "--grep", []]);
  const selected = (title) => new RegExp(pattern, "gi").test(`main own.spec.mjs ${title}`);
  assert.deepEqual(titles.map(selected), [true, true, false]);
  assert.equal(selected(`${titles[0]} @slow`), true, "a tag follows the title");
  assert.equal(selected(`${titles[0]} twice`), false);
});

test("TAP output gives the innermost failing tests, not their failing parents", () => {
  const tap = [
    "# Subtest: suite one",
    "    not ok 1 - inner failure",
    "    ok 2 - inner pass",
    "not ok 1 - suite one",
    "not ok 2 - top-level failure",
    "not ok 3 - skipped one # SKIP",
    "# pass 40", "# fail 2", "# skipped 1",
  ].join("\n");
  const parsed = parseTap(tap);
  assert.deepEqual(parsed.failures.map((failure) => failure.id), ["inner failure", "top-level failure"]);
  assert.deepEqual(parsed.counts, { passed: 40, failed: 2, skipped: 1 });
});

test("quarantine entries match by file and line, by file, by title, and by browser", () => {
  const entries = loadQuarantine({ tests: [
    { id: "agent-toasts.spec:88", owner: "integrator", reason: "flaky under load" },
    { id: "e2e/site.spec.mjs", browser: "firefox" },
    { title: "live plan" },
    "",
  ] });
  assert.equal(entries.length, 3);
  const toasts = { id: "e2e/agent-toasts.spec.mjs:88", title: "toasts stack" };
  const otherToast = { id: "e2e/agent-toasts.spec.mjs:120", title: "toasts snooze" };
  const site = { id: "e2e/site.spec.mjs:40", title: "home renders" };
  assert.equal(isQuarantined(toasts, entries, "chromium"), true);
  assert.equal(isQuarantined(otherToast, entries, "chromium"), false);
  assert.equal(isQuarantined(site, entries, "firefox"), true);
  assert.equal(isQuarantined(site, entries, "webkit"), false);
  assert.equal(isQuarantined({ id: "e2e/plans.spec.mjs:46", title: "the live plan follows" }, entries, "webkit"), true);
  const split = splitQuarantined([toasts, otherToast], entries, "chromium");
  assert.deepEqual(split.blocking, [otherToast]);
  assert.deepEqual(split.quarantined, [toasts]);
  assert.deepEqual(loadQuarantine(["e2e/a.spec.mjs:1"]), [{ id: "e2e/a.spec.mjs:1" }]);
});

const RESULT = {
  id: "r1",
  branch: "feat/x",
  sha: SHA_A,
  startedAt: "2026-12-17T10:00:00Z",
  finishedAt: "2026-12-17T10:42:00Z",
  status: "fail",
  logDir: "/home/ci/noyau-suites/runs/r1",
  steps: [
    { name: "install", ok: true },
    { name: "checks", ok: false, log: "/runs/r1/checks.txt" },
    { name: "unit", ok: true, counts: { passed: 30, failed: 0, skipped: 0 }, failures: [], quarantined: [] },
    { name: "e2e chromium", ok: false, counts: { passed: 10, failed: 1, flaky: 1 }, failures: [{ id: "e2e/a.spec.mjs:1", title: "chromium break" }], quarantined: [{ id: "e2e/c.spec.mjs:3" }] },
    { name: "e2e webkit", ok: false, isGating: false, counts: { passed: 8, failed: 2 }, failures: [{ id: "e2e/d.spec.mjs:4", title: "new webkit break" }, { id: "e2e/b.spec.mjs:2", title: "old webkit break" }] },
    { name: "e2e firefox", ok: false, isGating: false, skipped: true },
  ],
};

test("the summary lists gating failures, WebKit and Firefox failures new compared with main, quarantine and logs", () => {
  const summary = formatSummary({ ...RESULT, mainSha: SHA_C }, { baselineKeys: ["e2e webkit e2e/b.spec.mjs:2"] });
  assert.match(summary, /\nTested merged with main @cccccccc\.\n/);
  assert.match(summary, /^Suites feat\/x @aaaaaaaa: FAIL in 42 min on ci-machine \(gate: build, checks, unit, Chromium e2e, site specs\)\./);
  assert.match(summary, /install ok · checks FAILED · unit 30 passed · e2e chromium 10 passed, 1 failed, 1 quarantined, 1 flaky · e2e webkit \(report only\) 8 passed, 2 failed · e2e firefox skipped/);
  assert.match(summary, /Failing \(1\):\n- \[e2e chromium\] e2e\/a\.spec\.mjs:1 chromium break\n- checks failed: see \/runs\/r1\/checks\.txt/);
  assert.match(summary, /failures new compared with main \(1\):\n- \[e2e webkit\] e2e\/d\.spec\.mjs:4 new webkit break\n/);
  assert.doesNotMatch(summary, /old webkit break/);
  assert.match(summary, /Also failing on main \(not caused by this branch\): 1 in e2e webkit\./);
  assert.match(summary, /Quarantined failures \(not blocking\): 1\./);
  assert.match(summary, /Logs: ci-machine:\/home\/ci\/noyau-suites\/runs\/r1$/);
  assert.deepEqual(failureKeys(RESULT), ["e2e webkit e2e/d.spec.mjs:4", "e2e webkit e2e/b.spec.mjs:2"]);
});

test("report-only steps never gate; without a main run they are counted, on main they form the baseline", () => {
  const webkitOnly = [{ name: "unit", ok: true }, { name: "e2e webkit", ok: false, isGating: false }];
  assert.equal(runStatus(webkitOnly), "pass");
  assert.equal(runStatus([{ ok: true }, { ok: false }]), "fail");
  const branchRun = { ...RESULT, status: "pass", steps: RESULT.steps.slice(4, 5) };
  assert.match(formatSummary(branchRun, { baselineKeys: null }), /^Suites feat\/x @aaaaaaaa: PASS/);
  assert.match(formatSummary(branchRun, { baselineKeys: null }), /Report only, WebKit\/Firefox e2e: 2 in e2e webkit; no main run yet to compare with\./);
  assert.match(formatSummary({ ...branchRun, branch: "main" }, { baselineKeys: [] }), /2 in e2e webkit \(the baseline for branches\)\./);
});

test("long failure lists are cut", () => {
  const failures = Array.from({ length: 20 }, (_, index) => ({ id: `e2e/f.spec.mjs:${index}`, title: "t" }));
  const summary = formatSummary({ ...RESULT, steps: [{ name: "e2e chromium", ok: false, counts: { passed: 1, failed: 20 }, failures }] });
  assert.match(summary, /… 5 more in the logs/);
});

test("the status line shows the running job, the queue and the last result", () => {
  const line = formatStatusLine({
    isServiceActive: true,
    running: { branch: "main", sha: SHA_A, step: "e2e webkit", startedAt: "2026-12-17T10:00:00Z" },
    queue: [{ branch: "feat/x", sha: SHA_B }],
    last: { branch: "fix/y", sha: SHA_C, status: "pass", finishedAt: "2026-12-17T09:58:00Z" },
  }, { now: Date.parse("2026-12-17T10:12:00Z") });
  assert.equal(line, "ci-machine: running main@aaaaaaaa (e2e webkit, 12 min) · queued 1: feat/x@bbbbbbbb · last fix/y@cccccccc PASS at 09:58Z");
  assert.equal(formatStatusLine({ isServiceActive: false, running: null, queue: [], last: null }), "ci-machine: service stopped · queue empty");
});

test("queued and running jobs of deleted or merged branches are stale; main never is", () => {
  const liveRefs = { main: SHA_C, heads: { main: SHA_C, "feat/x": SHA_A }, syncedAt: new Date().toISOString() };
  assert.equal(staleReason(job("fix/gone", SHA_B), { liveRefs }), "branch deleted");
  const oldRefs = { ...liveRefs, syncedAt: "2026-12-18T10:00:00Z" };
  assert.equal(staleReason(job("fix/gone", SHA_B), { liveRefs: oldRefs, now: Date.parse("2026-12-18T10:11:00Z") }), null, "an old branch list is not trusted");
  assert.equal(staleReason(job("fix/gone", SHA_B), { liveRefs: oldRefs, isMergedIntoMain: true, now: Date.parse("2026-12-18T10:11:00Z") }), "already in main");
  assert.equal(staleReason(job("feat/x", SHA_A), { liveRefs, isMergedIntoMain: true }), "already in main");
  assert.equal(staleReason(job("feat/x", SHA_A), { liveRefs }), null);
  assert.equal(staleReason(job("fix/gone", SHA_B), { liveRefs: null }), null);
  assert.equal(staleReason(job("main", SHA_C), { liveRefs: { main: SHA_C, heads: {} }, isMergedIntoMain: true }), null);
  const state = { queue: [job("feat/x", SHA_A, "1"), job("fix/gone", SHA_B, "2")], running: null };
  const outcome = dropStaleJobs(state, (queued) => staleReason(queued, { liveRefs }));
  assert.deepEqual(outcome.state.queue.map((queued) => queued.branch), ["feat/x"]);
  assert.deepEqual(outcome.dropped.map(({ job: dropped, reason }) => `${dropped.branch}: ${reason}`), ["fix/gone: branch deleted"]);
});

test("cancel drops a branch's jobs and stops it when running; all clears everything", () => {
  const state = { queue: [job("feat/x", SHA_A, "1"), job("fix/y", SHA_B, "2")], running: job("feat/x", SHA_C, "0") };
  const one = cancelJobs(state, "feat/x");
  assert.deepEqual(one.state.queue.map((queued) => queued.branch), ["fix/y"]);
  assert.equal(one.shouldCancelRunning, true);
  assert.equal(cancelJobs(state, "fix/y").shouldCancelRunning, false);
  const all = cancelJobs(state, "all");
  assert.deepEqual(all.state.queue, []);
  assert.equal(all.dropped.length, 2);
  assert.equal(all.shouldCancelRunning, true);
});

test("integrate/* jobs queued by hand run before branches", () => {
  const queue = [job("feat/x", SHA_A, "2026-12-17T10:01:00Z"), job("integrate/batch-1", SHA_B, "2026-12-17T10:05:00Z"), job("main", SHA_C, "2026-12-17T10:00:00Z")];
  assert.equal(nextJob(queue).branch, "integrate/batch-1");
});

test("a head already stacked in an integrate branch is skipped, unless queued by hand", () => {
  const heads = { main: SHA_C, "feat/x": SHA_A, "integrate/batch-1": SHA_B };
  const contains = (head, sha) => head === SHA_B && sha === SHA_A;
  assert.equal(findStackingBranch("feat/x", SHA_A, heads, contains), "integrate/batch-1");
  assert.equal(findStackingBranch("fix/y", SHA_C, heads, contains), null);
  assert.equal(findStackingBranch("integrate/batch-1", SHA_B, heads, () => true), null, "an integrate branch never stacks itself");
  assert.equal(findStackingBranch("main", SHA_C, heads, () => true), null);
  const liveRefs = { main: SHA_C, heads, syncedAt: "2026-12-17T10:00:00Z" };
  const now = Date.parse("2026-12-17T10:01:00Z");
  assert.equal(staleReason(job("feat/x", SHA_A), { liveRefs, stackedIn: "integrate/batch-1", now }), "already stacked in integrate/batch-1");
  assert.equal(staleReason({ ...job("feat/x", SHA_A), isManual: true }, { liveRefs, stackedIn: "integrate/batch-1", now }), null);
  assert.equal(staleReason(job("feat/x", SHA_A), { liveRefs, stackedIn: "integrate/batch-1", now: now + 60 * 60_000 }), null, "an old ref list is not trusted");
});

test("lock waiters are the arrow lines of /proc/locks on the lock's inode", () => {
  const procLocks = [
    "1: FLOCK  ADVISORY  WRITE 2603107 103:04:16186491 0 EOF",
    "1: -> FLOCK  ADVISORY  WRITE 2603126 103:04:16186491 0 EOF",
    "2: POSIX  ADVISORY  WRITE 100 103:04:999 0 EOF",
    "2: -> FLOCK  ADVISORY  WRITE 101 103:04:999 0 EOF",
  ].join("\n");
  assert.equal(countLockWaiters(procLocks, 16186491), 1);
  assert.equal(countLockWaiters(procLocks, 42), 0);
  assert.equal(countLockWaiters("", 16186491), 0);
});

test("pushed branches run their affected specs; main, nightly, integrate and manual jobs run the full suite", () => {
  assert.equal(isFullSuiteJob(job("feat/x", SHA_A)), false);
  for (const full of [job("main", SHA_A), { ...job("feat/x", SHA_A), isManual: true }, job("integrate/batch-1", SHA_A), { ...job("main", SHA_A), isNightly: true }]) assert.equal(isFullSuiteJob(full), true, full.branch);
  assert.deepEqual(parseAffectedSpecs("all\n"), { isFull: true, isChromiumOnly: true });
  assert.deepEqual(parseAffectedSpecs("e2e/a.spec.mjs\ne2e/site.spec.mjs\n\ne2e/b.spec.mjs\n"), { isFull: false, appSpecs: ["e2e/a.spec.mjs", "e2e/b.spec.mjs"], siteSpecs: ["e2e/site.spec.mjs"] });
  assert.deepEqual(parseAffectedSpecs(""), { isFull: false, appSpecs: [], siteSpecs: [] });
  const summary = (scope) => formatSummary({ ...RESULT, scope }, { baselineKeys: null });
  assert.match(summary(parseAffectedSpecs("all\n")), /Full suite, Chromium only/);
  assert.match(summary({ isFull: true }), /Full suite\.$/m);
  assert.match(summary(parseAffectedSpecs("e2e/a.spec.mjs\n")), /Affected specs only: 1 /);
});

test("the nightly run is due once a day, from 02:00 local time for a few hours", () => {
  const at = (hour) => new Date(2026, 11, 19, hour, 5).getTime();
  assert.equal(nightlyDue(at(1), null), null);
  assert.equal(nightlyDue(at(2), null), "2026-12-19");
  assert.equal(nightlyDue(at(2), "2026-12-19"), null);
  assert.equal(nightlyDue(at(5), "2026-12-18"), "2026-12-19");
  assert.equal(nightlyDue(at(14), "2026-12-18"), null, "not in the afternoon after the runner was down all night");
});

test("the nightly main run goes first and is neither dropped nor stopped by branch pushes", () => {
  const nightly = { ...job("main", SHA_C, "2026-12-17T02:00:00Z"), isNightly: true };
  const branchJob = job("feat/x", SHA_A, "2026-12-17T01:00:00Z");
  assert.equal(nextJob([branchJob, nightly]), nightly);
  const queued = enqueueJob({ queue: [nightly], running: null }, branchJob);
  assert.deepEqual(queued.state.queue, [nightly, branchJob]);
  assert.equal(enqueueJob({ queue: [], running: nightly }, branchJob).shouldCancelRunning, false);
  assert.deepEqual(enqueueJob({ queue: [branchJob], running: null }, nightly).state.queue, [branchJob, nightly], "queued behind a branch, it still runs");
});

test("a branch is stacked when every commit subject it adds is on the integrate branch, whatever its shas", () => {
  const integrate = ["fix(ui): a", "feat(x): b", "chore: renumber 0.317.12"];
  assert.equal(isStackedBySubjects(["feat(x): b", " fix(ui): a "], integrate), true);
  assert.equal(isStackedBySubjects(["feat(x): b", "fix(y): not taken"], integrate), false);
  assert.equal(isStackedBySubjects([], integrate), false, "a branch with no commit of its own is not stacked");
});

test("checks: every available check runs and reports, missing npm scripts are skipped", () => {
  const script = checksScript({ lint: "x", typecheck: "y" }, (file) => file === "scripts/i18n-check.mjs");
  assert.match(script, /npm run lint 2>&1 \|\| \{ echo "== lint FAILED"; status=1; \}/);
  assert.match(script, /node scripts\/i18n-check\.mjs 2>&1/);
  assert.match(script, /== lint:css: not in this tree, skipped/);
  assert.match(script, /== bundle budget: not in this tree, skipped/);
  assert.ok(script.endsWith("exit $status"));
});

test("every npm script and file the runner calls exists in this tree", () => {
  const root = path.join(import.meta.dirname, "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
  const runner = fs.readFileSync(path.join(import.meta.dirname, "suites-runner.mjs"), "utf8");
  const called = [...runner.matchAll(/"npm", "run", "([^"]+)"|npm run (?:-s )?([\w:-]+)/g)].map((match) => match[1] || match[2]);
  assert.ok(called.length >= 2, "the runner calls npm scripts");
  for (const name of [...called, ...CHECKS.filter((check) => check.npmScript).map((check) => check.npmScript)]) assert.ok(scripts[name], `npm script ${name} is missing from package.json`);
  assert.ok(runner.includes('"npm", "test"') && scripts.test, "npm test");
  for (const check of CHECKS.filter((check) => check.file)) assert.ok(fs.existsSync(path.join(root, check.file)), `${check.file} is missing`);
});

test("a job takes free ports in its range and blames the machine, not the branch, for a port in use", () => {
  const ss = [
    'LISTEN 0 511 127.0.0.1:4390 0.0.0.0:* users:(("node",pid=41,fd=20))',
    'LISTEN 0 511 [::1]:4392 [::]:* users:(("vite",pid=42,fd=21))',
    "LISTEN 0 128 0.0.0.0:22 0.0.0.0:*",
    "",
  ].join("\n");
  const listeners = parseListeners(ss);
  assert.deepEqual(listeners.get(4390), { pid: 41, name: "node" });
  assert.deepEqual(listeners.get(22), { pid: null, name: null });
  assert.deepEqual(pickPorts(listeners), { app: 4391, site: 4393, demo: 4394 });
  assert.equal(pickPorts(listeners, [4390, 4393]), null);
  assert.ok(RUNNER_PORT_RANGE[1] < AGENT_PORT_RANGE[0], "agents' servers stay out of the runner's range");
  assert.equal(takenPortsMessage([4391, 4393], listeners), null);
  assert.equal(takenPortsMessage([4390, 4392], listeners, (pid) => (pid === 42 ? "vite --port 4392 in /home/ci/other" : null)),
    "port 4390 taken by pid 41 (node); port 4392 taken by pid 42 (vite --port 4392 in /home/ci/other)");
  assert.match("Error: http://127.0.0.1:4391/e2e/admin-center.html is already used, make sure that nothing is running on the port/url or set reuseExistingServer:true in config.webServer.", PORT_IN_USE);

  const portError = { name: "e2e chromium", ok: false, isEnvironmentError: true, error: "port 4391 taken by pid 42 (vite)" };
  assert.equal(runStatus([{ name: "unit", ok: true }, portError]), "error");
  assert.equal(runStatus([{ name: "unit", ok: false }, portError]), "fail", "a real failure still blames the branch");
  assert.equal(runStatus([{ name: "ports", ok: false, isEnvironmentError: true }, { name: "unit", ok: false, skipped: true }]), "error");
  const summary = formatSummary({ ...RESULT, status: "error", steps: [{ name: "unit", ok: true }, portError] });
  assert.match(summary, /: ERROR in /);
  assert.match(summary, /- e2e chromium: CI machine error, not the branch: port 4391 taken by pid 42 \(vite\)/);
  assert.match(summary, /node scripts\/suites\.mjs enqueue feat\/x/);
});

test("the nightly runs once a day: its day survives the state file and every change of the queue", () => {
  const night = new Date(2026, 11, 22, 3, 0).getTime();
  const day = nightlyDue(night, undefined);
  assert.equal(day, "2026-12-22");
  const nightly = { ...job("main", SHA_A, "2026-12-22T02:00:00Z"), isNightly: true };
  const reload = (state) => restoreState(JSON.parse(JSON.stringify(state)));
  let state = reload({ queue: [], running: null, lastNightlyDay: day });
  state = reload(enqueueJob(state, nightly).state);
  state = reload(takeNextJob(state).state);
  state = reload({ ...state, queue: [nightly], running: null }); // yielded
  state = reload(cancelJobs(dropStaleJobs(state, () => null).state, "feat/x").state);
  assert.equal(nightlyDue(night + 60 * 60_000, state.lastNightlyDay), null, "not queued again the same night");
  assert.equal(nightlyDue(night + 24 * 60 * 60_000, state.lastNightlyDay), "2026-12-23");
  assert.deepEqual(restoreState(null), { queue: [], running: null });
});

// What Playwright gives its reporters, in small: files hold tests, tests know their outcome.
function fakePlaywright(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nyrep-"));
  const output = path.join(dir, "finished.jsonl");
  const previous = process.env.NOYAU_SUITES_FINISHED;
  process.env.NOYAU_SUITES_FINISHED = output;
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.NOYAU_SUITES_FINISHED;
    else process.env.NOYAU_SUITES_FINISHED = previous;
  });
  const makeTest = (file, line, { retries = 0, from = file } = {}) => ({
    id: `${file}:${line}`, title: `t${line}`, retries, expectedStatus: "passed", location: { file: `/w/e2e/${from}`, line },
    parent: { type: "describe", parent: { type: "file", location: { file: `/w/e2e/${file}` } } }, state: "skipped", outcome() { return this.state; },
  });
  const start = (tests) => {
    const reporter = new FinishedSpecsReporter();
    reporter.onBegin({ rootDir: "/w/e2e" }, { allTests: () => tests });
    return (each, status, retry = 0, outcome = status === "passed" ? "expected" : status === "skipped" ? "skipped" : "unexpected") => { each.state = outcome; reporter.onTestEnd(each, { status, retry }); };
  };
  return { makeTest, start, read: () => parseFinishedSpecs(fs.readFileSync(output, "utf8")), append: (text) => fs.appendFileSync(output, text) };
}

test("a Playwright step stopped halfway keeps its finished spec files and runs only the others", (t) => {
  const { makeTest, start, read, append } = fakePlaywright(t);
  const [a1, a2, b1, c1] = [makeTest("a.spec.mjs", 1), makeTest("a.spec.mjs", 2, { from: "helpers/shared.mjs" }), makeTest("b.spec.mjs", 1), makeTest("c.spec.mjs", 1)];
  let end = start([a1, a2, b1, c1]);
  assert.equal(read().remaining, null, "nothing finished yet: the step runs whole");
  end(a1, "passed");
  assert.equal(read().remaining, null, "half a file is not finished");
  end(a2, "failed");
  end(b1, "interrupted");
  append('{"file":"c.spec.m'); // cut short by the kill
  append('\n{"elapsedMs":1000}\n');
  assert.deepEqual([read().remaining, read().finishedCount, read().elapsedMs], [["b.spec.mjs", "c.spec.mjs"], 1, 1000]);
  end = start([b1, c1]);
  end(b1, "passed");
  assert.deepEqual(read().remaining, ["c.spec.mjs"], "a second stop keeps both parts");
  const { parsed } = read();
  assert.deepEqual(parsed.counts, { passed: 2, failed: 1, flaky: 0, skipped: 0 });
  assert.deepEqual(parsed.failures, [{ id: "e2e/helpers/shared.mjs:2", title: "t2" }]);
  const rest = { counts: { passed: 1, failed: 1, flaky: 0, skipped: 2 }, failures: [{ id: "e2e/c.spec.mjs:1", title: "t1" }], flaky: [], errors: [] };
  const merged = mergeParsedReports(parsed, rest);
  assert.deepEqual([merged.counts, merged.failures.length], [{ passed: 3, failed: 2, flaky: 0, skipped: 2 }, 2]);
});

test("a spec file waits for the retries of its tests, and of those skipped after a failure", (t) => {
  const { makeTest, start, read } = fakePlaywright(t);
  const [first, second] = [makeTest("a.spec.mjs", 1, { retries: 1 }), makeTest("a.spec.mjs", 2, { retries: 1 })];
  const end = start([first, second]);
  end(first, "failed", 0);
  end(second, "skipped", 0);
  assert.equal(read().finishedCount, 0);
  end(first, "passed", 1, "flaky");
  assert.equal(read().finishedCount, 0);
  end(second, "passed", 1);
  assert.deepEqual([read().finishedCount, read().parsed.counts], [1, { passed: 1, failed: 0, flaky: 1, skipped: 0 }]);
});

test("a spec file's pattern matches that file only", () => {
  const pattern = new RegExp(specPattern("home.spec.mjs"), "gi");
  assert.deepEqual(["/w/e2e/home.spec.mjs", "/w/e2e/my-home.spec.mjs", "/w/e2e/home.spec.mjs.bak", "/w/e2e/homeXspec.mjs"].map((file) => file.search(pattern) >= 0), [true, false, false, false]);
});

test("a Playwright step without a readable report is red whatever its exit code, and keeps earlier failures", () => {
  const spec = (file, status) => ({ title: "t", file, line: 1, tests: [{ status }] });
  const report = (...specs) => ({ suites: [{ specs }], stats: { expected: specs.length } });
  const none = parseFinishedSpecs("").parsed;
  const failedBefore = parseFinishedSpecs(JSON.stringify({ file: "a.spec.mjs", specs: [spec("a.spec.mjs", "unexpected")] })).parsed;
  const quarantine = [{ id: "e2e/a.spec.mjs:1" }];
  const judge = (exitCode, before, last, entries = []) => {
    const { ok, parsed } = judgePlaywrightStep({ exitCode, before, report: last });
    return withFailures({ ok }, parsed, entries, "firefox");
  };
  for (const exitCode of [0, 1]) {
    assert.equal(judge(exitCode, none, null).ok, false, `not resumed, exit ${exitCode}`);
    const resumed = judge(exitCode, failedBefore, null);
    assert.deepEqual([resumed.ok, resumed.failures.map((failure) => failure.id)], [false, ["e2e/a.spec.mjs:1"]]);
    const excused = judge(exitCode, failedBefore, null, quarantine);
    assert.deepEqual([excused.ok, excused.quarantined.length], [false, 1], "a quarantined failure does not excuse the crash");
  }
  const green = report(spec("b.spec.mjs", "expected"));
  assert.equal(judge(0, none, green).ok, true);
  assert.equal(judge(0, failedBefore, green).ok, false);
  assert.equal(judge(0, failedBefore, green, quarantine).ok, true);
  assert.equal(judge(1, failedBefore, green, quarantine).ok, false, "red without a failure of its own");
  assert.equal(judge(1, none, report(spec("a.spec.mjs", "unexpected")), quarantine).ok, true);
});

test("results by spec: nested suites and projects add up, a pass on a retry is not a clean pass", () => {
  const spec = (file, ...statuses) => ({ file, line: 1, title: file, tests: statuses.map((status) => ({ status })) });
  const report = { suites: [{ specs: [spec("a.spec.mjs", "expected", "skipped")], suites: [{ specs: [spec("a.spec.mjs", "expected"), spec("b.spec.mjs", "flaky")] }] }, { specs: [spec("c.spec.mjs", "unexpected")] }] };
  assert.deepEqual(resultsBySpec(report), {
    "e2e/a.spec.mjs": { passed: 2, skipped: 1, failed: 0 },
    "e2e/b.spec.mjs": { passed: 0, skipped: 0, failed: 1 },
    "e2e/c.spec.mjs": { passed: 0, skipped: 0, failed: 1 },
  });
  assert.deepEqual(resultsBySpec(null), {});
});
