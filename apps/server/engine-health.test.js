// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentStatus } from "./agent-status.js";
import { AgentCommunicationService } from "./agent-tools.js";
import { EngineHealth, firstErrorLine } from "./engine-health.js";
import { chooseEngine } from "./engine-quota-choice.js";

const CODEX_BROKEN = "file:///usr/lib/node_modules/@openai/codex/bin/codex.js:100\n    throw new Error(\n    ^\n\nError: Missing optional dependency @openai/codex-linux-x64. Reinstall Codex: npm install -g @openai/codex@latest\n    at file:///usr/lib/node_modules/@openai/codex/bin/codex.js:100:11";

test("firstErrorLine picks the error over the stack trace", () => {
  assert.equal(firstErrorLine(CODEX_BROKEN), "Error: Missing optional dependency @openai/codex-linux-x64. Reinstall Codex: npm install -g @openai/codex@latest");
  assert.equal(firstErrorLine("\n\nsomething odd\n"), "something odd");
});

test("EngineHealth caches the check, marks failures and skips engines without a version check", async () => {
  let calls = 0, now = 0;
  const health = new EngineHealth({ commands: { codex: "codex", antigravity: "agy" }, ttlMs: 1000, now: () => now, run: async () => { calls += 1; return { ok: false, error: "Error: broken" }; } });
  assert.deepEqual(await health.check("codex"), { ok: false, error: "Error: broken" });
  await health.check("codex");
  assert.equal(calls, 1);
  now = 2000;
  await health.check("codex");
  assert.equal(calls, 2);
  assert.deepEqual(await health.check("antigravity"), { ok: true });
  health.markFailed("antigravity", "agy exited right after it started");
  assert.deepEqual(await health.check("antigravity"), { ok: false, error: "agy exited right after it started" });
  assert.deepEqual(await health.check("unknown"), { ok: true });
});

test("a preferred engine that does not start is reported even when nobody named it", async () => {
  const probe = (engine) => engine === "codex" ? { exhausted: false, failed: "Error: broken" } : { exhausted: false };
  assert.deepEqual(await chooseEngine({ probe }), { engine: "claude", fallback: { from: "codex", to: "claude", reason: "engine failed to start: Error: broken" } });
  assert.deepEqual(await chooseEngine({ requested: "codex", probe: () => ({ exhausted: false }), skip: { codex: "died" } }), { engine: "claude", fallback: { from: "codex", to: "claude", reason: "engine failed to start: died" } });
});

test("an agent whose CLI died at launch is in error with its first error line", () => {
  const status = agentStatus({ assistant: "codex" }, { launchError: { engine: "codex", message: "Error: broken" } });
  assert.equal(status.state, "error");
  assert.equal(status.detail, "Error: broken");
});

function launcher(dies) {
  const created = [], killed = [], outcomes = new Map();
  const tmux = {
    async create(options) {
      const id = `noyau-${options.assistant}-${created.length}`;
      created.push(options);
      outcomes.set(id, dies.includes(options.assistant) ? { failed: true, error: `Error: ${options.assistant} broken` } : { running: true });
      return { id, name: options.name, assistant: options.assistant, model: options.model, projectId: null, cwd: options.cwd, yolo: true, agentState: "working" };
    },
    launchOutcome: async (id) => outcomes.get(id),
    async kill(id) { killed.push(id); },
  };
  const service = new AgentCommunicationService({ tmux, engineQuota: { probe: () => ({ exhausted: false }), allowed: () => true } });
  return { service, created, killed };
}

test("create: a CLI that dies at launch is replaced on the next engine, and the switch is reported", async () => {
  const { service, created, killed } = launcher(["codex"]);
  const result = await service.create({ name: "Helper", cwd: process.cwd(), prompt: "x", pickByQuota: true });
  assert.deepEqual(created.map((options) => options.assistant), ["codex", "claude"]);
  assert.deepEqual(killed, ["noyau-codex-0"]);
  assert.equal(result.success, true);
  assert.equal(result.agent.assistant, "claude");
  assert.deepEqual(result.engineFallback, { from: "codex", to: "claude", reason: "engine failed to start: Error: codex broken" });
});

test("create: strict or nothing left keeps the failed agent and never reports success", async () => {
  const strict = launcher(["claude"]);
  const kept = await strict.service.create({ name: "A", assistant: "claude", engineStrict: true, cwd: process.cwd(), pickByQuota: true });
  assert.equal(kept.success, false);
  assert.equal(kept.agent.state, "error");
  assert.deepEqual(kept.launchError, { engine: "claude", message: "Error: claude broken" });
  assert.deepEqual(strict.killed, []);
  const all = launcher(["codex", "claude", "antigravity"]);
  const none = await all.service.create({ name: "B", cwd: process.cwd(), pickByQuota: true });
  assert.equal(none.success, false);
  assert.equal(all.created.length, 3);
  assert.equal(all.killed.length, 2);
  assert.equal(none.launchError.engine, "antigravity");
});
