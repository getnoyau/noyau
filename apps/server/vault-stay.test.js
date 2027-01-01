// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { VaultService } from "./vault.js";
import { unlockOwned } from "./vault-stay.js";
import { vaultRoutes } from "./routes/vault.js";

const PASSWORD = "made-up-password";
const kdf = { N: 2 ** 10, r: 8, p: 1 };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

async function setup(t, passwords = { a: PASSWORD, b: PASSWORD, c: "another-password", d: PASSWORD }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-stay-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-01-01T00:00:00Z") };
  const vault = new VaultService({ dataDir, kdf, now: () => clock.now });
  for (const [scope, password] of Object.entries(passwords)) {
    await vault.setup(scope, password);
    vault.lock(scope);
  }
  const vaults = Object.keys(passwords).map((scope) => ({ scope, projectId: scope, name: scope.toUpperCase() }));
  return { vault, vaults, clock, dataDir };
}

test("15 minutes counts from the last use, 8 hours from the unlock, restart never ends", async (t) => {
  const { vault, clock } = await setup(t, { a: PASSWORD, b: PASSWORD, c: PASSWORD });
  const { token } = await vault.unlock("a", PASSWORD);
  await vault.unlock("b", PASSWORD, { stay: "8h" });
  await vault.unlock("c", PASSWORD, { stay: "restart" });
  clock.now += 14 * MINUTE;
  vault.requireUi("a", token);
  clock.now += 14 * MINUTE;
  assert.ok(vault.session("a"), "used 14 minutes ago");
  clock.now += 2 * MINUTE;
  assert.equal(vault.session("a"), null);
  assert.ok(vault.session("b"));
  clock.now += 8 * HOUR;
  assert.equal(vault.session("b"), null);
  clock.now += 90 * 24 * HOUR;
  assert.ok(vault.session("c"));
  assert.equal((await vault.status("c")).openUntil, null);
});

test("a vault set apart stays closed when the file no longer says so", async (t) => {
  const { vault, vaults } = await setup(t, { a: PASSWORD, b: PASSWORD });
  const { token } = await vault.unlock("b", PASSWORD);
  await vault.updateStay("b", token, { isApart: true });
  vault.lock("b");
  const { isApart, ...stored } = await vault.read("b");
  assert.equal(isApart, true);
  await vault.write("b", stored);
  const reply = await unlockOwned(vault, vaults, "a", PASSWORD);
  assert.deepEqual(reply.apart, [{ projectId: "b", name: "B", wasUnmarked: true }]);
  assert.equal(vault.session("b"), null);
  assert.equal((await vault.read("b")).isApart, true, "offered again");
  assert.equal((await unlockOwned(vault, vaults, "a", PASSWORD, { include: ["b"] })).opened.length, 1);
});

test("a wrong password opens nothing", async (t) => {
  const { vault, vaults } = await setup(t);
  await assert.rejects(unlockOwned(vault, vaults, "a", "wrong-password"), /Incorrect/);
  for (const { scope } of vaults) assert.equal(vault.session(scope), null);
});

test("an agent's own token neither unlocks, locks nor chooses the duration", async (t) => {
  const { vault } = await setup(t, { "project-p": PASSWORD });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "me" }; request.agentSessionId = request.headers["x-agent"]; next(); });
  app.use(vaultRoutes({ vault, ownerAccess: { requireOwner: () => "p", ownedProjects: () => [{ id: "p", name: "P" }] } }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => { server.once("listening", resolve); });
  const post = (route, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/p/vault/${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ password: PASSWORD, stay: "restart" }) });
  for (const route of ["unlock", "lock", "stay", "setup"]) assert.equal((await post(route, { "x-agent": "agent-1" })).status, 403, route);
  assert.equal(vault.session("project-p"), null);
  assert.equal((await post("unlock")).status, 200);
  assert.equal(vault.session("project-p").stay, "restart");
  assert.equal((await post("lock")).status, 200);
  assert.equal(vault.session("project-p"), null);
});
