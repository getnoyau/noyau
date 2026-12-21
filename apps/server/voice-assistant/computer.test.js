// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { VoiceAssistant } from "./loop.js";
import { loadGroups } from "./registry.js";

const groups = await loadGroups();
const known = { agents: [], projects: [], pages: [] };
const run = (reply, status) => new VoiceAssistant({ complete: async () => JSON.stringify(reply), groups, data: {}, deps: { computer: { status: () => status } }, now: () => new Date("2026-12-21T10:00:00") }).run("x", { known });

test("a computer goal becomes one card, supervised by default", async () => {
  const result = await run({ tool: "computer", args: { goal: "turn on dark mode" } }, { available: true, enabled: true });
  assert.equal(result.propose.kind, "computer-task");
  assert.deepEqual(result.propose.values, { goal: "turn on dark mode", mode: "supervised", needsEnable: "" });
});

test("the card says computer control must be turned on, and keeps a valid chosen mode only", async () => {
  const off = await run({ tool: "computer", args: { goal: "open the mail app", mode: "autonomous" } }, { available: true, enabled: false });
  assert.equal(off.propose.values.needsEnable, "1");
  assert.equal(off.propose.values.mode, "autonomous");
  assert.equal((await run({ tool: "computer", args: { goal: "x y", mode: "reckless" } }, { available: true, enabled: true })).propose.values.mode, "supervised");
});

test("when this computer cannot be controlled the card is blocked with the reason", async () => {
  const result = await run({ tool: "computer", args: { goal: "turn on dark mode" } }, { available: false, enabled: false, message: "No display is available." });
  assert.equal(result.propose.values.blocked, "No display is available.");
});
