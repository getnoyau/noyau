// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SCENARIOS, lineOf, runScenario, summarize, tableOf } from "./report.mjs";
import { runAll } from "./run-chunks.mjs";

const NAME = "layout shift under the target";
const site = (...events) => async () => ({ values: Object.fromEntries(events), events });
const once = (over) => runScenario({ name: NAME, run: async ({ step }) => { await step("open", async () => {}); await step("click", async () => {}); return { follow: "Noyau", stranger: undefined }; }, context: { counts: { asks: 0 } }, recorded: site(["follow", "Noyau"]), ...over });

test("a run passes only when the site received everything, once, without a needless ask", async () => {
  const passed = await once();
  assert.equal(passed.ok, true);
  assert.deepEqual(passed.steps.map(([label]) => label), ["open", "click", "final check"]);
  const failures = [
    [{ recorded: site() }, /follow is undefined, expected "Noyau"/],
    [{ recorded: site(["follow", "Noyau"], ["stranger", "yes"]) }, /stranger is "yes"/],
    [{ recorded: site(["follow", "Noyau"], ["follow", "Noyau"]) }, /follow was done 2 times/],
    [{ context: { counts: { asks: 1 } } }, /asked a person 1 time\(s\), expected 0/],
    [{ name: "captcha hand-off" }, /asked a person 0 time\(s\), expected 1/],
  ];
  for (const [over, cause] of failures) {
    const failed = await once(over);
    assert.deepEqual([failed.ok, failed.failedStep], [false, "final check"]);
    assert.match(failed.cause, cause);
  }
});

test("a failure names its step, its cause and the page shown; a step that never ends too", async () => {
  const shows = async () => ["Who to follow"];
  const thrown = await once({ shows, run: async ({ step }) => { await step("open", async () => {}); await step("click", async () => { throw new Error("no button"); }); } });
  assert.match(lineOf(NAME, 2, thrown), /^FAIL layout shift under the target #2 .*at "click": no button \(the browser shows: Who to follow\)$/);
  const stuck = await once({ timeoutMs: 50, shows: async () => { throw new Error("no window"); }, run: ({ step }) => step("wait for the page", () => new Promise(() => {})) });
  assert.deepEqual([stuck.failedStep, stuck.shows], ["wait for the page", []]);
  assert.match(stuck.cause, /not over after/);
});

test("the report counts on the runs that were wanted and groups the causes", () => {
  const run = (scenario, failure) => ({ scenario, ok: !failure, ms: 1000, ...(failure ? { failedStep: "click", cause: failure } : {}) });
  const outcomes = [...Array.from({ length: 9 }, () => run("a")), run("a", "late"), ...Array.from({ length: 7 }, () => run("b")), run("b", "late"), run("b", "late")];
  const summary = summarize(outcomes, { runs: 10, scenarios: ["a", "b", "c"] });
  assert.deepEqual(summary.rows.map(({ passed, total, isGood }) => [passed, total, isGood]), [[9, 10, true], [7, 10, false], [0, 10, false]]);
  assert.deepEqual([summary.passed, summary.total, summary.isGood], [16, 30, false]);
  assert.match(tableOf(summary), /b \| 7\/10 BELOW TARGET \| 1s \| 2x at "click": late ; 1x no result: not run/);
});

// Stands for run-bench.sh: does the runs asked, or dies like the desktop it needs.
const RUNNER = `#!/usr/bin/env node
const fs = require("node:fs");
const [, runs, , scenario] = process.argv.slice(2);
fs.appendFileSync(process.env.BENCH_RUNS_FILE + ".calls", runs + "\\n");
const write = () => fs.appendFileSync(process.env.BENCH_RUNS_FILE, JSON.stringify({ scenario, version: process.env.BENCH_VERSION, ok: true, ms: 1, steps: [] }) + "\\n");
if (scenario === "dies") { write(); console.error("Chrome did not show 2 window(s)"); process.exit(1); }
if (scenario === "hangs") setInterval(() => {}, 1000);
else for (let index = 0; index < Number(runs); index += 1) write();
`;
async function bench(t) {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "bench-report-"));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  const runner = path.join(out, "runner.cjs");
  await fs.writeFile(runner, RUNNER, { mode: 0o755 });
  const printed = [];
  return { out, printed, calls: async () => (await fs.readFile(path.join(out, "runs.jsonl.calls"), "utf8")).trim().split("\n"), all: (over) => runAll({ runner, out, version: "one", print: (line) => printed.push(line), ...over }) };
}

