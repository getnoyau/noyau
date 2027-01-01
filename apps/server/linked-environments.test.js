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

test("a linked environment is reached in clear only on the local network", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LinkedEnvironmentsStore(path.join(dir, "environments.json"), crypto.randomBytes(32).toString("base64url"));
  for (const url of ["http://lab.example.com", "http://8.8.8.8:4242", "http://[2606:4700::1]", "http://192.168.1.5.evil.example", "ftp://localhost", "nonsense"]) await assert.rejects(store.add({ name: "Lab", url }), { statusCode: 400 }, url);
  for (const url of ["https://lab.example.com", "http://localhost:4242", "http://10.0.0.5:4242", "http://100.100.1.2:4242", "http://[fd00::1]:4242", "http://studio.local:4242", "http://studio:4242"]) assert.equal((await store.add({ name: "Lab", url })).url, url);
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  await assert.rejects(store.update(id, { url: "http://lab.example.com" }), /https/);
  assert.equal(store.tokenFor(store.getRaw(id)), "ny-lab-token");
});
