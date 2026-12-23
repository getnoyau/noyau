// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { startEngineMaintenance } from "./engine-auto-updater.js";

function maintenance(t, engineUpdates) {
  const relaunched = [];
  const sessions = [{ id: "a1", assistant: "codex" }];
  const service = startEngineMaintenance({
    agentCommunication: {}, claudeAccountHandover: { blocker: async () => null }, engineUpdates, featureStore: { get: () => null, set: async () => {} },
    outdatedAgents: async () => sessions, promptWatcher: { isWaiting: () => false }, relaunchAgent: async (id) => { relaunched.push(id); },
    store: { get: () => ({ assistant: "codex", agentState: "available" }) }, tmux: { list: async () => sessions, capture: async () => "" },
  });
  t.after(() => service.stop());
  return { service, relaunched };
}

test("automatic update: a refused version is logged, and tried again only an hour later", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  let installs = 0;
  const { service } = maintenance(t, { list: () => [{ engine: "codex", available: true, updating: false }], works: async () => true, install: async () => { installs += 1; throw new Error("Could not update Codex: Missing optional dependency"); } });
  await service.runOnce();
  await service.runOnce();
  assert.equal(installs, 1);
  assert.ok(warnings.mock.calls.some((call) => /Could not update Codex: Missing optional dependency/.test(String(call.arguments[0]))));
});

test("automatic update: an idle agent is never restarted onto an engine that does not start", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  let works = false;
  const { service, relaunched } = maintenance(t, { list: () => [{ engine: "codex", available: false }], works: async () => works, install: async () => ({}) });
  await service.runOnce();
  t.mock.timers.tick(3 * 60_000);
  await service.runOnce();
  assert.deepEqual(relaunched, []);
  works = true;
  await service.runOnce();
  assert.deepEqual(relaunched, ["a1"]);
});
