// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { memoryBoundCommand } from "./memory-bound.mjs";

const linux = { platform: "linux", totalMb: 16000, probe: () => true, env: {} };

test("caps a job at 40% of the RAM in a user scope", () => {
  const command = memoryBoundCommand(["node", "--test"], linux);
  assert.deepEqual(command.slice(-3), ["--", "node", "--test"]);
  assert.ok(command.includes("MemoryMax=6400M"));
  assert.ok(command.includes("MemorySwapMax=512M"));
});

test("leaves the command untouched without systemd, outside Linux or when disabled", () => {
  assert.deepEqual(memoryBoundCommand(["x"], { ...linux, probe: () => false }), ["x"]);
  assert.deepEqual(memoryBoundCommand(["x"], { ...linux, platform: "darwin" }), ["x"]);
  assert.deepEqual(memoryBoundCommand(["x"], { ...linux, env: { NOYAU_JOB_MEMORY: "off" } }), ["x"]);
  assert.ok(memoryBoundCommand(["x"], { ...linux, env: { NOYAU_JOB_MEMORY_MAX_MB: "3000" } }).includes("MemoryMax=3000M"));
});
