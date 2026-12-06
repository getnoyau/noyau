// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPersonalCoreAgents, personalCoreFolder, pickPersonalEngine, profilesMissingPersonalCore } from "./personal-core-agent.js";

const memoryStore = (sessions = {}) => ({
  all: () => sessions,
  get: (id) => sessions[id],
  set: async (id, value) => { sessions[id] = value; },
});

test("only active non-admin members without a personal core need one", () => {
  const profiles = [{ id: "admin" }, { id: "anna" }, { id: "ben" }, { id: "off", disabled: true }, { id: "wait", pending: true }];
  const sessions = { "noyau-x": { profileId: "ben", core: true, corePersonal: true } };
  const missing = profilesMissingPersonalCore({ profiles, sessions, isAdmin: (id) => id === "admin" });
  assert.deepEqual(missing.map((profile) => profile.id), ["anna"]);
});

test("the engine follows install, admin switch and member limits", () => {
  const installed = { claude: true, codex: true, antigravity: false };
  assert.equal(pickPersonalEngine("anna", { installed, enabled: () => true, allowed: () => true }), "claude");
  assert.equal(pickPersonalEngine("anna", { installed, enabled: (id) => id !== "claude", allowed: () => true }), "codex");
  assert.equal(pickPersonalEngine("anna", { installed, enabled: () => true, allowed: (_, id) => id === "antigravity" }), null);
});

test("creates one pinned Noyau agent per member in their own folder, once", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "personal-core-"));
  const sessions = {};
  const store = memoryStore(sessions);
  const calls = [];
  const create = async (options) => {
    calls.push(options);
    const id = `noyau-agent-${calls.length}`;
    sessions[id] = { name: options.name, profileId: options.profileId, cwd: options.cwd };
    return { id };
  };
  const service = createPersonalCoreAgents({
    dataDir, scripts: "/srv/noyau/scripts", store,
    profiles: () => [{ id: "admin" }, { id: "anna" }],
    isAdmin: (id) => id === "admin",
    installed: { claude: true }, enabled: () => true, allowed: () => true,
    permissionMode: () => "auto", create,
  });
  await Promise.all([service.ensureAll(), service.ensureFor("anna"), service.ensureFor("anna")]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].profileId, "anna");
  assert.equal(calls[0].permissionMode, "auto");
  assert.equal(calls[0].cwd, personalCoreFolder(dataDir, "anna"));
  assert.match(await fs.readFile(path.join(calls[0].cwd, "CLAUDE.md"), "utf8"), /noyau-todo\.mjs/);
  assert.deepEqual({ ...sessions["noyau-agent-1"], cwd: undefined }, { name: "Noyau", profileId: "anna", cwd: undefined, core: true, corePersonal: true, autoRestore: true });
  assert.equal(await service.ensureFor("anna"), null);
  assert.equal(await service.ensureFor("admin"), null);
  assert.equal(calls.length, 1);
});
