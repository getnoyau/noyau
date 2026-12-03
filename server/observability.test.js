// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BackgroundTasks, ClientErrorLog, HealthMonitor, lastCrash, recordCrash, requestIdMiddleware } from "./observability.js";

test("request ids: a well-formed incoming id is kept, anything else is replaced", () => {
  const headers = {};
  const response = { setHeader: (name, value) => { headers[name] = value; } };
  const kept = { headers: { "x-request-id": "abc-123_def" } };
  requestIdMiddleware(kept, response, () => {});
  assert.equal(kept.id, "abc-123_def");
  assert.equal(headers["X-Request-Id"], "abc-123_def");
  const replaced = { headers: { "x-request-id": "bad id\nwith newline" } };
  requestIdMiddleware(replaced, response, () => {});
  assert.match(replaced.id, /^[a-f0-9]{12}$/);
});

test("background tasks back off exponentially and log only at powers of two", async () => {
  let now = 0;
  const lines = [];
  const tasks = new BackgroundTasks({ now: () => now, log: { warn: (line) => lines.push(line) }, baseMs: 1000, maxMs: 8000 });
  tasks.define("triage", { label: "Tri" });
  const failing = async () => { throw new Error("timeout"); };
  const delays = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await tasks.run("triage", failing);
    const [state] = tasks.list();
    delays.push(Date.parse(state.nextAttemptAt) - now);
    assert.equal(await tasks.run("triage", failing), undefined);
    now = Date.parse(state.nextAttemptAt);
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 8000, 8000]);
  assert.equal(tasks.list()[0].failures, 6);
  assert.equal(tasks.list()[0].skipped, 6);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^\[Tri\] timeout : nouvel essai dans 1 s\.$/);
  assert.match(lines[2], /4 échecs de suite/);
  assert.equal(await tasks.run("triage", async () => "ok"), "ok");
  assert.match(lines.at(-1), /reprise après 6 échec/);
  assert.deepEqual({ failures: tasks.list()[0].failures, next: tasks.list()[0].nextAttemptAt, error: tasks.list()[0].lastError }, { failures: 0, next: null, error: null });
});

test("client errors are clipped, kept in a short ring and rate limited per account", () => {
  const lines = [];
  const log = new ClientErrorLog({ log: { error: (line) => lines.push(line) }, perWindow: 2, keep: 3 });
  assert.equal(log.record("p1", { boundary: "view", message: "x is undefined\u0007", stack: "TypeError: x\n    at View (app.js:1:2)", view: "todos", version: "0.287.0" }), true);
  assert.equal(log.record("p1", { message: "m".repeat(900) }), true);
  assert.equal(log.record("p1", { message: "third" }), false);
  assert.equal(log.record("p2", { message: "other" }), true);
  const { total, recent } = log.recent();
  assert.equal(total, 3);
  assert.equal(recent[0].message, "other");
  assert.equal(recent[1].message.length, 500);
  assert.equal(recent[2].message, "x is undefined");
  assert.match(lines[0], /^\[client\] view \(todos\) x is undefined — at View \(app\.js:1:2\) \[0\.287\.0\]$/);
});

test("a crash marker survives the restart and reads back", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-crash-"));
  try {
    const file = path.join(dir, "last-crash.json");
    assert.equal(await lastCrash(file), null);
    recordCrash(file, new Error("boom"), new Date("2026-12-03T10:00:00Z"));
    assert.deepEqual(await lastCrash(file), { at: "2026-12-03T10:00:00.000Z", message: "boom" });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("health snapshot reports uptime, memory and loop delay", async () => {
  const monitor = new HealthMonitor({ startedAt: Date.now() - 1000 });
  await new Promise((resolve) => setTimeout(resolve, 120));
  const snapshot = monitor.snapshot();
  monitor.stop();
  assert.ok(snapshot.memory.rss > 0);
  assert.ok(snapshot.uptimeSeconds >= 0);
  assert.ok(snapshot.eventLoopDelayMs === null || snapshot.eventLoopDelayMs.p99 >= 0);
});
