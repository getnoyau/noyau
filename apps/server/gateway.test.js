// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayKeyService, GatewayProviderService } from "./gateway-store.js";

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-gw-unit-"));
const people = { atlas: { role: "admin" }, orbit: { role: "user" } };
const profiles = { get: (id) => people[id] || null, isActive: (id) => Boolean(people[id] && !people[id].disabled), isAdmin: (id) => people[id]?.role === "admin" };

test("keys: ny_ prefix, shown once, hashed at rest, expiry and account state enforced", async () => {
  const dir = await tempDir();
  let clock = Date.parse("2026-11-27T10:00:00Z");
  const keys = new GatewayKeyService({ dir, profiles, now: () => clock });
  await keys.load();
  const created = await keys.create("orbit", { name: "  OpenCode \n portable ", days: 7 });
  assert.match(created.key, /^ny_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);
  assert.equal(created.name, "OpenCode portable");
  const stored = await fs.readFile(path.join(dir, "keys.json"), "utf8");
  assert.ok(!stored.includes(created.key.slice("ny_".length + 17)), "secret not stored"); // the base64url secret may contain "_"
  assert.deepEqual(keys.authenticate(created.key), { keyId: created.id, profileId: "orbit", name: "OpenCode portable" });
  assert.equal(keys.list("orbit")[0].key, undefined);
  clock += 8 * 86_400_000;
  assert.equal(keys.authenticate(created.key), null, "expired");
  const fresh = await keys.create("orbit", { name: "Aider", expiresAt: new Date(clock + 2 * 86_400_000).toISOString() });
  people.orbit.disabled = true;
  assert.equal(keys.authenticate(fresh.key), null, "disabled account");
  people.orbit.disabled = false;
  await assert.rejects(keys.create("orbit", { name: "x", days: 12 }), /duration/);
  await assert.rejects(keys.create("orbit", { name: "x", expiresAt: "2001-01-01" }), /expiration/);
  assert.equal(await keys.revoke("atlas", fresh.id), false, "not someone else's key");
  assert.equal(await keys.revoke("orbit", fresh.id), true);
  assert.equal(keys.authenticate(fresh.key), null);
  await keys.create("orbit", { name: "y" });
  assert.equal(await keys.revokeProfile("orbit"), 2);
});

test("providers: the saved key stays with its host, in a saved change as in a draft test", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const seen = [];
  const fetchFn = async (url, { headers = {} } = {}) => { seen.push([new URL(url).host, JSON.stringify(headers)]); return new Response(JSON.stringify({ data: [{ id: "qwen" }] }), { status: 200 }); };
  const providers = new GatewayProviderService({ dir, fetchFn });
  await providers.load();
  const { id } = await providers.create({ name: "Orbit", kind: "openai", baseUrl: "https://orbit.example.com/v1", apiKey: "sk-orbit-secret-value", models: ["qwen"] });
  assert.equal((await providers.test({ id, baseUrl: "https://orbit.example.com/v2" })).ok, true);
  assert.ok(seen.at(-1)[1].includes("sk-orbit-secret-value"));
  assert.equal((await providers.test({ id, baseUrl: "https://elsewhere.example.com/v1" })).ok, true);
  assert.equal(seen.at(-1)[0], "elsewhere.example.com");
  assert.ok(!seen.at(-1)[1].includes("sk-orbit-secret-value"));
  assert.equal(providers.view(providers.get(id)).hasApiKey, true, "a test changes nothing");
  assert.equal((await providers.update(id, { baseUrl: "https://orbit.example.com/v2" })).hasApiKey, true);
  assert.equal((await providers.update(id, { baseUrl: "https://elsewhere.example.com/v1" })).hasApiKey, false);
  assert.equal((await providers.update(id, { baseUrl: "https://orbit.example.com/v1", apiKey: "sk-new" })).hasApiKey, true);
});
