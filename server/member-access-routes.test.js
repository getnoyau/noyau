// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startServer } from "./test-support/real-server.js";

// Test-only value in the Console key format; never a real key.
const KEY = `sk-ant-api03-${"t".repeat(36)}wxyz`;

async function readTree(dir) {
  let text = "";
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) text += await fs.readFile(path.join(entry.parentPath || entry.path, entry.name), "latin1").catch(() => "");
  }
  return text;
}

test("accès des membres aux moteurs : migration, clé API à indice, exception par membre, refus et journal", async (t) => {
  const { alex, sam, data } = await startServer(t);
  const initial = (await alex("GET", "/api/admin/settings")).data;
  assert.equal(initial.memberAccess, "subscription", "an install whose members already share keeps sharing");
  assert.deepEqual(initial.apiKey, { configured: false, hint: null });
  assert.equal((await sam("PUT", "/api/admin/settings", { json: { memberAccess: "own" } })).status, 403);

  assert.equal((await alex("PUT", "/api/admin/settings", { json: { memberAccess: "apiKey" } })).status, 400, "no key yet");
  assert.equal((await alex("PUT", "/api/admin/settings", { json: { apiKey: "not-a-key" } })).status, 400);
  const saved = await alex("PUT", "/api/admin/settings", { json: { apiKey: KEY, memberAccess: "apiKey" } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.apiKey, { configured: true, hint: "wxyz" });
  assert.equal(saved.data.memberAccess, "apiKey");
  assert.equal(saved.data.shareSubscriptions, false);
  assert.ok(!JSON.stringify((await alex("GET", "/api/admin/settings")).data).includes(KEY));

  const override = await alex("PUT", "/api/admin/settings", { json: { memberAccessOverride: { profileId: "sam", mode: "subscription" } } });
  assert.deepEqual(override.data.memberAccessOverrides, { sam: "subscription" });
  assert.equal((await alex("PUT", "/api/admin/settings", { json: { memberAccessOverride: { profileId: "alex", mode: "own" } } })).status, 400, "an admin has no override");
  assert.equal((await alex("PUT", "/api/admin/settings", { json: { memberAccessOverride: { profileId: "sam", mode: "root" } } })).status, 400);

  assert.equal((await alex("PUT", "/api/admin/settings", { json: { apiKey: null } })).status, 400, "members still use the key");
  await alex("PUT", "/api/admin/settings", { json: { memberAccess: "own", memberAccessOverride: { profileId: "sam", mode: null } } });
  const cleared = await alex("PUT", "/api/admin/settings", { json: { apiKey: null } });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.data.apiKey, { configured: false, hint: null });
  assert.deepEqual(cleared.data.memberAccessOverrides, {});

  const entries = (await alex("GET", "/api/admin/audit?limit=50")).data.entries.filter((entry) => entry.action === "instance.member-access");
  assert.ok(entries.length >= 3);
  assert.ok(!JSON.stringify(entries).includes(KEY));
  assert.ok(entries.some((entry) => JSON.stringify(entry).includes("wxyz")));

  await alex("PUT", "/api/admin/settings", { json: { apiKey: KEY } });
  assert.ok(!(await readTree(data)).includes(KEY), "the key is sealed at rest");
});
