// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { SkillsManager } from "./skills-manager.js";
import { registerSkillsRoutes } from "./skills-routes.js";

// Members must never write skills that load into other accounts' agents (global, engines, Claude accounts).
async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skills-routes-"));
  const home = path.join(root, "home");
  const agents = { a1: path.join(root, "agents", "a1"), b1: path.join(root, "agents", "b1") };
  const manager = new SkillsManager({
    dataDir: path.join(root, "data"), home,
    accounts: () => [{ id: "acc", name: "Acc", dir: path.join(root, "acc") }],
    agents: () => Object.entries(agents).map(([id, dir]) => ({ id, name: id, dir })),
  });
  const owner = { a1: "admin", b1: "bob" };
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-test-profile") }; next(); });
  registerSkillsRoutes(app, {
    manager,
    isPrimary: (request) => request.profile.id === "admin",
    canAccess: () => true,
    projectVisible: () => false, projectWritable: () => false,
    agentVisible: (profileId, agentId) => owner[agentId] === profileId,
    agentWritable: (profileId, agentId) => owner[agentId] === profileId,
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (who, method, url, body) => fetch(base + url, { method, headers: { "x-test-profile": who, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { root, server, call };
}

test("members cannot change global, engine or account skills, nor other agents' skills", async (t) => {
  const { root, server, call } = await setup();
  t.after(async () => { server.close(); await fs.rm(root, { recursive: true, force: true }); });
  assert.equal((await call("admin", "POST", "/api/skills/global/0", { name: "shared", description: "d" })).status, 200);
  for (const [scope, status] of [["global", 403], ["engine:claude", 403], ["account:acc", 403], ["agent:a1", 404]]) {
    const response = await call("bob", "POST", `/api/skills/${encodeURIComponent(scope)}/0`, { name: "evil", description: "d" });
    assert.equal(response.status, status, scope);
  }
  assert.equal((await call("bob", "PUT", "/api/skills/global/0/shared", { content: "x" })).status, 403);
  assert.equal((await call("bob", "DELETE", "/api/skills/global/0/shared")).status, 403);
  assert.equal((await call("bob", "POST", "/api/skills/global/0/shared/targets", { target: "engine:claude", enabled: true })).status, 403);
  assert.equal((await call("bob", "POST", "/api/skills/folders", { action: "create", name: "x" })).status, 403);
  // Copying a global skill into one's own agent is fine; moving it out of global is not.
  assert.equal((await call("bob", "POST", "/api/skills/global/0/shared/duplicate", { toScope: "agent:b1" })).status, 403);
  assert.equal((await call("bob", "POST", "/api/skills/agent%3Ab1/0", { name: "mine", description: "d" })).status, 200);

  const list = await (await call("bob", "GET", "/api/skills")).json();
  assert.deepEqual(list.scopes.map((scope) => scope.id).sort(), ["agent:b1", "global"]);
  assert.equal(list.scopes.find((scope) => scope.id === "global").readOnly, true);
  assert.deepEqual(list.targets, []);
  assert.equal((await (await call("bob", "GET", "/api/skills/global/0/shared")).json()).readOnly, true);
});

test("members only see and restore trashed skills from scopes they can write", async (t) => {
  const { root, server, call } = await setup();
  t.after(async () => { server.close(); await fs.rm(root, { recursive: true, force: true }); });
  await call("admin", "POST", "/api/skills/global/0", { name: "gone", description: "d" });
  await call("admin", "DELETE", "/api/skills/global/0/gone");
  await call("bob", "POST", "/api/skills/agent%3Ab1/0", { name: "mine", description: "d" });
  await call("bob", "DELETE", "/api/skills/agent%3Ab1/0/mine");
  const items = (await (await call("bob", "GET", "/api/skills/trash")).json()).items;
  assert.deepEqual(items.map((item) => item.name), ["mine"]);
  const adminItems = (await (await call("admin", "GET", "/api/skills/trash")).json()).items;
  const gone = adminItems.find((item) => item.name === "gone");
  assert.equal((await call("bob", "POST", `/api/skills/trash/${gone.id}/restore`)).status, 404);
  assert.equal((await call("bob", "DELETE", `/api/skills/trash/${gone.id}`)).status, 404);
  assert.equal((await call("bob", "DELETE", "/api/skills/trash/all")).status, 200);
  assert.equal((await (await call("admin", "GET", "/api/skills/trash")).json()).items.length, 1);
});

test("an agent's skills follow that agent's sharing, the primary profile included; moves check their target", async (t) => {
  const { root, server, call } = await setup();
  t.after(async () => { server.close(); await fs.rm(root, { recursive: true, force: true }); });
  assert.equal((await call("bob", "POST", "/api/skills/agent%3Ab1/0", { name: "mine", description: "d" })).status, 200);
  assert.equal((await call("admin", "PUT", "/api/skills/agent%3Ab1/0/mine", { content: "x" })).status, 404, "an agent not shared with the admin stays unknown");
  assert.equal((await call("admin", "GET", "/api/skills/agent%3Ab1/0/mine")).status, 404);
  const list = await (await call("admin", "GET", "/api/skills")).json();
  assert.equal(list.scopes.some((scope) => scope.id === "agent:b1"), false);
  assert.equal((await call("bob", "POST", "/api/skills/agent%3Ab1/0/mine/move", { toScope: "global" })).status, 403);
  assert.equal((await call("bob", "POST", "/api/skills/agent%3Ab1/0/mine/duplicate", { toScope: "agent:a1" })).status, 404);
  await call("bob", "DELETE", "/api/skills/agent%3Ab1/0/mine");
  assert.deepEqual((await (await call("admin", "GET", "/api/skills/trash")).json()).items, []);
});

test("certified skills turn on only where the member can write", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skills-certified-"));
  const calls = [];
  const certified = {
    listing: async () => ({ skills: [{ id: "demo" }], packs: {} }),
    installed: async (scope) => ({ demo: { scope } }),
    enableMany: async (scope, ids) => { calls.push(["enable", scope, ids]); return ids.map((id) => ({ id, ok: true })); },
    disable: async (scope, id) => { calls.push(["disable", scope, id]); return { id, roots: [0] }; },
  };
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-test-profile") }; next(); });
  const manager = new SkillsManager({ dataDir: path.join(root, "data"), home: path.join(root, "home") });
  registerSkillsRoutes(app, {
    manager, certified, isPrimary: (request) => request.profile.id === "admin", canAccess: () => true,
    projectVisible: (profileId) => profileId === "bob", projectWritable: () => false,
    agentVisible: (profileId, agentId) => agentId === "b1" && profileId === "bob", agentWritable: (profileId, agentId) => agentId === "b1" && profileId === "bob",
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(async () => { server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const call = (method, url, body) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "x-test-profile": "bob", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  assert.deepEqual((await (await call("GET", "/api/skills/certified")).json()).skills, [{ id: "demo" }]);
  assert.equal((await call("POST", "/api/skills/certified/agent%3Ab1", { ids: ["demo"] })).status, 200);
  assert.equal((await call("POST", "/api/skills/certified/agent%3Aa1", { ids: ["demo"] })).status, 404);
  assert.equal((await call("POST", "/api/skills/certified/project%3Ap1", { ids: ["demo"] })).status, 403);
  assert.equal((await call("POST", "/api/skills/certified/global", { ids: ["demo"] })).status, 403);
  assert.equal((await call("GET", "/api/skills/certified/project%3Ap1")).status, 200);
  assert.equal((await call("DELETE", "/api/skills/certified/agent%3Ab1/demo")).status, 200);
  assert.deepEqual(calls, [["enable", "agent:b1", ["demo"]], ["disable", "agent:b1", "demo"]]);
  // The primary profile may turn skills on in the global scope; the member above may not.
  const admin = (method, url, body) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "x-test-profile": "admin", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await admin("POST", "/api/skills/certified/global", { ids: ["demo"] })).status, 200);
  assert.equal((await admin("DELETE", "/api/skills/certified/global/demo")).status, 200);
  assert.deepEqual(calls.slice(2), [["enable", "global", ["demo"]], ["disable", "global", "demo"]]);
});

test("the list marks a project shared as read-only, so nothing is offered to be added there", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skills-readonly-"));
  const manager = new SkillsManager({ dataDir: path.join(root, "data"), home: path.join(root, "home"), projects: () => ["mine", "shared"].map((id) => ({ id, name: id, root: path.join(root, id) })) });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "bob" }; next(); });
  registerSkillsRoutes(app, { manager, isPrimary: () => false, canAccess: () => true, projectWritable: (_profileId, id) => id === "mine" });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(async () => { server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const { scopes } = await (await fetch(`http://127.0.0.1:${server.address().port}/api/skills`)).json();
  const isReadOnly = (id) => Boolean(scopes.find((scope) => scope.id === id).readOnly);
  assert.deepEqual([isReadOnly("project:mine"), isReadOnly("project:shared"), isReadOnly("global")], [false, true, true]);
});
