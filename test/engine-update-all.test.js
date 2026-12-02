// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { updateAll, updatePlan } from "../server/engine-update-all.js";

function fakes() {
  const calls = [];
  const engineUpdates = {
    list: () => [
      { engine: "claude", label: "Claude Code", installed: "2.0.1", latest: "2.0.2", available: true, updating: false },
      { engine: "codex", label: "Codex", installed: "0.9.0", latest: "0.9.0", available: false, updating: false },
      { engine: "antigravity", label: "Antigravity", installed: null, latest: null, available: false, updating: false },
    ],
    install: async (id) => { calls.push(id); return { installed: "2.0.2", changed: true }; },
  };
  const providers = {
    list: () => [
      { id: "opencode", label: "OpenCode", installed: true, version: "1.0.0", latest: "1.1.0", available: true, updatable: true },
      { id: "kiro", label: "Kiro", installed: true, version: "0.5.0", latest: null, available: false, updatable: true },
      { id: "grok", label: "Grok", installed: true, version: "1.0.0", latest: "1.2.0", available: true, updatable: true },
      { id: "pi", label: "Pi", installed: false, version: null, latest: "3.0.0", available: false, updatable: true },
      { id: "acp", label: "Agent ACP", custom: true, installed: true },
    ],
    install: async (id) => { calls.push(id); if (id === "grok") throw new Error("Installation de Grok impossible : réseau"); return { version: "1.1.0", changed: true }; },
  };
  return { engineUpdates, providers, calls };
}

test("update plan lists only installed engines that are behind", () => {
  const plan = updatePlan(fakes());
  assert.deepEqual(plan.update.map((item) => item.id), ["claude", "opencode", "grok"]);
  assert.deepEqual(plan.skipped.map((item) => item.id), ["kiro"]);
});

test("update all runs one engine at a time and keeps going after a failure", async () => {
  const context = fakes();
  const result = await updateAll(context);
  assert.deepEqual(context.calls, ["claude", "opencode", "grok"]);
  assert.deepEqual(result.updated.map((item) => [item.id, item.to]), [["claude", "2.0.2"], ["opencode", "1.1.0"]]);
  assert.equal(result.failed[0].id, "grok");
  assert.match(result.failed[0].error, /réseau/);
});
