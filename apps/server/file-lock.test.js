// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withFileLock } from "./file-lock.js";

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test("a waiter that saw a stale lock does not remove the lock another waiter has taken since", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-lock-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "index.json");
  await fs.writeFile(`${file}.lock`, "a process that died");
  await fs.utimes(`${file}.lock`, new Date(0), new Date(0));

  // Both waiters see the stale lock; the second only acts on what it saw once the first one holds its own lock.
  const stat = fs.stat.bind(fs);
  let looks = 0;
  let bothLooked;
  let firstHolds;
  const looked = new Promise((resolve) => { bothLooked = resolve; });
  const held = new Promise((resolve) => { firstHolds = resolve; });
  t.mock.method(fs, "stat", async (target, ...rest) => {
    const seen = await stat(target, ...rest);
    const look = target === `${file}.lock` ? ++looks : 0;
    if (look === 1) await looked;
    if (look === 2) { bothLooked(); await held; }
    return seen;
  });

  let inside = 0;
  let most = 0;
  const task = async () => {
    most = Math.max(most, ++inside);
    firstHolds();
    await pause(150);
    inside -= 1;
  };
  await Promise.all([withFileLock(file, task), withFileLock(file, task)]);
  assert.equal(most, 1, "the two tasks never ran together");
  assert.deepEqual(await fs.readdir(dir), []);
});

test("a stale lock and a breaker both left by dead processes do not block for good", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-lock-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "index.json");
  for (const name of [`${file}.lock`, `${file}.lock.break`]) {
    await fs.writeFile(name, "a process that died");
    await fs.utimes(name, new Date(0), new Date(0));
  }
  assert.equal(await withFileLock(file, async () => "ran", { waitMs: 2000 }), "ran");
  assert.deepEqual(await fs.readdir(dir), []);
});
