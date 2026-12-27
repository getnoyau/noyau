// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ChangeWatch, units } from "./change.js";
import { memoryShort, onBattery, PASS_MS, PeerSchedule, SLOW_MS } from "./schedule.js";

const write = async (file, content) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content); };

async function folders(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-change-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const data = path.join(base, "data"), home = path.join(base, "home"), app = path.join(base, "app");
  await write(path.join(data, "sessions.json"), "{}");
  await write(path.join(data, "peers", "source.json"), "{}");
  await write(path.join(app, "main.js"), "one\n");
  const git = (...args) => execFileSync("git", ["-C", app, "-c", "user.name=Dev", "-c", "user.email=dev@example.net", ...args]);
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "one");
  return { base, data, home, app, list: () => units({ dataDir: data, home, projects: [{ id: "p", root: app }] }) };
}

test("a change is noticed and waits for a quiet pass, ten minutes at most", async (t) => {
  const f = await folders(t);
  let now = 1_000_000;
  const watch = new ChangeWatch({ list: f.list, now: () => now });
  assert.equal((await watch.pass()).changed, false);
  await write(path.join(f.data, "peers", "source.json"), "{\"other\":1}");
  assert.equal((await watch.pass()).changed, false, "its own state is not a change");
  await write(path.join(f.data, "sessions.json"), "{\"a\":1}");
  assert.equal((await watch.pass()).changed, true);
  assert.equal(watch.due(PASS_MS), false);
  now += PASS_MS;
  assert.equal(watch.due(PASS_MS), true);
  assert.deepEqual([...watch.take()], [f.app], "the repository did not move: its bundle is carried over");
  assert.equal(watch.due(PASS_MS), false);
  for (let i = 0; i < 7; i += 1) { now += PASS_MS - 1; await write(path.join(f.data, "sessions.json"), `{"a":${i + 2}${" ".repeat(i)}}`); await watch.pass(); }
  assert.equal(watch.due(PASS_MS), true, "writing all the time does not put the copy off for ever");
});

test("a repository moves when a file already modified changes again", async (t) => {
  const f = await folders(t);
  const watch = new ChangeWatch({ list: f.list });
  await write(path.join(f.app, "main.js"), "two\n");
  await watch.pass();
  await write(path.join(f.app, "main.js"), "three, longer\n");
  assert.equal((await watch.pass()).changed, true);
  assert.deepEqual([...watch.take()], []);
});

test("a pass stops at its budget and the next one goes on", async (t) => {
  const f = await folders(t);
  let time = 0;
  const watch = new ChangeWatch({ list: f.list, budgetMs: 2, clock: () => time++ });
  const first = await watch.pass();
  assert.ok(first.left > 0, "not everything in one go");
  let total = first.looked;
  for (let i = 0; i < 100 && watch.queue.length; i += 1) total += (await watch.pass()).looked;
  assert.equal(total, (await f.list()).length);
});

test("battery and short memory slow the passes, and short memory starts nothing", async () => {
  assert.equal(await onBattery({ system: "linux", powerDir: "/nowhere" }), false);
  assert.equal(await memoryShort(async () => ({ totalKb: 100, availableKb: 5 })), true);
  assert.equal(await memoryShort(async () => ({ totalKb: 100, availableKb: 50 })), false);
  let runs = 0, passes = 0;
  const source = { tellRemoved: async () => {}, alerts: async () => {}, saved: async () => ({ destinations: [{ id: "a" }] }), busy: () => false, run: async () => { runs += 1; return true; }, update: async () => {} };
  const watch = { pass: async () => { passes += 1; }, due: () => false, take: () => new Set() };
  const state = { battery: true, short: true };
  const schedule = new PeerSchedule({ source, watch, battery: async () => state.battery, short: async () => state.short });
  await schedule.tick();
  assert.deepEqual([schedule.interval, runs, passes], [SLOW_MS, 0, 0]);
  state.short = false;
  await schedule.tick();
  assert.deepEqual([schedule.interval, runs, passes], [SLOW_MS, 1, 1]);
  state.battery = false;
  await schedule.tick();
  assert.equal(schedule.interval, PASS_MS);
});
