// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LinearAccountStore } from "./linear-client.js";

// `openssl rand -hex 16` gives a 32-character access token: that very text is the cipher key, here and in the files already saved.
test("a 32-character access token: a Linear key is written, read back, and still opens once saved by an earlier version", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-linear-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_url, { headers }) => { sent.push(headers.authorization); return Response.json({ data: { viewer: { id: "u1", name: "Alex" }, teams: { nodes: [] }, issues: { nodes: [] } } }); });
  const secret = "0123456789abcdef".repeat(2);
  const file = path.join(dir, "linear-accounts.json");
  assert.equal((await new LinearAccountStore(file, secret).connect("alex", "made-up-key-1")).viewerName, "Alex");
  assert.ok(!(await fs.readFile(file, "utf8")).includes("made-up-key-1"));
  const reopened = new LinearAccountStore(file, secret);
  await reopened.load();
  await reopened.client("alex").issues();

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify({ apiKey: "made-up-key-2" })), cipher.final()]);
  reopened.records.alex.sealedKey = { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
  await reopened.client("alex").issues();
  assert.deepEqual(sent, ["made-up-key-1", "made-up-key-1", "made-up-key-2"]);
});
