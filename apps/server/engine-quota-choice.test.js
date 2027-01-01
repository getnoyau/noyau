// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { chooseEngine } from "./engine-quota-choice.js";

const probeOf = (states) => (engine) => states[engine] || { exhausted: false };

test("given engine exhausted: falls back to the next engine with quota and says so", async () => {
  const choice = await chooseEngine({ requested: "claude", probe: probeOf({ claude: { exhausted: true } }) });
  assert.deepEqual(choice, { engine: "codex", fallback: { from: "claude", to: "codex", reason: "claude quota exhausted" } });
  const funded = await chooseEngine({ requested: "claude", probe: probeOf({ claude: { exhausted: false, accountId: "acct-2" } }) });
  assert.deepEqual(funded, { engine: "claude", accountId: "acct-2" });
});

test("strict keeps the given engine even when exhausted, and never probes", async () => {
  let probed = false;
  const choice = await chooseEngine({ requested: "claude", strict: true, probe: () => { probed = true; return { exhausted: true }; } });
  assert.deepEqual(choice, { engine: "claude" });
  assert.equal(probed, false);
});
