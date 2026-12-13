// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LinkedEnvironmentsStore } from "./linked-environments.js";

test("the token of a linked environment stays with its host", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"));
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  assert.equal((await store.update(id, { name: "Lab 2", url: "https://lab.example.com/" })).hasToken, true);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-lab-token");
  assert.equal((await store.update(id, { url: "https://other.example.com" })).hasToken, false);
  assert.equal(store.tokenFor(store.getRaw(id)), "");
  assert.equal((await store.update(id, { url: "https://third.example.com", token: "ny-third" })).hasToken, true);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-third");
});
