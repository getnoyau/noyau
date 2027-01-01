// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LIMITS, stopReason } from "./suites-vm.mjs";

const URL = "https://live/";
const usual = { swapMb: 100, usualMs: { [URL]: 8 } };
const at = (seconds, over = {}) => ({ at: seconds * 1000, freeMb: 9000, swapMb: 100, ms: { [URL]: 9 }, ...over });

test("short memory or new swap stops the run at once, older swap does not", () => {
  assert.match(stopReason([at(0, { freeMb: LIMITS.stopFreeMb - 1 })], usual), /memory available/);
  assert.match(stopReason([at(0, { swapMb: 100 + LIMITS.swapGrowthMb + 1 })], usual), /started to swap/);
  assert.equal(stopReason([at(0)], usual), null);
});

test("the machine shares nothing with the Mac", () => {
  const read = (name) => fs.readFileSync(path.join(import.meta.dirname, "test-vm", name), "utf8");
  for (const line of ["plain: true", "mounts: []", "networkOpts: { hostLoopback: false }", "propagateProxyEnv: false"]) assert.ok(read("lima.yaml").includes(`\n${line}\n`), line);
  assert.match(read("lima.yaml"), /forwardAgent: false/);
  assert.match(read("host.sb"), /\(deny network-outbound \(remote ip "\*:\*"\)\)[^]*\(deny network-outbound \(remote ip "localhost:\*"\)\)/);
});
