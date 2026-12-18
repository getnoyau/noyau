// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PowerService, isWithinTimeWindow } from "./power-service.js";

test("isWithinTimeWindow handles normal and cross-midnight windows", () => {
  // Same day
  assert.equal(isWithinTimeWindow("02:00", "01:00", "06:00"), true);
  assert.equal(isWithinTimeWindow("07:00", "01:00", "06:00"), false);
  assert.equal(isWithinTimeWindow("00:30", "01:00", "06:00"), false);

  // Crosses midnight (e.g. 23:00 to 07:30)
  assert.equal(isWithinTimeWindow("23:30", "23:00", "07:30"), true);
  assert.equal(isWithinTimeWindow("03:15", "23:00", "07:30"), true);
  assert.equal(isWithinTimeWindow("07:29", "23:00", "07:30"), true);
  assert.equal(isWithinTimeWindow("07:30", "23:00", "07:30"), false);
  assert.equal(isWithinTimeWindow("12:00", "23:00", "07:30"), false);
});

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

test("enterSleep doesn't stay blocked if an agent has a frozen working status", async () => {
  const dockerOutput = "c1\tatlas_nginx\tUp 24 hours\n";
  const { service } = await fixture({ working: [{ id: "agent-1", name: "Atlas" }], dockerOutput });

  // Must activate without throwing
  const result = await service.enterSleep();
  assert.equal(result.ok, true);
  assert.equal(result.sleeping, true);
});

test("wakeUp unfreezes the containers that were paused", async () => {
  const dockerOutput = "c1\tatlas_nginx\tUp 24 hours\n";
  const { service, executed } = await fixture({ dockerOutput });

  await service.enterSleep();
  const wake = await service.wakeUp();
  assert.equal(wake.ok, true);
  assert.equal(wake.unpausedContainers.length, 1);
  assert.equal(wake.unpausedContainers[0].name, "atlas_nginx");

  const unpauseCalls = executed.filter((e) => e.cmd === "docker" && e.args[0] === "unpause");
  assert.equal(unpauseCalls.length, 1);
  assert.equal(unpauseCalls[0].args[1], "c1");

  const status = await service.getStatus();
  assert.equal(status.sleeping, false);
  assert.equal(status.pausedContainers.length, 0);
});

function at(value) { return new Date(value).getTime(); }

async function clocked({ startedAt = "2026-09-14T03:00:00", working = [], load = 0, stored = null, systemIdleMs = null } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-power-"));
  const file = path.join(directory, "power-state.json");
  if (stored) await fs.writeFile(file, JSON.stringify(stored));
  const clock = { now: at(startedAt), working, load };
  const service = new PowerService({
    file,
    now: () => clock.now,
    loadRatio: () => clock.load,
    agentWorkingChecker: async () => clock.working,
    exec: async (cmd) => {
      if (cmd === "docker") return { stdout: "c1\tatlas_nginx\tUp 24 hours\n" };
      if (cmd === "gdbus" && systemIdleMs !== null) return { stdout: `(uint64 ${systemIdleMs},)` };
      return { stdout: "" };
    },
  });
  const advance = async (minutes) => { clock.now += minutes * 60_000; await service.tick(); return (await service.getStatus()).sleeping; };
  return { service, clock, advance };
}

test("tick enters night sleep after real inactivity and wakes up in the morning", async () => {
  const { service, clock, advance } = await clocked();
  await service.tick();
  assert.equal(await advance(14), false);
  assert.equal(await advance(1), true);
  const status = await service.getStatus();
  assert.equal(status.autoTriggered, true);
  clock.now = at("2026-09-14T08:00:00");
  await service.tick();
  assert.equal((await service.getStatus()).sleeping, false);
});

test("a restart doesn't count the old activity date as absence", async () => {
  const { service, advance } = await clocked({ startedAt: "2026-09-14T15:00:00", stored: { schedule: { enabled: true, start: "00:00", end: "07:30", idleMinutes: 120 }, lastActivityAt: at("2026-09-13T15:00:00") } });
  await service.tick();
  assert.equal(await advance(11), false);
  assert.equal(await advance(100), false);
  assert.equal(await advance(10), true);
});

