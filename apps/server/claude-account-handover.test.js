// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeAccountHandover } from "./claude-account-handover.js";

const args = { id: "agent", session: { assistant: "claude" }, metadata: {}, targetAccountId: "second" };
const service = (overrides = {}) => new ClaudeAccountHandover({ connected: async () => true, blocker: async () => null, prepare: async () => ({ history: true, prompt: "contexte conservé" }), spawn: async (value) => value, ...overrides });

test("refuses disconnected accounts, busy agents and missing history without spawning", async () => {
  let spawned = false;
  const spawn = async () => { spawned = true; };
  for (const override of [{ connected: async () => false }, { blocker: async () => "Agent occupé." }, { prepare: async () => ({ history: false, prompt: "fallback" }) }]) {
    await assert.rejects(service({ ...override, spawn }).switch(args));
    assert.equal(spawned, false);
  }
});
