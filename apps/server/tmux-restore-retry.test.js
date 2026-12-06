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

test("retries stop after the last delay", async () => {
  let calls = 0;
  const fake = { restorePersisted: async () => { calls += 1; return { restored: [], failed: [{ id: "a", error: "gone" }] }; } };
  fake.retryFailedRestores = TmuxController.prototype.retryFailedRestores.bind(fake);
  fake.retryFailedRestores({ delays: [1, 1] });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(calls, 2);
});
