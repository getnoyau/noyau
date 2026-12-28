// SPDX-License-Identifier: AGPL-3.0-only
// An agent that wants the screen while something is missing: it waits, the person is told once, and it goes on by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NEEDS_ENABLE, ScreenControl } from "./manager.js";
import { helperNeed, screenHelperApp } from "./drivers/macos/app.js";

test("each missing piece of the helper is named, in the order a person gives them", () => {
  const ready = { installed: true, problem: "", permissions: { screen: true, accessibility: true, input: false }, service: { reason: "" } };
  assert.equal(helperNeed(ready), null, "Input Monitoring is advised, not needed");
  assert.equal(helperNeed({ ...ready, service: { reason: "option-missing" }, installed: false }), "service");
  assert.equal(helperNeed({ ...ready, installed: false }), "helper");
  assert.equal(helperNeed({ ...ready, problem: "unreachable" }), "helper");
  assert.equal(helperNeed({ ...ready, permissions: { screen: false, accessibility: false } }), "screen-recording");
  assert.equal(helperNeed({ ...ready, permissions: { screen: true, accessibility: false } }), "accessibility");
});

test("an agent waits for what is missing, is not told twice, and goes on once it is given", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-need-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let need = "screen-recording";
  let isOn = false;
  const control = new ScreenControl({ dataDir, isEnabled: () => isOn, isMasterOn: () => isOn, setupNeed: async () => need, pick: () => ({ driver: null, reason: "macos-helper" }) });
  t.after(() => clearInterval(control.sweeper));
  const request = control.requestEnable("agent-1");
  request.need = await control.need();
  assert.equal(control.isNewNeed("screen-recording"), true);
  assert.equal(control.isNewNeed("screen-recording"), false, "one alert, not one per attempt");
  assert.equal(control.isNewNeed("accessibility"), true);

  isOn = true;
  assert.equal((await control.waitForRequest("agent-1", request.id, 1)).status, "pending", "switched on, but still missing");
  await assert.rejects(control.acquire("agent-1"), (error) => error.message === NEEDS_ENABLE && error.statusCode === 403);
  need = null;
  assert.equal((await control.waitForRequest("agent-1", request.id, 1)).status, "enabled");
  assert.equal(control.isNewNeed("screen-recording"), true, "withdrawn later, it is said again");
});

test("an install is followed until it ends, and a second one is refused meanwhile", async () => {
  let finish;
  const actions = { install: ({ onStage }) => { onStage("building"); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); }, remove: async () => ({}), status: async () => ({ installed: false, problem: "", permissions: null }) };
  const app = screenHelperApp({ platform: "darwin", env: {}, release: "25.0.0", actions });
  const first = app.install();
  assert.deepEqual((await app.status()).job, { action: "install", state: "running", stage: "building", code: "" });
  await assert.rejects(app.remove(), { publicCode: "screen-helper-busy" });
  finish.reject(new Error("boom"));
  await assert.rejects(first, { publicCode: "screen-helper-install-failed" });
  assert.equal((await app.status()).job.state, "failed");
  const second = app.install();
  finish.resolve({ isRebuilt: true });
  await second;
  assert.equal((await app.status()).job.state, "done");
});
