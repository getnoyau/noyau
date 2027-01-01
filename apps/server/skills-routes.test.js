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
