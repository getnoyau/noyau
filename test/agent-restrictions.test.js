// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { allowedLevels, assertDesignAllowed, assertEngineAllowed, closestLevel, engineAllowed, launchPlan, normalizeRestrictions, RestrictionError, resolveModel } from "../apps/server/agent-restrictions.js";
import { AgentCommunicationService } from "../apps/server/agent-tools.js";
import { AutonomousAgents } from "../apps/server/autonomous-agents.js";
import { TmuxController } from "../apps/server/tmux.js";
import { newAutonomy } from "../apps/server/autonomy.js";

const CODEX_ONLY = { engines: ["codex"], models: { codex: ["gpt-mini"] } };
const CLAUDE_HAIKU = { engines: ["claude"], models: { claude: ["haiku"] } };

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function tmuxWith(store) {
  const service = new TmuxController({ store, workspaceRoot: "/tmp" });
  service.spawned = [];
  service.run = async (args) => { if (["new-session", "respawn-pane"].includes(args[0])) service.spawned.push(args); return { stdout: "" }; };
  service.acceptTrustPrompt = async () => {};
  service.codexThreadResumable = async () => false;
  service.list = async () => [];
  return service;
}

test("normalization: empty list refused, unknown engine refused, absence = no restriction", () => {
  assert.equal(normalizeRestrictions(null), null);
  assert.throws(() => normalizeRestrictions({ engines: [] }), /at least one engine/);
  assert.throws(() => normalizeRestrictions({ engines: ["gpt"] }), /Unknown/);
  assert.throws(() => normalizeRestrictions({ engines: ["codex"], models: { codex: ["a b"] } }), /Invalid/);
  assert.deepEqual(normalizeRestrictions({ engines: ["codex", "codex"], models: { codex: ["m"], claude: ["x"] } }), { engines: ["codex"], models: { codex: ["m"] } });
});

test("Claude Design counts as Claude, a terminal is not an engine", () => {
  assert.equal(engineAllowed(CODEX_ONLY, "claude-design"), false);
  assert.equal(engineAllowed(CLAUDE_HAIKU, "claude-design"), true);
  assert.equal(engineAllowed(CODEX_ONLY, "shell"), false);
  assert.equal(engineAllowed(null, "claude"), true);
});

test("model: short and full names are equivalent; without a model the CLI does not pick its default", () => {
  assert.equal(resolveModel(CODEX_ONLY, "codex", null), "gpt-mini");
  assert.equal(resolveModel(CODEX_ONLY, "codex", "gpt-max"), "gpt-mini");
  assert.throws(() => resolveModel(CODEX_ONLY, "codex", "gpt-max", { strict: true }), RestrictionError);
  assert.equal(resolveModel(CLAUDE_HAIKU, "claude", "claude-haiku-5-5"), "haiku");
  assert.equal(resolveModel({ engines: ["claude"], models: { claude: ["claude-sonnet-5-5"] } }, "claude", "sonnet"), "claude-sonnet-5-5");
  assert.equal(resolveModel(null, "claude", null), null);
});

test("slider notches: only those whose model is allowed", () => {
  assert.deepEqual(allowedLevels(CLAUDE_HAIKU, "claude"), ["eco"]);
  assert.deepEqual(allowedLevels({ engines: ["claude"], models: { claude: ["haiku", "opus"] } }, "claude"), ["eco", "max"]);
  assert.deepEqual(allowedLevels(CODEX_ONLY, "codex"), ["eco", "normal", "max"]);
  assert.equal(closestLevel(CLAUDE_HAIKU, "claude", "max"), "eco");
});

test("slider path: refuses a forbidden notch and only exposes the allowed ones", async () => {
  const store = memoryStore({ "noyau-a": { assistant: "claude", projectId: "p", restrictions: CLAUDE_HAIKU, autonomy: newAutonomy({ level: "eco" }) } });
  const service = new AutonomousAgents({ store, tmux: { list: async () => [], restartAgent: async () => {} }, log: {} });
  await assert.rejects(service.update("noyau-a", { level: "max" }), /not allowed/);
  assert.deepEqual(service.view("noyau-a").allowedLevels, ["eco"]);
});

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

