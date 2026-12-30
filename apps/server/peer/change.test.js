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
  const since = watch.seq;
  await write(path.join(f.data, "peers", "source.json"), "{\"other\":1}");
  assert.equal((await watch.pass()).changed, false, "its own state is not a change");
  await write(path.join(f.data, "sessions.json"), "{\"a\":1}");
  assert.equal((await watch.pass()).changed, true);
  assert.equal(watch.due(PASS_MS), false);
  now += PASS_MS;
  assert.equal(watch.due(PASS_MS), true);
  assert.deepEqual([...watch.unchangedSince(since)], [f.app], "the repository did not move: its bundle is carried over");
  watch.take();
  assert.equal(watch.due(PASS_MS), false);
  for (let i = 0; i < 7; i += 1) { now += PASS_MS - 1; await write(path.join(f.data, "sessions.json"), `{"a":${i + 2}${" ".repeat(i)}}`); await watch.pass(); }
  assert.equal(watch.due(PASS_MS), true, "writing all the time does not put the copy off for ever");
});

test("a repository moves when a file already modified changes again", async (t) => {
  const f = await folders(t);
  const watch = new ChangeWatch({ list: f.list });
  await write(path.join(f.app, "main.js"), "two\n");
  await watch.pass();
  const since = watch.seq;
  await write(path.join(f.app, "main.js"), "three, longer\n");
  assert.equal((await watch.pass()).changed, true);
  assert.deepEqual([...watch.unchangedSince(since)], []);
});

test("an ignored .env file edited, added or removed is noticed, although Git sees nothing", async (t) => {
  const f = await folders(t);
  await write(path.join(f.app, ".git", "info", "exclude"), ".env*\nnode_modules/\n");
  await write(path.join(f.app, ".env"), "A=1\n");
  const watch = new ChangeWatch({ list: f.list });
  await watch.pass();
  const noticed = async () => { const since = watch.seq; return [(await watch.pass()).changed, watch.unchangedSince(since).size]; };
  assert.deepEqual(await noticed(), [false, 1]);
  await write(path.join(f.app, ".env"), "A=2, edited\n");
  assert.deepEqual(await noticed(), [true, 0]);
  await write(path.join(f.app, "api", ".env.local"), "B=1\n");
  assert.deepEqual(await noticed(), [true, 0]);
  await fs.rm(path.join(f.app, "api", ".env.local"));
  assert.deepEqual(await noticed(), [true, 0]);
  await write(path.join(f.app, "node_modules", "lib", ".env"), "C=1\n");
  assert.deepEqual(await noticed(), [false, 1], "dependencies are not copied, so not watched");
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
  await schedule.idle();
  assert.deepEqual([schedule.interval, runs, passes], [SLOW_MS, 1, 1]);
  state.battery = false;
  await schedule.tick();
  assert.equal(schedule.interval, PASS_MS);
});

/** A source that only records what each run was told to carry over. */
function recorder(destinations) {
  const source = { runs: [], fail: new Set(), waiting: "", tellRemoved: async () => {}, alerts: async () => {}, busy: () => false,
    saved: async () => ({ destinations }),
    update: async (id, patch) => { Object.assign(destinations.find((item) => item.id === id), patch); },
    run: async (id, { unchanged }) => {
      const ok = !source.fail.has(id);
      source.runs.push({ id, unchanged: [...unchanged], ok });
      const item = destinations.find((entry) => entry.id === id);
      Object.assign(item, ok ? { lastError: null, nextTryAt: null } : { lastError: { code: "unreachable" }, nextTryAt: new Date(0).toISOString() });
      return ok;
    } };
  return source;
}

async function scheduled(t, ids) {
  const f = await folders(t);
  let now = 10_000_000;
  const watch = new ChangeWatch({ list: f.list, now: () => now });
  const destinations = ids.map((id) => ({ id }));
  const source = recorder(destinations);
  const schedule = new PeerSchedule({ source, watch, now: () => now, battery: async () => false, short: async () => false });
  /** A change noticed, then a quiet pass. */
  const tick = async () => { await schedule.tick(); await schedule.idle(); };
  const settle = async () => { await tick(); now += PASS_MS; await tick(); };
  return { ...f, source, schedule, destinations, settle, tick, move: (text) => write(path.join(f.app, "main.js"), text) };
}

test("a repository that moved stays moved until a run succeeds, for each destination", async (t) => {
  const f = await scheduled(t, ["a", "b"]);
  await f.tick();
  f.source.runs.length = 0;
  f.source.fail.add("a");
  f.destinations[1].paused = true;
  await f.move("two, longer\n");
  await f.settle();
  f.source.fail.delete("a");
  await write(path.join(f.data, "sessions.json"), "{\"later\":1}");
  await f.settle();
  const retried = f.source.runs.filter((run) => run.id === "a" && run.ok)[0];
  assert.ok(!retried.unchanged.includes(f.app), "the failed run did not take the change with it");
  f.source.runs.length = 0;
  f.destinations[1].paused = false;
  await f.tick();
  assert.equal(f.source.runs.filter((run) => run.id === "b").length, 1, "resumed, it catches up without waiting for a new change");
  assert.ok(!f.source.runs.find((run) => run.id === "b").unchanged.includes(f.app));
});

test("a failed full pass is not counted as done", async (t) => {
  const f = await scheduled(t, ["a"]);
  f.source.fail.add("a");
  await f.tick();
  assert.equal(f.destinations[0].lastFullAt, undefined);
  f.source.fail.delete("a");
  await f.tick();
  assert.deepEqual(f.source.runs.at(-1).unchanged, []);
  assert.ok(f.destinations[0].lastFullAt);
});

