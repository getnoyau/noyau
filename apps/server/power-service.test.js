// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PowerService } from "./power-service.js";

async function fixture({ working = [], dockerOutput = "" } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-power-"));
  const file = path.join(directory, "power-state.json");
  const executed = [];
  const mockExec = async (cmd, args) => {
    executed.push({ cmd, args });
    if (cmd === "docker" && args[0] === "ps") {
      return { stdout: dockerOutput };
    }
    return { stdout: "" };
  };
  const service = new PowerService({
    file,
    exec: mockExec,
    loadRatio: () => 0,
    agentWorkingChecker: async () => working,
  });
  return { file, service, executed };
}

test("enterSleep pauses running Docker containers", async () => {
  const dockerOutput = "c1\tatlas_nginx\tUp 24 hours\nc2\tatlas_db\tUp 24 hours (healthy)\nc3\talready_paused\tUp 24 hours (Paused)\n";
  const { service, executed } = await fixture({ dockerOutput });

  const result = await service.enterSleep();
  assert.equal(result.ok, true);
  assert.equal(result.pausedContainers.length, 2);
  assert.deepEqual(result.pausedContainers.map((c) => c.name), ["atlas_nginx", "atlas_db"]);

  // Check the docker pause calls
  const pauseCalls = executed.filter((e) => e.cmd === "docker" && e.args[0] === "pause");
  assert.equal(pauseCalls.length, 2);
  assert.equal(pauseCalls[0].args[1], "c1");
  assert.equal(pauseCalls[1].args[1], "c2");

  const status = await service.getStatus();
  assert.equal(status.sleeping, true);
  assert.equal(status.pausedContainers.length, 2);
});

function at(value) { return new Date(value).getTime(); }

test('automatic sleep never pauses workloads when an agent is active or check fails', async () => {
  const calls=[]; const exec=async (file,args)=>{calls.push([file,args]);return {stdout:''};};
  const active=new PowerService({exec,agentWorkingChecker:async()=>[{id:'agent'}]});
  const result=await active.enterSleep({auto:true}); assert.equal(result.blocked,true); assert.equal(calls.some(([f,a])=>f==='docker'&&a[0]==='pause'),false);
  const unavailable=new PowerService({exec,agentWorkingChecker:async()=>{throw new Error('unavailable');}});
  await assert.rejects(()=>unavailable.enterSleep({auto:true}),/unavailable/); assert.equal(unavailable.isSleeping(),false);
});

// A Docker that remembers which containers are paused, so a second sleep sees the first one's work.
async function dockerHost(containers, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-power-"));
  const file = path.join(directory, "power-state.json");
  const calls = [];
  const exec = async (cmd, args) => {
    if (cmd !== "docker") return { stdout: "" };
    calls.push(args.join(" "));
    if (args[0] === "ps") return { stdout: containers.map((c) => `${c.id}\t${c.name}\tUp 3 hours${c.paused ? " (Paused)" : ""}\t${c.label || ""}\n`).join("") };
    const target = containers.find((c) => c.id === args[1]);
    if (!target) throw new Error(`No such container: ${args[1]}`);
    if (args[0] === "pause") target.paused = true;
    if (args[0] === "unpause") {
      if (!target.paused) throw new Error(`Container ${args[1]} is not paused`);
      target.paused = false;
    }
    return { stdout: "" };
  };
  const service = new PowerService({ file, exec, loadRatio: () => 0, ...options });
  const cleanup = () => fs.rm(directory, { recursive: true, force: true });
  return { service, calls, file, cleanup };
}

test("a second sleep while asleep keeps the first list, and waking resumes every container", async () => {
  const containers = [{ id: "c1", name: "shop_php" }, { id: "c2", name: "blog" }];
  const { service, cleanup } = await dockerHost(containers);
  try {
    await service.enterSleep({ auto: true, reason: "night" });
    const first = (await service.getStatus()).sleepingSince;
    containers.push({ id: "c3", name: "watcher" });
    const again = await service.enterSleep({ auto: true, reason: "night" });
    assert.deepEqual(again.pausedContainers.map((c) => c.name), ["shop_php", "blog", "watcher"]);
    assert.equal((await service.getStatus()).sleepingSince, first);
    const wake = await service.wakeUp();
    assert.deepEqual(wake.unpausedContainers.map((c) => c.name).sort(), ["blog", "shop_php", "watcher"]);
    assert.equal(containers.some((c) => c.paused), false);
    assert.deepEqual((await service.getStatus()).pausedContainers, []);
  } finally { await cleanup(); }
});

test("a disabled power service never runs a command, whatever is asked", async () => {
  const calls = [];
  const service = new PowerService({ enabled: false, exec: async (cmd, args) => { calls.push([cmd, ...args].join(" ")); return { stdout: "c1\tshop\tUp 1 hour\t\n" }; }, loadRatio: () => 0, now: () => at("2026-09-14T03:00:00") });
  const sleep = await service.enterSleep({ auto: true, reason: "night" });
  assert.equal(sleep.sleeping, false);
  assert.equal(sleep.disabled, true);
  service.lastBusyAt = 0;
  await service.tick(new Date("2026-09-14T03:00:00"));
  await service.wakeUp();
  const status = await service.getStatus();
  assert.equal(status.sleeping, false);
  assert.equal(status.canSleep, false);
  assert.equal(status.featureEnabled, false);
  assert.deepEqual(calls, []);
});
