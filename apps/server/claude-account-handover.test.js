// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeAccountHandover } from "./claude-account-handover.js";

const args = { id: "agent", session: { assistant: "claude" }, metadata: {}, targetAccountId: "second" };
const service = (overrides = {}) => new ClaudeAccountHandover({ connected: async () => true, blocker: async () => null, prepare: async () => ({ history: true, prompt: "contexte conservé" }), spawn: async (value) => value, ...overrides });

test("forwards the source handover to the selected account", async () => {
  const result = await service().switch(args);
  assert.equal(result.targetAccountId, "second");
  assert.equal(result.prompt, "contexte conservé");
});

test("refuses disconnected accounts, busy agents and missing history without spawning", async () => {
  let spawned = false;
  const spawn = async () => { spawned = true; };
  for (const override of [{ connected: async () => false }, { blocker: async () => "Agent occupé." }, { prepare: async () => ({ history: false, prompt: "fallback" }) }]) {
    await assert.rejects(service({ ...override, spawn }).switch(args));
    assert.equal(spawned, false);
  }
});

test("checks the agent again after preparing context and rejects simultaneous switches", async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  let blocks = 0, spawned = false;
  const instance = service({ blocker: async () => ++blocks === 1 ? null : "Agent occupé.", prepare: async () => { await waiting; return { history: true, prompt: "test" }; }, spawn: async () => { spawned = true; } });
  const first = instance.switch(args);
  await assert.rejects(instance.switch(args), /An account switch is already in progress/);
  release();
  await assert.rejects(first, /Agent occupé/);
  assert.equal(spawned, false);
});

test("automatic switch rechecks its extra safety guard after preparing history", async () => {
  let calls = 0, spawned = false;
  const instance = service({ spawn: async () => { spawned = true; } });
  await assert.rejects(instance.switch({ ...args, extraBlocker: async () => ++calls === 1 ? null : "Utilisateur revenu." }), /Utilisateur revenu/);
  assert.equal(spawned, false);
});
