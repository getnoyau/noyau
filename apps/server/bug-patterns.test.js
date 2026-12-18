// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AutomationService, automationSecretKey } from "./automations.js";
import { BUG_PATTERN_EVERY_MINUTES, BUG_PATTERN_MARKER, bugPatternPrompt, bugPatternRoutes } from "./bug-patterns.js";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

test("prompt: last 50 merged PRs, problems seen twice, one proposal each, a report only", () => {
  const prompt = bugPatternPrompt();
  assert.ok(prompt.startsWith(BUG_PATTERN_MARKER));
  assert.match(prompt, /last 50 merged pull requests/);
  assert.match(prompt, /at least two/);
  assert.match(prompt, /a test, a lint rule, or one line for REVIEW\.md/);
  assert.match(prompt, /do not edit, create or delete files, do not commit, push/);
});

async function serve(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bug-patterns-"));
  onTeardown(t, () => removeTempDir(dir));
  const started = [];
  const threads = { start: async (profileId, input) => { started.push({ profileId, ...input }); return { thread: { id: `t${started.length}`, name: input.name } }; } };
  let clock = Date.parse("2026-12-18T10:00:00Z");
  const automations = new AutomationService({ file: path.join(dir, "automations.json"), threads, secretKey: automationSecretKey("master"), now: () => clock, log: { warn() {} } });
  await automations.load();
  const owners = { p1: "owner" };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; if (request.get("x-agent")) request.agentSessionId = "s1"; next(); });
  app.use(bugPatternRoutes({
    automations,
    assertProjectOwned: (profileId, id) => { if (owners[id] !== profileId) throw Object.assign(new Error("Project not found."), { statusCode: 404 }); },
    forbidden: (message) => Object.assign(new Error(message), { statusCode: 403 }),
    projectName: (id) => (id === "p1" ? "Shop" : null),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  onTeardown(t, () => closeServer(server));
  const call = async (method, url, { body, profile = "owner", agent = false } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json", "x-profile": profile, ...(agent ? { "x-agent": "1" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, automations, started, tick: async (ms) => { clock += ms; await automations.tick(); } };
}

test("routes: run now starts one Claude agent in the project, the schedule runs it every two weeks", async (t) => {
  const { call, automations, started, tick } = await serve(t);
  assert.equal((await call("GET", "/api/projects/p1/bug-patterns", { profile: "bob" })).status, 404);
  assert.equal((await call("POST", "/api/projects/p1/bug-patterns/run", { agent: true })).status, 403);
  assert.deepEqual((await call("GET", "/api/projects/p1/bug-patterns")).body, { pass: null, everyDays: 14 });

  const ran = await call("POST", "/api/projects/p1/bug-patterns/run");
  assert.equal(ran.body.run.status, "ok");
  assert.equal(started.length, 1);
  assert.deepEqual({ project: started[0].project, assistant: started[0].assistant, yolo: started[0].yolo, name: started[0].name }, { project: "p1", assistant: "claude", yolo: true, name: "Bug patterns · Shop" }, "full access under the project preset (auto mode and its deny rules)");
  assert.ok(started[0].prompt.startsWith(BUG_PATTERN_MARKER));
  assert.equal(ran.body.pass.scheduled, false, "running it once does not schedule it");

  // Not scheduled: two weeks pass, nothing starts.
  await tick(BUG_PATTERN_EVERY_MINUTES * 60_000);
  assert.equal(started.length, 1);

  const on = await call("PUT", "/api/projects/p1/bug-patterns/schedule", { body: { on: true } });
  assert.equal(on.body.pass.scheduled, true);
  assert.equal(automations.list("owner").length, 1, "one automation per project");
  // The last pass is two weeks old: the next one is due at once, then every two weeks.
  assert.equal(on.body.pass.nextRunAt, Date.parse("2026-12-18T10:00:00Z") + BUG_PATTERN_EVERY_MINUTES * 60_000);
  await tick(0);
  assert.equal(started.length, 2);
  await tick(BUG_PATTERN_EVERY_MINUTES * 60_000 - 60_000);
  assert.equal(started.length, 2);
  await tick(60_000);
  assert.equal(started.length, 3);

  assert.equal((await call("PUT", "/api/projects/p1/bug-patterns/schedule", { body: { on: false } })).body.pass.scheduled, false);
  assert.equal((await call("GET", "/api/projects/p1/bug-patterns")).body.pass.lastRun.status, "ok");
});