test("system load never triggers sleep and delays it", async () => {
  const { service, clock, advance } = await clocked({ startedAt: "2026-09-14T15:00:00", load: 3 });
  await service.tick();
  for (let i = 0; i < 20; i += 1) assert.equal(await advance(30), false);
  clock.load = 0;
  assert.equal(await advance(1), false, "période calme requise après la charge");
  assert.equal(await advance(10), true);
});

test("an agent read as \"available\" only once between two jobs doesn't trigger sleep", async () => {
  const busy = [{ id: "a", name: "Agent", state: "working" }];
  const { service, clock, advance } = await clocked({ startedAt: "2026-09-14T15:00:00", working: busy });
  await service.tick();
  assert.equal(await advance(300), false);
  clock.working = [];
  assert.equal(await advance(1), false);
  clock.working = busy;
  assert.equal(await advance(1), false);
  clock.working = [];
  assert.equal(await advance(9), false);
  assert.equal(await advance(1), true);
});

test("the check of failed agents blocks sleep", async () => {
  const { service, clock } = await clocked({ startedAt: "2026-09-14T15:00:00" });
  service.agentWorkingChecker = async () => { throw new Error("tmux saturé"); };
  clock.now += 600 * 60_000;
  await service.tick();
  assert.equal(service.isSleeping(), false);
});

test("an open remote screen holds off sleep, then its departure counts", async () => {
  const { service, clock, advance } = await clocked({ startedAt: "2026-09-14T15:00:00" });
  for (let i = 0; i < 6; i += 1) { clock.now += 30 * 60_000; service.touchClient(); await service.tick(); }
  assert.equal(service.isSleeping(), false);
  assert.equal(await advance(119), false);
  assert.equal(await advance(1), true);
});

test("automatic sleep yields as soon as an agent resumes or after a restart", async () => {
  const { service, clock, advance } = await clocked({ startedAt: "2026-09-14T15:00:00" });
  await service.tick();
  assert.equal(await advance(130), true);
  clock.working = [{ id: "a", name: "Agent", state: "working" }];
  assert.equal(await advance(1), false);

  const inherited = await clocked({ startedAt: "2026-09-14T15:00:00", stored: { sleeping: true, autoTriggered: true, autoReason: "idle", sleepingSince: "2026-09-14T01:00:00Z", pausedContainers: [] } });
  await inherited.service.tick();
  assert.equal(inherited.service.isSleeping(), false);
});

test("enterSleep and wakeUp manage screen power through xset", async () => {
  const { service, executed } = await fixture();
  await service.enterSleep();
  const offCalls = executed.filter((e) => e.cmd === "xset" && e.args.includes("off"));
  assert.equal(offCalls.length, 1);

  await service.wakeUp();
  const onCalls = executed.filter((e) => e.cmd === "xset" && e.args.includes("on"));
  assert.equal(onCalls.length, 1);
});

test("tick triggers sleep after the idle delay is exceeded", async () => {
  const { service } = await fixture();
  await service.updateSchedule({ enabled: true, start: "00:00", end: "00:00", idleMinutes: 120 }); // No night window

  // Recent activity (1 hour): no sleep
  const now = new Date("2026-09-14T14:00:00");
  service.cache.lastActivityAt = now.getTime() - 60 * 60_000;
  service.lastBusyAt = 0;
  await service.tick(now);
  let status = await service.getStatus();
  assert.equal(status.sleeping, false);

  // Inactivity 2h10 (130 minutes): sleep
  const later = new Date("2026-09-14T16:10:00");
  await service.tick(later);
  status = await service.getStatus();
  assert.equal(status.sleeping, true);
  assert.equal(status.autoTriggered, true);
});