test("a desktop that dies or hangs leaves failures with their cause, never a smaller total", { skip: process.platform === "win32" }, async (t) => {
  const { out, all } = await bench(t);
  const { rows } = await all({ runs: 3, scenarios: ["dies", "fine", "hangs"], chunkTimeoutMs: 1000 });
  assert.deepEqual(rows.map(({ passed, total }) => [passed, total]), [[1, 3], [3, 3], [0, 3]]);
  assert.match(rows[0].failures[0].cause, /left no result: ended with code 1: Chrome did not show 2 window/);
  assert.match(rows[2].failures[0].cause, /left no result: stopped after 1 s/);
  assert.equal(JSON.parse(await fs.readFile(path.join(out, "report.json"), "utf8")).total, 9);
});

// A killed process stays visible until its parent has collected it.
async function isGone(pid, timeoutMs = 2000) {
  for (const endsAt = Date.now() + timeoutMs; ; await new Promise((resolve) => setTimeout(resolve, 20))) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") return true; throw error; }
    if (Date.now() >= endsAt) return false;
  }
}

// Like run-bench.sh: a command in front, a desktop in a session of its own, and a cleanup that takes time and writes.
const SLOW_CLEANUP = `#!/bin/bash
log="$BENCH_RUNS_FILE.log"
setsid sleep 60 >/dev/null 2>&1 & desktop=$!
cleanup() { echo "cleanup $desktop" >> "$log"; echo "stopping"; sleep 1; echo "still stopping" >&2; kill $desktop; echo "end" >> "$log"; }
trap cleanup EXIT
echo "start" >> "$log"
sleep 60
`;
for (const isLocked of [false, true]) {
  test(`out of time ${isLocked ? "with" : "without"} a lock: the next desktop waits for the cleanup of the one before`, { skip: process.platform !== "linux" }, async (t) => {
    const { out, all } = await bench(t);
    const slow = path.join(out, "slow.sh");
    await fs.writeFile(slow, SLOW_CLEANUP, { mode: 0o755 });
    const { rows } = await all({ runner: slow, runs: 6, scenarios: ["slow"], chunkTimeoutMs: 700, lock: isLocked ? path.join(out, "lock") : "" });
    assert.match(rows[0].failures[0].cause, /stopped after/);
    const log = (await fs.readFile(path.join(out, "runs.jsonl.log"), "utf8")).trim().split("\n");
    assert.deepEqual(log.map((line) => line.split(" ")[0]), ["start", "cleanup", "end", "start", "cleanup", "end"]);
    for (const line of log.filter((item) => item.startsWith("cleanup"))) assert.equal(await isGone(Number(line.split(" ")[1])), true, "its desktop is gone");
  });
}

test("started again, only the missing runs are done; another version is refused", { skip: process.platform === "win32" }, async (t) => {
  const { out, all, calls } = await bench(t);
  const before = { scenario: "fine", version: "one", ok: false, ms: 1, failedStep: "click", cause: "late", steps: [] };
  await fs.writeFile(path.join(out, "runs.jsonl"), `${`${JSON.stringify(before)}\n`.repeat(4)}{"scenario":"fi`);
  await fs.appendFile(path.join(out, "runs.jsonl"), "\n");
  const { rows } = await all({ runs: 10, scenarios: ["fine"] });
  assert.deepEqual([rows[0].passed, rows[0].total, await calls()], [6, 10, ["3", "3"]], "the four failures stay counted");
  await assert.rejects(all({ runs: 10, scenarios: ["fine"], version: "two" }), /results of another version \(one, now two\)/);
});

test("a stop file ends it between two desktops, and what was not run is said", { skip: process.platform === "win32" }, async (t) => {
  const { out, all, printed } = await bench(t);
  const stopFile = path.join(out, "stop");
  await fs.writeFile(stopFile, "");
  assert.equal((await all({ runs: 3, scenarios: ["fine"], stopFile })).isGood, false);
  assert.match(printed.join("\n"), /Stopped on request[^]*fine \| 0\/3 BELOW TARGET \| - \| 3x no result: not run/);
});

test("the list of scenarios is the one the bench runs", async () => {
  const source = await fs.readFile(new URL("./bench.mjs", import.meta.url), "utf8");
  // The desktop application is a GTK one: that scenario is only listed on Linux.
  const written = [...source.matchAll(/^ {2}async "([^"]+)"\(/gm)].map(([, name]) => name).filter((name) => process.platform === "linux" || !name.startsWith("a native desktop app"));
  assert.deepEqual(written.sort(), [...SCENARIOS].sort());
});
