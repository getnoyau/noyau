// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LinearAccountStore } from "./linear-client.js";
import { LinkedEnvironmentsStore } from "./linked-environments.js";
import { loadSigningSecret } from "./security.js";

const LENGTHS = [20, 32, 43, 64];
const accessKey = (length) => "0123456789abcdef".repeat(4).slice(0, length);

/** A box as the server saved it before, made without its code. */
function sealedWith(key, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

async function make(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-linear-key-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_url, { headers }) => { sent.push(headers.authorization); return Response.json({ data: { viewer: { id: "u1", name: "Alex" }, teams: { nodes: [] }, issues: { nodes: [] } } }); });
  return { dir, sent };
}

for (const length of LENGTHS) {
  test(`a Linear account connects and is read back with an access key of ${length} characters`, async (t) => {
    const { dir, sent } = await make(t);
    const file = path.join(dir, "linear-accounts.json");
    // As the server does: a short access key is replaced by a signing key of its own; the store must take either.
    for (const secret of [await loadSigningSecret(path.join(dir, "signing-key"), accessKey(length)), accessKey(length)]) {
      assert.equal((await new LinearAccountStore(file, secret).connect("alex", "made-up-key")).viewerName, "Alex");
      assert.ok(!(await fs.readFile(file, "utf8")).includes("made-up-key"));
      const reopened = new LinearAccountStore(file, secret);
      await reopened.load();
      await reopened.client("alex").issues();
    }
    assert.deepEqual(sent, Array(4).fill("made-up-key"));
  });
}

test("accounts connected by an earlier version, possible with 32 characters only, still open", async (t) => {
  const { dir, sent } = await make(t);
  const file = path.join(dir, "linear-accounts.json");
  await fs.writeFile(file, JSON.stringify({ alex: { viewerName: "Alex", teams: [], sealedKey: sealedWith(accessKey(32), { apiKey: "earlier-key" }), connectedAt: "2026-12-06T10:00:00.000Z" } }));
  const store = new LinearAccountStore(file, accessKey(32));
  await store.load();
  await store.client("alex").issues();
  assert.deepEqual(sent, ["earlier-key"]);
});

test("the tokens of linked environments saved by an earlier version still open, whatever the length of the access key", () => {
  for (const length of LENGTHS) {
    const secret = accessKey(length);
    const key = length === 32 ? secret : crypto.createHash("sha256").update(`linked-environments:${secret}`).digest();
    assert.equal(new LinkedEnvironmentsStore("unused.json", secret).tokenFor({ sealedToken: sealedWith(key, { token: "earlier-token" }) }), "earlier-token", `${length} characters`);
  }
});
