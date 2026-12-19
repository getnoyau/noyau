// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { startAgentMemoryGuard } from "./agent-memory-guard.js";

test("critical memory unloads the local model at once, and pressure keeps it unloaded", async (t) => {
  let stops = 0;
  const localLlm = { stop: () => { stops += 1; }, isHeld: async () => false };
  const tmux = { list: async () => [], run: async () => ({ stdout: "" }) };
  const { memoryGuard, stop } = startAgentMemoryGuard({ localLlm, promptWatcher: {}, relaunchAgent: async () => {}, store: { all: () => ({}), get: () => null }, tmux });
  t.after(stop);
  t.mock.method(console, "warn", () => {});
  memoryGuard.read = async () => ({ availableMb: 2000, totalMb: 16_000, swapUsedRatio: 0 });
  await memoryGuard.tick();
  assert.equal(stops, 0, "tight: a loaded model finishes its work");
  assert.equal(await localLlm.isHeld(), true);
  memoryGuard.read = async () => ({ availableMb: 500, totalMb: 16_000, swapUsedRatio: 0 });
  await memoryGuard.tick();
  assert.equal(stops, 1);
});
