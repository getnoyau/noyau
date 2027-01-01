// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentCommunicationService } from "../apps/server/agent-tools.js";
import { TmuxController } from "../apps/server/tmux.js";

const CODEX_ONLY = { engines: ["codex"], models: { codex: ["gpt-mini"] } };

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function tmuxWith(store) {
  const service = new TmuxController({ store, workspaceRoot: "/tmp" });
  service.spawned = [];
  service.run = async (args) => { if (["new-session", "respawn-pane"].includes(args[0])) service.spawned.push(args); return { stdout: "" }; };
  service.acceptTrustPrompt = async () => {};
  service.launchWindowMs = 0; // the watch of a launch would keep this file open for 15 s
  service.codexThreadResumable = async () => false;
  service.list = async () => [];
  return service;
}

test("create path: forbidden engine and model refused, no process launched", async () => {
  const tmux = tmuxWith(memoryStore());
  await assert.rejects(tmux.create({ name: "x", assistant: "claude", cwd: "/tmp", restrictions: CODEX_ONLY }), /not allowed/);
  await assert.rejects(tmux.create({ name: "x", assistant: "codex", model: "gpt-max", cwd: "/tmp", restrictions: CODEX_ONLY }), /not allowed/);
  assert.equal(tmux.spawned.length, 0);
  const created = await tmux.create({ name: "x", assistant: "codex", cwd: "/tmp", restrictions: CODEX_ONLY });
  assert.deepEqual(created.restrictions, CODEX_ONLY);
  const args = tmux.spawned[0];
  assert.equal(args[args.indexOf("-m") + 1], "gpt-mini");
});

test("switch path (migrate, PATCH): tmux.create keeps the replaced agent's restriction and refuses the target", async () => {
  const store = memoryStore({ "noyau-a": { name: "a", assistant: "codex", cwd: "/tmp", restrictions: CODEX_ONLY } });
  const tmux = tmuxWith(store);
  await assert.rejects(tmux.create({ name: "a", assistant: "claude", cwd: "/tmp", replaceId: "noyau-a" }), /not allowed/);
  assert.equal(tmux.spawned.length, 0);
  // A request body without a restriction cannot lift it.
  const switched = await tmux.create({ name: "a", assistant: "codex", cwd: "/tmp", replaceId: "noyau-a", restrictions: null });
  assert.deepEqual(switched.restrictions, CODEX_ONLY);
});

test("restart and /fresh path: restartAgent enforces the model, refuses the forbidden engine", async () => {
  const store = memoryStore({ "noyau-a": { assistant: "codex", cwd: "/tmp", model: "gpt-max", restrictions: CODEX_ONLY }, "noyau-b": { assistant: "claude", cwd: "/tmp", restrictions: CODEX_ONLY } });
  const tmux = tmuxWith(store);
  await tmux.restartAgent({ id: "noyau-a", assistant: "codex", model: "gpt-max", cwd: "/tmp", resume: false });
  const args = tmux.spawned[0];
  assert.equal(args[args.indexOf("-m") + 1], "gpt-mini");
  await assert.rejects(tmux.restartAgent({ id: "noyau-b", assistant: "claude", cwd: "/tmp", resume: false }), /not allowed/);
  assert.equal(tmux.spawned.length, 1);
});

function toolsFor(caller) {
  const created = [];
  const store = memoryStore({ "noyau-parent": { assistant: "codex", cwd: "/tmp", profileId: "me", ...caller } });
  const service = new AgentCommunicationService({ store, workspaceRoot: "/tmp", tmux: { create: async (options) => { created.push(options); return { id: "noyau-c", assistant: options.assistant, name: options.name }; }, list: async () => [] } });
  return { service, created };
}

test("agent creation path: the restriction is inherited, the forbidden engine refused", async () => {
  const { service, created } = toolsFor({ restrictions: CODEX_ONLY });
  await assert.rejects(service.create({ name: "x", assistant: "claude", callerSessionId: "noyau-parent" }), /not allowed/);
  await assert.rejects(service.create({ name: "x", assistant: "shell", callerSessionId: "noyau-parent" }), /not allowed/);
  await assert.rejects(service.create({ name: "x", assistant: "codex", model: "gpt-max", callerSessionId: "noyau-parent" }), /not allowed/);
  await service.create({ name: "x", callerSessionId: "noyau-parent" });
  assert.equal(created.length, 1);
  assert.equal(created[0].assistant, "codex");
  assert.equal(created[0].model, "gpt-mini");
  assert.deepEqual(created[0].restrictions, CODEX_ONLY);
});
