// SPDX-License-Identifier: AGPL-3.0-only
// Store keys may come from requests: prototype names must behave like any missing key.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionStore } from "./session-store.js";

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
