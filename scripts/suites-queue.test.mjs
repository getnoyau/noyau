// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { judgePlaywrightStep, parseFinishedSpecs, parsePlaywrightReport, resultsBySpec, withFailures } from "./suites-queue.mjs";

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
