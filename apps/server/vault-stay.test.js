// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { VaultService } from "./vault.js";
import { lockOwned, unlockOwned } from "./vault-stay.js";
import { VaultWaiting } from "./vault-waiting.js";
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

test("the choice is kept for the next unlock, and an edited file cannot make it longer", async (t) => {
  const { vault } = await setup(t, { a: PASSWORD });
  await vault.unlock("a", PASSWORD, { stay: "8h" });
  vault.lock("a");
  assert.equal((await vault.unlock("a", PASSWORD)).stay, "8h");
  vault.lock("a");
  const stored = await vault.read("a");
  await vault.write("a", { ...stored, stayHint: "restart", stay: "restart" });
  assert.equal((await vault.unlock("a", PASSWORD)).stay, "15m");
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

test("a vault without its sealed setting stays closed until opened by name, once", async (t) => {
  const { vault, vaults } = await setup(t, { a: PASSWORD, b: PASSWORD });
  const { apart, isApart, ...stored } = await vault.read("b");
  await vault.write("b", stored);
  assert.deepEqual((await unlockOwned(vault, vaults, "a", PASSWORD)).apart, [{ projectId: "b", name: "B" }]);
  assert.equal(vault.session("b"), null);
  assert.equal((await unlockOwned(vault, vaults, "a", PASSWORD, { include: ["b"] })).opened.length, 1);
  await lockOwned(vault, vaults);
  assert.equal((await unlockOwned(vault, vaults, "a", PASSWORD)).opened.length, 1);
});

test("changing the password keeps a vault apart", async (t) => {
  const { vault, vaults } = await setup(t, { a: PASSWORD, b: PASSWORD });
  const { token } = await vault.unlock("b", PASSWORD);
  await vault.updateStay("b", token, { isApart: true });
  await vault.changePassword("b", token, PASSWORD, PASSWORD);
  vault.lock("b");
  assert.equal((await unlockOwned(vault, vaults, "a", PASSWORD)).opened.length, 0);
});

test("changing the password keeps the choice", async (t) => {
  const { vault } = await setup(t, { a: PASSWORD });
  const { token } = await vault.unlock("a", PASSWORD, { stay: "8h" });
  await vault.changePassword("a", token, PASSWORD, "a-new-password");
  vault.lock("a");
  assert.equal((await vault.unlock("a", "a-new-password")).stay, "8h");
});

test("one unlock opens the vaults with the same password, names the others and leaves the ones set apart", async (t) => {
  const { vault, vaults } = await setup(t);
  const { token } = await vault.unlock("d", PASSWORD);
  await vault.updateStay("d", token, { isApart: true });
  vault.lock("d");
  const reply = await unlockOwned(vault, vaults, "a", PASSWORD);
  assert.deepEqual(reply.opened.map((item) => item.projectId), ["b"]);
  assert.deepEqual(reply.otherPassword, ["C"]);
  assert.deepEqual(reply.apart, [{ projectId: "d", name: "D" }]);
  assert.equal(vault.session("c"), null);
  assert.equal(vault.session("d"), null);
  assert.ok((await vault.entries("b", reply.opened[0].token)));

  const again = await unlockOwned(vault, vaults, "a", PASSWORD, { include: ["d"], stay: "restart", isForAll: true });
  assert.deepEqual(again.opened.map((item) => item.projectId), ["b", "d"]);
  assert.equal(again.opened[0].token, reply.opened[0].token, "a page already reading B stays signed in");
  assert.equal(vault.session("b").stay, "restart");

  assert.deepEqual(await lockOwned(vault, vaults), { ok: true, count: 3 });
  assert.equal(vault.session("a"), null);
});

test("a wrong password opens nothing", async (t) => {
  const { vault, vaults } = await setup(t);
  await assert.rejects(unlockOwned(vault, vaults, "a", "wrong-password"), /Incorrect/);
  for (const { scope } of vaults) assert.equal(vault.session(scope), null);
});

test("each vault opened reports it, so that what waits for it goes on", async (t) => {
  const { vault, vaults } = await setup(t);
  const opened = [];
  vault.onUnlock = (scope) => opened.push(scope);
  await unlockOwned(vault, vaults, "a", PASSWORD);
  assert.deepEqual(opened.sort(), ["a", "b", "d"]);
});

test("one request for all that waits, then each goes on once its vault is open", () => {
  const asked = [];
  const resumed = [];
  const waiting = new VaultWaiting({ ownerOf: () => "owner", ask: (owner, scope) => asked.push(scope), resume: (scope, agents) => resumed.push([scope, agents]) });
  waiting.add("a", { agentId: "one" });
  waiting.add("a", { agentId: "one" });
  waiting.add("b", { agentId: "two" });
  waiting.add("b");
  assert.deepEqual(asked, ["a"]);
  waiting.opened("a");
  waiting.opened("b");
  assert.deepEqual(resumed, [["a", ["one"]], ["b", ["two"]]]);
  waiting.add("a");
  assert.deepEqual(asked, ["a", "a"], "asked again only after an unlock");
});

test("work still waiting is asked again after a few hours, then once a day", () => {
  const clock = { now: 0 };
  let asked = 0;
  const waiting = new VaultWaiting({ ownerOf: () => "owner", ask: () => { asked += 1; }, resume: () => {}, now: () => clock.now });
  const at = (hours) => { clock.now = hours * HOUR; waiting.remind(); return asked; };
  waiting.add("a");
  waiting.add("b");
  assert.deepEqual([at(1), at(4), at(20), at(28), at(29), at(100), at(500)], [1, 2, 2, 3, 3, 3, 3], "the request, two reminders, then quiet");
  waiting.opened("a");
  assert.equal(at(504), 4, "the other vault still waits");
  waiting.opened("b");
  assert.equal(at(600), 4);
});

test("after the last reminder only new work asks again, a day later at the earliest", () => {
  const clock = { now: 0 };
  let asked = 0;
  const waiting = new VaultWaiting({ ownerOf: () => "owner", ask: () => { asked += 1; }, resume: () => {}, now: () => clock.now });
  const at = (hours) => { clock.now = hours * HOUR; waiting.remind(); return asked; };
  waiting.add("a");
  assert.deepEqual([at(4), at(28)], [2, 3]);
  waiting.add("a");
  assert.equal(asked, 3, "not the same day");
  assert.deepEqual([at(51), at(52), at(200)], [3, 4, 4]);
  waiting.add("a");
  assert.equal(asked, 5, "a day has passed already");
});

test("a deleted project and a gone agent stop being asked for", () => {
  const clock = { now: 0 };
  const asked = [];
  const resumed = [];
  const projects = new Set(["a", "b", "c"]);
  const agents = new Set(["one", "two"]);
  const waiting = new VaultWaiting({ ownerOf: () => "owner", ask: (owner, scope) => asked.push(scope), resume: (scope, ids) => resumed.push([scope, ids]), isProject: (scope) => projects.has(scope), isAgent: (id) => agents.has(id), hasWork: () => false, now: () => clock.now });
  waiting.add("a", { agentId: "one" });
  waiting.add("b", { agentId: "two" });
  waiting.add("c", { agentId: "gone" });
  projects.delete("a");
  clock.now = 4 * HOUR;
  waiting.remind();
  assert.deepEqual(asked, ["a", "b"]);
  agents.delete("two");
  clock.now = 40 * HOUR;
  waiting.remind();
  assert.equal(asked.length, 2, "nothing waits any more");
});

test("an unlock stays good when resuming the work throws", async (t) => {
  const { vault } = await setup(t, { a: PASSWORD });
  vault.onUnlock = () => { throw new Error("resume failed"); };
  t.mock.method(console, "warn", () => {});
  const { token } = await vault.unlock("a", PASSWORD);
  await vault.save("a", token, { service: "Made up", values: { password: "made-up-value" } });
  assert.equal((await vault.entries("a", token))[0].service, "Made up");
});

test("an agent of a project without a vault asks the founder for nothing", async (t) => {
  const { vault } = await setup(t, {});
  await assert.rejects(vault.inject("project-none", { entry: "x", name: "password", envKey: "KEY", cwd: "/tmp" }), (error) => error.statusCode === 404 && /no vault yet/.test(error.message));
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
