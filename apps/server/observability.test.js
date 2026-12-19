// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BackgroundTasks, ClientErrorLog, HealthMonitor, TASK_PAUSED, TMUX_GONE, lastCrash, logEvent, logSwallowed, recordCrash, requestIdMiddleware, scrubPrivate, swallow } from "./observability.js";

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
  assert.deepEqual(JSON.parse(lines[0]), { level: "warn", event: "background_task_failed", at: "1970-01-01T00:00:00.000Z", task: "triage", failures: 1, retryMs: 1000, message: "timeout" });
  assert.equal(JSON.parse(lines[2]).failures, 4);
  assert.equal(await tasks.run("triage", async () => "ok"), "ok");
  assert.equal(JSON.parse(lines.at(-1)).event, "background_task_recovered");
  assert.equal(JSON.parse(lines.at(-1)).failures, 6);
  tasks.fail("private", new Error("token=supersecret /home/alice/private"));
  assert.equal(JSON.parse(lines.at(-1)).message, "token=*** ~/private");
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
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.event, "client_error");
  assert.equal(entry.boundary, "view");
  assert.equal(entry.view, "todos");
  assert.equal(entry.message, "x is undefined");
  assert.equal(entry.frame, "at View (app.js:1:2)");
  assert.equal(entry.version, "0.287.0");
});

test("client error logs are correlated and scrub sensitive values", async () => {
  const lines = [];
  const errors = new ClientErrorLog({ log: { error: (line) => lines.push(line) } });
  const request = { headers: { "x-request-id": "client-123" }, method: "POST", url: "/api/client-log" };
  await new Promise((resolve) => requestIdMiddleware(request, { setHeader() {} }, () => {
    errors.record("p1", { message: "Bearer abcdefghijklmnopqrstuvwxyz at /home/alice/private" });
    resolve();
  }));
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.requestId, "client-123");
  assert.ok(!lines[0].includes("abcdefghijklmnopqrstuvwxyz"));
  assert.ok(!lines[0].includes("/home/alice"));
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
  assert.ok(snapshot.eventLoopUtilization === null || (snapshot.eventLoopUtilization >= 0 && snapshot.eventLoopUtilization <= 1));
});

test("health: a busy main thread shows in the loop utilization", async () => {
  const monitor = new HealthMonitor();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const end = Date.now() + 400; // long enough that late timers on a loaded runner (idle time) cannot outweigh it
  while (Date.now() < end) { /* busy */ }
  await new Promise((resolve) => setTimeout(resolve, 30));
  const { eventLoopUtilization } = monitor.snapshot();
  monitor.stop();
  assert.ok(eventLoopUtilization > 0.5, `utilization ${eventLoopUtilization}`);
});

test("health scrub: personal paths and credential-looking values never leave the server", () => {
  const report = scrubPrivate({
    lastCrash: { message: "ENOENT: open '/srv/noyau-data/profiles.json'", stack: "at /home/someone/noyau/server/index.js:12" },
    background: [{ lastError: "fetch https://api.test/x?token=abc123secret&page=2 failed" }, { lastError: "C:\\Users\\someone\\noyau\\x.json" }],
    header: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
    count: 3,
    ok: true,
  }, { paths: ["/srv/noyau-data"] });
  const text = JSON.stringify(report);
  for (const leak of ["/srv/noyau-data", "someone", "abc123secret", "abcdefghijklmnop"]) assert.ok(!text.includes(leak), leak);
  assert.equal(report.count, 3);
  assert.equal(report.ok, true);
  assert.match(report.background[0].lastError, /token=\*\*\*&page=2/);
});

test("swallowed errors: one JSON line with the request id, credentials masked, expected codes skipped", async () => {
  const lines = [];
  const log = { warn: (line) => lines.push(line) };
  const request = { headers: { "x-request-id": "req-swallow-1" }, method: "POST", originalUrl: "/api/sessions/a/fresh?x=secret" };
  await new Promise((resolve) => {
    requestIdMiddleware(request, { setHeader() {} }, async () => {
      await Promise.resolve();
      logSwallowed("git.remove", new Error("fatal: https://user:hunter2@example.com/r.git token=abc123 failed"), { log });
      swallow("fs.truncate", { ignore: ["ENOENT"], log })(Object.assign(new Error("gone"), { code: "ENOENT" }));
      resolve();
    });
  });
  logSwallowed("outside", "plain", { log });
  assert.equal(lines.length, 2);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.requestId, "req-swallow-1");
  assert.equal(entry.method, "POST");
  assert.equal(entry.path, "/api/sessions/a/fresh");
  assert.equal(entry.where, "git.remove");
  assert.doesNotMatch(entry.message, /hunter2|abc123/);
  const outside = JSON.parse(lines[1]);
  assert.equal(outside.requestId, undefined);
  assert.equal(outside.message, "plain");
});

test("swallowed errors: a vanished tmux session is skipped, a repeating background failure logs once per period", () => {
  const lines = [];
  const log = { warn: (line) => lines.push(line) };
  swallow("tmux.restart", { ignoreMatch: TMUX_GONE, log })(Object.assign(new Error("tmux respawn-pane a échoué : can't find session: =noyau-x"), { code: 1 }));
  assert.equal(lines.length, 0);
  swallow("tmux.restart", { ignoreMatch: TMUX_GONE, log })(new Error("tmux respawn-pane a échoué : server exited unexpectedly"));
  assert.equal(lines.length, 1);
  const tick = (now, message = "disk full") => logSwallowed("memory-guard.tick", Object.assign(new Error(message), { code: "ENOSPC" }), { repeatMs: 60_000, log, now });
  tick(1_000); tick(20_000); tick(59_000);
  assert.equal(lines.length, 2, "same failure again within the period: silent");
  tick(30_000, "another failure");
  tick(61_001);
  assert.equal(lines.length, 4, "a new message, or the same one after the period, is logged");
});

test("structured events retain request correlation and redact nested private values", async () => {
  const lines = [];
  const request = { headers: { "x-request-id": "event-123" }, method: "GET", url: "/test" };
  await new Promise((resolve) => requestIdMiddleware(request, { setHeader() {} }, () => {
    logEvent("warn", "host_rejected", { host: "example.test", nested: ["token=supersecret /home/alice/private"], event: "spoof" }, { log: { warn: (line) => lines.push(line) }, now: () => new Date(0) });
    resolve();
  }));
  assert.deepEqual(JSON.parse(lines[0]), { host: "example.test", nested: ["token=*** ~/private"], event: "host_rejected", level: "warn", at: "1970-01-01T00:00:00.000Z", requestId: "event-123" });
});

test("work put off on purpose counts as skipped, not as a failure", async () => {
  const tasks = new BackgroundTasks({ log: {} });
  await tasks.run("sorting", async () => { throw Object.assign(new Error("low on memory"), { code: TASK_PAUSED }); });
  const [task] = tasks.list();
  assert.deepEqual([task.failures, task.skipped, task.nextAttemptAt], [0, 1, null]);
});
