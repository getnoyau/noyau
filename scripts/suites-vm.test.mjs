// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LIMITS, stopReason } from "./suites-vm.mjs";

const URL = "https://live/";
const usual = { swapMb: 100, usualMs: { [URL]: 8 } };
const at = (seconds, over = {}) => ({ at: seconds * 1000, freeMb: 9000, swapMb: 100, ms: { [URL]: 9 }, ...over });
const slow = { ms: { [URL]: 41 } };

test("a quiet Mac lets the run go on", () => {
  assert.equal(stopReason([], usual), null);
  assert.equal(stopReason([at(0), at(30)], usual), null);
});

test("short memory or new swap stops the run at once, older swap does not", () => {
  assert.match(stopReason([at(0, { freeMb: LIMITS.stopFreeMb - 1 })], usual), /memory available/);
  assert.match(stopReason([at(0, { swapMb: 100 + LIMITS.swapGrowthMb + 1 })], usual), /started to swap/);
  assert.equal(stopReason([at(0)], usual), null);
});

test("the run stops only after 30 s in a row over five times the usual time", () => {
  assert.equal(stopReason([at(0, slow), at(29, slow)], usual), null);
  assert.match(stopReason([at(0, slow), at(10, slow), at(30, slow)], usual), /over 5 times its usual 8 ms for 30 s/);
  assert.equal(stopReason([at(0, slow), at(15), at(30, slow)], usual), null, "one quick answer starts the count again");
  assert.equal(stopReason([at(0, slow), at(30, slow), at(32)], usual), null);
});

test("the run stops before the live server puts agents to sleep", async () => {
  const { memoryLevel } = await import("../apps/server/memory-guard.js");
  assert.equal(memoryLevel({ availableMb: LIMITS.stopFreeMb, swapUsedRatio: 0 }), "ok");
});

test("the machine shares nothing with the Mac", () => {
  const read = (name) => fs.readFileSync(path.join(import.meta.dirname, "test-vm", name), "utf8");
  for (const line of ["plain: true", "mounts: []", "networkOpts: { hostLoopback: false }", "propagateProxyEnv: false"]) assert.ok(read("lima.yaml").includes(`\n${line}\n`), line);
  assert.match(read("lima.yaml"), /forwardAgent: false/);
  assert.match(read("host.sb"), /\(deny network-outbound \(remote ip "\*:\*"\)\)[^]*\(deny network-outbound \(remote ip "localhost:\*"\)\)/);
});
