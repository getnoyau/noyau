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

// `openssl rand -hex 16` gives a 32-character access token: that very text is the cipher key, here and in the files already saved.
test("a 32-character access token: a linked environment's token is written, read back, and still opens once saved by an earlier version", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const secret = "0123456789abcdef".repeat(2);
  const file = path.join(dir, "environments.json");
  const store = new LinkedEnvironmentsStore(file, secret);
  const { id } = await store.add({ name: "Lab", url: "https://lab.example.com", token: "ny-lab-token" });
  const reopened = new LinkedEnvironmentsStore(file, secret);
  await reopened.load();
  assert.equal(reopened.tokenFor(reopened.getRaw(id)), "ny-lab-token");

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify({ token: "ny-earlier" })), cipher.final()]);
  assert.equal(reopened.tokenFor({ sealedToken: { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") } }), "ny-earlier");
});
