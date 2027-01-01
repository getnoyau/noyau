// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ChangeWatch, units } from "./change.js";
import { PASS_MS, PeerSchedule } from "./schedule.js";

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
