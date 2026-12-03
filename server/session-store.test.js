// SPDX-License-Identifier: AGPL-3.0-only
// Store keys may come from requests: prototype names must behave like any missing key.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionStore, flushAllStores } from "./session-store.js";

test("SessionStore: __proto__ and constructor are ordinary keys, never inherited values", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "store.json");
  const store = new SessionStore(file);
  await store.load();
  for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) assert.equal(store.get(key), null, key);
  await store.set("__proto__", { admin: true });
  assert.equal(({}).admin, undefined, "no prototype pollution");
  const reloaded = new SessionStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.get("__proto__"), { admin: true });
  assert.equal(reloaded.get("constructor"), null);
  assert.deepEqual(Object.keys(reloaded.all()), ["__proto__"]);
});

test("SessionStore: a burst of changes is written once and every caller waits for it", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "store.json");
  const store = new SessionStore(file);
  await store.load();
  let writes = 0;
  const original = store.keepPrevious.bind(store);
  store.keepPrevious = async () => { writes += 1; return original(); };
  await Promise.all(Array.from({ length: 50 }, (_, index) => store.set(`agent-${index}`, { index })));
  assert.ok(writes <= 2, `${writes} writes for 50 changes`);
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(Object.keys(saved).length, 50);
  await store.set("late", { ok: true });
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).late, { ok: true });
});

test("SessionStore: an unreadable file falls back to the previous copy and is kept aside", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "store.json");
  const store = new SessionStore(file);
  await store.set("one", { name: "first" });
  await store.set("two", { name: "second" });
  assert.deepEqual(JSON.parse(await fs.readFile(`${file}.prev`, "utf8")), { one: { name: "first" } });
  await fs.writeFile(file, '{"one": {"na');
  const reloaded = new SessionStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.get("one"), { name: "first" });
  assert.equal((await fs.readdir(dir)).filter((name) => name.includes(".corrupt-")).length, 1);
  const empty = new SessionStore(path.join(dir, "none.json"));
  await fs.writeFile(path.join(dir, "none.json"), "{");
  await assert.rejects(empty.load(), SyntaxError);
});

test("flushAllStores waits for queued writes and gives up after its deadline", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SessionStore(path.join(dir, "flush.json"));
  void store.set("pending", { ok: true });
  assert.equal(await flushAllStores(5000), true);
  assert.deepEqual(JSON.parse(await fs.readFile(store.file, "utf8")).pending, { ok: true });
  store.queue = new Promise(() => {});
  assert.equal(await flushAllStores(20), false);
  store.queue = Promise.resolve();
});
