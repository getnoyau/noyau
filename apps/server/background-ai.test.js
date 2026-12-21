// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { BackgroundAi } from "./background-ai.js";
import { BackgroundTasks, TASK_PAUSED } from "./observability.js";
import { finishedTodos } from "./todo-autoclose.js";
import { summarizeRequestPrompt } from "./prompt-recap.js";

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

test("background calls ask for the small model and say who they are", async () => {
  const { ask, sent } = setup();
  await ask("http://proxy", { method: "POST", headers: { "content-type": "application/json" } });
  assert.deepEqual(sent[0].headers, { "content-type": "application/json", "x-llm-tier": "mini", "x-llm-client": "noyau/titles" });
});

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

test("a failing proxy is asked less and less often, never in a loop", async () => {
  const { ask, sent, wait } = setup({ answer: () => ({ ok: false, status: 503 }), hourlyLimit: 100 });
  for (let second = 0; second < 1800; second += 1) {
    await ask("http://proxy").catch(() => {});
    wait(1000);
  }
  assert.ok(sent.length <= 5, `${sent.length} calls in 30 minutes`);
});

test("a feature held back keeps its answer without AI", async () => {
  const { ask, sent } = setup({ hourlyLimit: 0 });
  const recap = await summarizeRequestPrompt({ text: "Corrige la page des tarifs du site", fetchImpl: ask });
  assert.equal(recap.ai, false);
  assert.ok(recap.title);
  assert.deepEqual(await finishedTodos({ todos: [{ id: "a", text: "x" }], reply: "Done", fetchImpl: ask }).catch(() => []), []);
  assert.equal(sent.length, 0);
});

test("no call when only the slow local model would answer, and it resumes once Claude is back", async () => {
  let claude = { id: "claude", available: true, requestsLastHour: 60, hourlyLimit: 60 };
  const { ai, ask, sent } = setup({ health: () => ({ backends: [claude, { id: "local", available: true }] }) });
  await assert.rejects(ask("http://proxy/v1/chat/completions"), { code: TASK_PAUSED });
  claude = { id: "claude", available: false, requestsLastHour: 2, hourlyLimit: 60 };
  await assert.rejects(ask("http://proxy/v1/chat/completions"), { code: TASK_PAUSED });
  assert.equal(sent.length, 0);
  assert.deepEqual(ai.overLimit(), [], "the feature's own budget is untouched");
  claude = { id: "claude", available: true, requestsLastHour: 59, hourlyLimit: 60 };
  await ask("http://proxy/v1/chat/completions");
  assert.equal(sent.length, 1);
});

test("a proxy with only a local model, or without a health report, is still used", async () => {
  const localOnly = setup({ health: () => ({ backends: [{ id: "local", available: true }] }) });
  await localOnly.ask("http://proxy");
  assert.equal(localOnly.sent.length, 1);
  const silent = setup({ health: () => { throw new Error("404"); } });
  await silent.ask("http://proxy");
  assert.equal(silent.sent.length, 1);
});