test("a slow run gives up its slot on its timer, even if the clock has not reached the delay", async () => {
  const started = [];
  const release = [];
  const source = { busy: () => false, queued: new Set(), run: (id) => { started.push(id); return new Promise((done) => release.push(done)); } };
  // A clock that stands still: a timer that fires early is the same thing, seen once.
  const schedule = new PeerSchedule({ source, watch: { pass: async () => {}, take: () => {}, unchangedSince: () => new Set(), seq: 0 }, now: () => 0, battery: async () => false, slowMs: 10 });
  await schedule.copy(["a", "b", "c", "d"].map((id) => ({ id })));
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(started, ["a", "b", "c", "d"]);
  release.forEach((done) => done(false));
  await schedule.idle();
});

test("the age alert does not wait for the copies", async (t) => {
  let alerts = 0;
  const source = { tellRemoved: () => new Promise(() => {}), alerts: async () => { alerts += 1; }, saved: async () => ({ destinations: [] }) };
  const schedule = new PeerSchedule({ source, watch: {}, alertMs: 10 });
  schedule.interval = 10;
  schedule.start();
  t.after(() => schedule.stop());
  await new Promise((done) => setTimeout(done, 100));
  assert.ok(alerts > 0);
});

test("short memory is told to the screen, and no longer once it ends", async () => {
  const source = recorder([{ id: "a" }]);
  let short = true;
  const schedule = new PeerSchedule({ source, watch: { pass: async () => {}, due: () => false, take: () => new Set() }, battery: async () => false, short: async () => short });
  await schedule.tick();
  assert.equal(source.waiting, "memory");
  short = false;
  await schedule.tick();
  assert.equal(source.waiting, "");
});

test("a copy asked for while the last one is being written down still runs", async () => {
  let runs = 0, written;
  const writing = new Promise((done) => { written = done; });
  const source = { busy: () => false, run: async () => { runs += 1; return true; }, update: () => writing };
  const schedule = new PeerSchedule({ source, watch: { seq: 1, unchangedSince: () => new Set() } });
  schedule.queue = [{ id: "a", whole: true, suspect: false }];
  schedule.pump();
  // The copy is over, as the screen says, and its date of last full pass is still on its way to the disk.
  await new Promise((done) => setImmediate(done));
  schedule.request("a");
  assert.equal(runs, 1, "not two at once");
  written();
  await schedule.idle();
  assert.equal(runs, 2);
});

/** A source whose runs answer what `answers` says, in turn: true, false (ran and failed) or null (refused to start). */
function asked({ answers = [], ids = ["a"] } = {}) {
  const destinations = ids.map((id) => ({ id, paused: false, lastFullAt: new Date().toISOString() }));
  const source = { runs: [], waiting: "", queued: new Set(), disk: false, short: false, tellRemoved: async () => {}, alerts: async () => {},
    saved: async () => ({ destinations }), busy: () => source.disk, update: async () => {},
    run: async (id, { complete }) => { source.runs.push({ id, complete: complete === true }); return answers.length ? answers.shift() : true; } };
  // Already copied, and nothing moved since: only what the owner asks for starts.
  const watch = { seq: 1, changedAt: 0, pass: async () => {}, take: () => {}, settling: () => false, unchangedSince: () => new Set() };
  const schedule = new PeerSchedule({ source, watch, battery: async () => false, short: async () => source.short });
  for (const id of ids) schedule.copied.set(id, 1);
  const tick = async () => { await schedule.tick(); await schedule.idle(); };
  return { source, schedule, tick, destinations };
}

test("a copy asked for under short memory starts at once, and no scheduled one does", async () => {
  const { source, schedule, tick, destinations } = asked({ ids: ["a", "b"] });
  source.short = true;
  // Due for the schedule: its full pass is old.
  destinations[1].lastFullAt = "1970-01-01T00:00:00.000Z";
  await tick();
  assert.equal(source.runs.length, 0);
  schedule.request("a");
  await schedule.idle();
  await tick();
  assert.deepEqual(source.runs, [{ id: "a", complete: false }]);
});

test("a copy asked for during the disk backup runs once at the next pass, short memory or not", async () => {
  const { source, schedule, tick } = asked();
  source.disk = true;
  schedule.request("a", { complete: true });
  schedule.request("a");
  assert.deepEqual([...source.queued], ["a"]);
  source.disk = false;
  source.short = true;
  await tick();
  await tick();
  assert.equal(source.waiting, "memory");
  assert.deepEqual(source.runs, [{ id: "a", complete: true }], "once, and still the complete check");
});

test("a copy still waiting for a computer paused meanwhile is dropped", async () => {
  for (const short of [false, true]) {
    const { source, schedule, tick, destinations } = asked({ ids: ["a", "b"] });
    source.disk = true;
    schedule.request("a");
    destinations[0].paused = true;
    source.short = short;
    await tick();
    assert.deepEqual([...source.queued], []);
    source.disk = false;
    await tick();
    assert.equal(source.runs.length, 0, `never copied, short memory ${short}`);
  }
});

test("a copy asked for that is refused its start runs later, not at once", async () => {
  const { source, schedule, tick } = asked({ answers: [null] });
  schedule.request("a", { complete: true });
  await schedule.idle();
  assert.equal(source.runs.length, 1, "not tried again at once");
  assert.deepEqual([...source.queued], ["a"]);
  await tick();
  await tick();
  assert.deepEqual(source.runs, [{ id: "a", complete: true }, { id: "a", complete: true }]);
  assert.equal(source.queued.size, 0);
});

test("a copy asked for that runs and fails is left to the usual retry", async () => {
  const { source, schedule } = asked({ answers: [null, false] });
  schedule.request("a");
  await schedule.idle();
  await schedule.tick();
  await schedule.idle();
  assert.equal(source.runs.length, 2);
  assert.equal(schedule.queue.length, 0);
});
