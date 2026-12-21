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

test("a recovery with failures schedules one retry series, replacing the previous one", async () => {
  const outcomes = [{ restored: [], failed: [{ id: "a", error: "gone" }] }, { restored: [], failed: [{ id: "a", error: "gone" }] }, { restored: ["a"], failed: [] }];
  const controller = new TmuxController({ store: {}, workspaceRoot: "/" });
  let calls = 0;
  controller.restorePersisted = async () => { calls += 1; return outcomes.shift(); };
  const schedule = controller.retryFailedRestores;
  controller.retryFailedRestores = (options) => schedule.call(controller, { delays: [20], ...options });
  const release = hold();
  const retried = [];
  await controller.restoreAndRetry({ onRetry: () => assert.fail("replaced series must not run") });
  assert.equal((await controller.restoreAndRetry({ onRetry: (result) => retried.push(result) })).failed.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  release();
  assert.deepEqual(retried, [{ restored: ["a"], failed: [] }]);
  assert.equal(calls, 3);
});

test("retries stop after the last delay", async () => {
  let calls = 0;
  const fake = { restorePersisted: async () => { calls += 1; return { restored: [], failed: [{ id: "a", error: "gone" }] }; } };
  fake.retryFailedRestores = TmuxController.prototype.retryFailedRestores.bind(fake);
  fake.retryFailedRestores({ delays: [1, 1] });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(calls, 2);
});

test("a standby machine schedules no retry, and cancelling stops a series even during an attempt", async () => {
  const controller = new TmuxController({ store: {}, workspaceRoot: "/" });
  let calls = 0;
  controller.restorePersisted = async () => { calls += 1; return { restored: [], failed: [{ id: "a", error: "gone" }] }; };
  const release = hold();
  await controller.restoreAndRetry({ retry: false });
  assert.ok(!controller.restoreRetryTimer);
  controller.retryFailedRestores({ delays: [10] });
  controller.cancelRestoreRetry();
  // Cancelled while an attempt runs: the series ends with it.
  controller.retryFailedRestores({ delays: [1, 1, 1], onResult: () => controller.cancelRestoreRetry() });
  await new Promise((resolve) => setTimeout(resolve, 60));
  release();
  assert.equal(calls, 2);
});
