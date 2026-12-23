// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { CAPACITY_ERROR, CodexCapacityRetry, codexQuotaAvailable } from "./codex-capacity-retry.js";

test("capacity retry only submits Codex with quota remaining", async () => {
  assert.match("Selected model is at capacity. Please try a different model.", CAPACITY_ERROR);
  assert.equal(codexQuotaAvailable({ windows: [{ remainingPercent: 0 }] }), false);
  const submitted = [];
  const tmux = {
    list: async () => [{ id: "codex", assistant: "codex", managed: true }, { id: "claude", assistant: "claude", managed: true }],
    capture: async () => "Selected model is at capacity. Please try a different model.",
    submit: async (id, value) => submitted.push([id, value]),
  };
  const providerState = { get: () => ({ windows: [{ remainingPercent: 20 }] }) };
  const retry = new CodexCapacityRetry({ tmux, providerState, now: () => 100_000 });
  assert.equal(await retry.check(), 1);
  assert.deepEqual(submitted, [["codex", "continue"]]);
  assert.equal(await retry.check(), 0);
});

test("an agent whose retry is held does not delay the others and gets a single one", async () => {
  const submitted = [];
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const tmux = {
    list: async () => ["covered", "gone", "free"].map((id) => ({ id, assistant: "codex", managed: true })),
    capture: async () => "Selected model is at capacity. Please try a different model.",
    submit: async (id) => { submitted.push(id); if (id === "covered") await held; if (id === "gone") throw new Error("Session not found."); },
  };
  let clock = 100_000;
  const retry = new CodexCapacityRetry({ tmux, providerState: { get: () => ({ windows: [{ remainingPercent: 20 }] }) }, now: () => clock });
  assert.equal(await retry.check(), 3);
  assert.deepEqual(submitted, ["covered", "gone", "free"]);
  clock += 100_000;
  assert.equal(await retry.check(), 2);
  assert.deepEqual(submitted.slice(3), ["gone", "free"]);
  release();
  await new Promise((resolve) => { setImmediate(resolve); });
  clock += 100_000;
  assert.equal(await retry.check(), 3);
});

test("capacity retry stays idle at zero quota", async () => {
  let listed = false;
  const retry = new CodexCapacityRetry({ tmux: { list: async () => { listed = true; return []; } }, providerState: { get: () => ({ windows: [{ remainingPercent: 0 }] }) } });
  assert.equal(await retry.check(), 0);
  assert.equal(listed, false);
});
