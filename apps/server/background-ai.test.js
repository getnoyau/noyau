// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { BackgroundAi } from "./background-ai.js";
import { BackgroundTasks, TASK_PAUSED } from "./observability.js";

function setup({ answer, health, hourlyLimit = 3 } = {}) {
  let now = 1_000_000;
  const sent = [];
  const clock = () => now;
  const ai = new BackgroundAi({
    backgroundTasks: new BackgroundTasks({ now: clock, log: {} }),
    now: clock,
    fetchImpl: async (url, options) => {
      if (new URL(url).pathname === "/health") return { ok: true, json: async () => health?.() ?? {} };
      sent.push(options);
      return answer?.() ?? { ok: true };
    },
  });
  return { ai, sent, ask: ai.fetchFor("titles", { label: "Request titles", hourlyLimit }), wait: (ms) => { now += ms; } };
}

test("past its hourly budget a feature stops calling, then resumes by itself", async () => {
  const { ai, ask, sent, wait } = setup({ hourlyLimit: 2 });
  await ask("http://proxy");
  await ask("http://proxy");
  assert.deepEqual(ai.overLimit(), []);
  await assert.rejects(ask("http://proxy"), { code: TASK_PAUSED });
  assert.equal(sent.length, 2);
  assert.deepEqual(ai.overLimit(), [{ name: "titles", label: "Request titles", hourlyLimit: 2 }]);
  wait(3600_001);
  await ask("http://proxy");
  assert.equal(sent.length, 3);
  assert.deepEqual(ai.overLimit(), []);
});