test("keep-alive and boot restore path: restoreOne applies the same rule", async () => {
  const store = memoryStore({
    "noyau-ok": { assistant: "claude", cwd: "/tmp", autoRestore: true, restrictions: CLAUDE_HAIKU, autonomy: newAutonomy({ level: "max" }) },
    "noyau-ko": { assistant: "claude", cwd: "/tmp", autoRestore: true, restrictions: CODEX_ONLY },
  });
  const tmux = tmuxWith(store);
  tmux.list = async () => [];
  const { restored, failed } = await tmux.restorePersisted();
  assert.deepEqual(restored, ["noyau-ok"]);
  assert.equal(failed[0].id, "noyau-ko");
  assert.match(failed[0].error, /not allowed/);
  const args = tmux.spawned[0];
  assert.equal(args[args.indexOf("--model") + 1], "haiku");
  assert.match(store.get("noyau-ko").restoreError, /not allowed/);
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

test("agent created by a mission: attached to its cap; without restriction, nothing changes", async () => {
  const mission = toolsFor({ autonomy: newAutonomy({ mission: { text: "M" } }) });
  await mission.service.create({ name: "x", assistant: "codex", callerSessionId: "noyau-parent" });
  assert.equal(mission.created[0].missionParent, "noyau-parent");
  const plain = toolsFor({});
  await plain.service.create({ name: "x", assistant: "claude", model: "opus", callerSessionId: "noyau-parent" });
  assert.equal(plain.created[0].assistant, "claude");
  assert.equal(plain.created[0].model, "opus");
  assert.equal(plain.created[0].restrictions, undefined);
});

test("changing the restriction: forbidden current engine refused, changed model restarted once idle", async () => {
  const store = memoryStore({ "noyau-a": { assistant: "claude", cwd: "/tmp", autonomy: newAutonomy({ level: "max" }) } });
  const restarted = [];
  let busy = true;
  const service = new AutonomousAgents({ store, log: {}, agentBusy: async () => busy, tmux: { list: async () => [{ id: "noyau-a" }], restartAgent: async (options) => { restarted.push(options); } } });
  await assert.rejects(service.setRestrictions("noyau-a", CODEX_ONLY), /Switch the agent first/);
  await service.setRestrictions("noyau-a", CLAUDE_HAIKU);
  assert.equal(store.get("noyau-a").autonomy.level, "eco");
  assert.equal(store.get("noyau-a").restrictionRestartPending, true);
  await service.running;
  assert.equal(restarted.filter(Boolean).length, 0, "turn running: no restart");
  busy = false;
  await service.tick();
  assert.equal(store.get("noyau-a").restrictionRestartPending, false);
  assert.ok(restarted.length >= 1);
  await service.setRestrictions("noyau-a", null);
  assert.equal(store.get("noyau-a").restrictions, undefined);
});

test("launchPlan: autonomy off, the model stays restricted", () => {
  const plan = launchPlan({ assistant: "claude", model: "opus", autonomy: { enabled: false, level: "max" }, restrictions: CLAUDE_HAIKU });
  assert.equal(plan.model, "haiku");
  assert.doesNotThrow(() => assertEngineAllowed(null, "codex"));
});

test("Claude Design path: forbidden without Claude, and if Claude models are limited", () => {
  assert.throws(() => assertDesignAllowed(CODEX_ONLY), /not allowed/);
  assert.throws(() => assertDesignAllowed(CLAUDE_HAIKU), /restricted/);
  assert.doesNotThrow(() => assertDesignAllowed({ engines: ["claude"], models: {} }));
  assert.doesNotThrow(() => assertDesignAllowed(null));
});
