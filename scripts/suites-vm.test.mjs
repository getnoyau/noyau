// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { LIMITS, sshAlias, stopReason } from "./suites-vm.mjs";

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

// A Node of the system would come first and really connect.
const hasSystemNode = fs.existsSync("/usr/bin/node") || fs.existsSync("/bin/node");

test("the ssh alias names no version of Node, and finds the newest one installed", { skip: hasSystemNode && "a system Node comes first" }, (t) => {
  assert.ok(!sshAlias().includes(process.execPath) && sshAlias().includes("connect.sh"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-alias-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const version of ["v9.1.0", "v24.0.0", "v22.23.2"]) {
    const bin = path.join(home, ".nvm", "versions", "node", version, "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "node"), `#!/bin/sh\necho ${version} "$@"\n`, { mode: 0o755 });
  }
  const { stdout } = spawnSync("/bin/sh", [path.join(import.meta.dirname, "test-vm", "connect.sh")], { env: { HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(stdout.trim(), `v24.0.0 ${path.join(import.meta.dirname, "suites-vm.mjs")} connect`);
});

test("on a machine without a job queue, the queue commands say so in one line and connect to nothing", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-on-demand-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "suites.json");
  fs.writeFileSync(config, JSON.stringify({ host: "nobody@invalid.invalid", name: "test-mac", integrator: "none", onDemand: true }));
  const run = (...args) => spawnSync(process.execPath, [path.join(import.meta.dirname, "suites.mjs"), ...args], { env: { ...process.env, NOYAU_SUITES_CONFIG: config, NOYAU_SUITES_STATE: dir }, encoding: "utf8" });
  const status = run("status");
  assert.equal(status.status, 0);
  assert.match(status.stdout, /^test-mac starts for each run and has no job queue\..*\n$/);
  assert.equal(JSON.parse(run("status", "--json").stdout).isOnDemand, true);
  for (const args of [["enqueue", "main"], ["cancel", "all"], ["results"], ["install"]]) {
    const { status: code, stderr } = run(...args);
    assert.equal(code, 2, args[0]);
    assert.equal(stderr, status.stdout, args[0]);
  }
});
