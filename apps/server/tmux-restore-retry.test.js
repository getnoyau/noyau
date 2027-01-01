// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { TmuxController } from "./tmux.js";

// The retry timers are unref'd (they must not hold the server open): keep the loop alive meanwhile.
const hold = () => { const timer = setInterval(() => {}, 1000); return () => clearInterval(timer); };

test("failed boot restores are retried until they succeed", async () => {
  const outcomes = [{ restored: [], failed: [{ id: "a", error: "tmux not ready" }] }, { restored: ["a"], failed: [] }];
  const fake = { restorePersisted: async () => outcomes.shift() };
  fake.retryFailedRestores = TmuxController.prototype.retryFailedRestores.bind(fake);
  const results = [];
  const release = hold();
  await new Promise((resolve) => fake.retryFailedRestores({ delays: [5, 5, 5], onResult: (result) => { results.push(result); if (!result.failed.length) resolve(); } }));
  release();
  assert.deepEqual(results.map(({ restored }) => restored), [[], ["a"]]);
});