test("canWakeOnActivity respects the 15s grace period", async () => {
  const { service } = await fixture();
  assert.equal(service.canWakeOnActivity(), false);

  await service.enterSleep();
  // Right after going to sleep: waking is impossible
  assert.equal(service.canWakeOnActivity(), false);

  // 5 seconds later: still refused
  service.cache.sleepingSince = new Date(Date.now() - 5_000).toISOString();
  assert.equal(service.canWakeOnActivity(), false);

  // 16 seconds later: wake-up allowed
  service.cache.sleepingSince = new Date(Date.now() - 16_000).toISOString();
  assert.equal(service.canWakeOnActivity(), true);
});

test("getEffectiveIdleMinutes uses the Mutter or web idle delay", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-power-"));
  const file = path.join(directory, "power-state.json");
  const mockExec = async (cmd) => {
    if (cmd === "gdbus") return { stdout: "(uint64 7200000,)\n" };
    return { stdout: "" };
  };
  const service = new PowerService({ file, exec: mockExec });
  const now = new Date("2026-09-14T16:00:00");
  await service.read();
  service.cache.lastActivityAt = now.getTime() - 130 * 60_000;
  const idle = await service.getEffectiveIdleMinutes(now);
  assert.equal(idle, 120);
});

test('automatic sleep never pauses workloads when an agent is active or check fails', async () => {
  const calls=[]; const exec=async (file,args)=>{calls.push([file,args]);return {stdout:''};};
  const active=new PowerService({exec,agentWorkingChecker:async()=>[{id:'agent'}]});
  const result=await active.enterSleep({auto:true}); assert.equal(result.blocked,true); assert.equal(calls.some(([f,a])=>f==='docker'&&a[0]==='pause'),false);
  const unavailable=new PowerService({exec,agentWorkingChecker:async()=>{throw new Error('unavailable');}});
  await assert.rejects(()=>unavailable.enterSleep({auto:true}),/unavailable/); assert.equal(unavailable.isSleeping(),false);
});
test('disabling power feature turns off auto-sleep and canSleep', async () => {
  const exec=async()=>({stdout:''});
  const service=new PowerService({exec,agentWorkingChecker:async()=>[]});
  await service.updateSchedule({featureEnabled:false});
  const status=await service.getStatus();
  assert.equal(status.featureEnabled,false);
  assert.equal(status.canSleep,false);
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

test("waking resumes a container of ours recreated under a new id, and keeps one that would not resume", async () => {
  const containers = [{ id: "c1", name: "game" }, { id: "c2", name: "watcher" }];
  const { service, cleanup } = await dockerHost(containers);
  try {
    await service.enterSleep();
    containers[0].id = "c1-new";
    const stuck = containers[1];
    const realExec = service.exec;
    service.exec = async (cmd, args) => { if (args[0] === "unpause" && args[1] === "c2") throw new Error("daemon busy"); return realExec(cmd, args); };
    const wake = await service.wakeUp();
    assert.deepEqual(wake.unpausedContainers, [{ id: "c1-new", name: "game" }]);
    assert.equal(stuck.paused, true);
    assert.deepEqual((await service.getStatus()).pausedContainers, [{ id: "c2", name: "watcher" }]);
    service.exec = realExec;
    await service.wakeUp();
    assert.equal(stuck.paused, false);
  } finally { await cleanup(); }
});

test("containers labelled noyau.keep-awake=true or named in keepAwake are never paused", async () => {
  const containers = [
    { id: "c1", name: "review-app", label: "true" },
    { id: "c2", name: "shop_db" },
    { id: "c3", name: "blog" },
    { id: "c4", name: "watcher", label: "false" },
  ];
  const { service, calls, file, cleanup } = await dockerHost(containers, { keepAwake: "shop_db, other" });
  try {
    const sleep = await service.enterSleep();
    assert.deepEqual(sleep.pausedContainers.map((c) => c.name), ["blog", "watcher"]);
    assert.equal(calls.some((call) => call === "pause c1" || call === "pause c2"), false);
    await service.wakeUp();
    // The list can also live in power-state.json.
    await fs.writeFile(file, JSON.stringify({ keepAwake: ["blog"] }));
    service.cache = null;
    const again = await service.enterSleep();
    assert.deepEqual(again.pausedContainers.map((c) => c.name), ["watcher"]);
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
