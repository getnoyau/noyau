// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { UsageWatch, likelyCause, quotaWindows } from "./usage-watch.js";

const MINUTE = 60_000;

function setup({ health = {}, usage = null, overLimit = [] } = {}) {
  let now = 10_000_000;
  const told = [];
  const state = { short: 80, week: 80 };
  const watch = new UsageWatch({
    engines: () => [{ key: "codex", engine: "codex", label: "Codex", quota: { windows: [{ windowMinutes: 300, remainingPercent: state.short }, { windowMinutes: 10080, remainingPercent: state.week, resetsAt: state.weekReset, observedAt: state.weekObserved }] } }],
    quotaStats: { query: async () => usage },
    overLimit: () => overLimit,
    proxyUrl: "http://127.0.0.1:3001/v1/chat/completions",
    fetchImpl: async (url) => { assert.equal(String(url), "http://127.0.0.1:3001/health"); return { ok: true, json: async () => health }; },
    notify: async (entry) => told.push(entry),
    now: () => now,
  });
  const step = async (minutes, next = {}) => { now += minutes * MINUTE; Object.assign(state, next); await watch.tick(); };
  return { told, step, ago: (minutes) => new Date(now - minutes * MINUTE).toISOString() };
}

test("a quota that falls too fast is told once, with what spends it", async () => {
  const { told, step } = setup({ health: { callersLastHour: { "noyau/titles": 90, other: 3 }, backends: [{ id: "codex", requestsLastHour: 300 }] } });
  await step(0);
  await step(5, { short: 65 });
  assert.equal(told.length, 0);
  await step(5, { short: 45 });
  await step(1, { short: 40 });
  assert.equal(told.length, 1);
  assert.match(told[0].title, /^Codex is being used unusually fast$/);
  assert.match(told[0].body, /^35 % of the 5-hour quota went in 10 min, 45 % left\. 300 background calls .* 90 of them from noyau\/titles\.$/);
});

test("steady work and a renewed quota raise nothing", async () => {
  const { told, step } = setup();
  for (let short = 80; short >= 10; short -= 5) await step(5, { short });
  await step(5, { short: 100 });
  await step(5, { short: 90 });
  assert.equal(told.length, 0);
});

test("a weekly quota that drops by eight points in half an hour is told", async () => {
  const { told, step } = setup();
  await step(0);
  await step(20, { week: 71 });
  assert.match(told[0].body, /^9 % of the weekly quota went in 20 min, 71 % left\./);
});

const RESET = "2026-12-26T22:22:13.000Z";
const RESET_JITTERED = "2026-12-26T22:22:14.000Z";
const NEXT_RESET = "2027-01-02T22:22:13.000Z";

test("a weekly reading that rises with the same reset is a correction: the next fall is not a drop", async () => {
  const { told, step } = setup();
  await step(0, { week: 38, weekReset: RESET });
  await step(1, { week: 57, weekReset: RESET_JITTERED });
  await step(1, { week: 38, weekReset: RESET });
  assert.equal(told.length, 0);
});

test("a correction keeps the history: a real fall around it is still told", async () => {
  const { told, step } = setup();
  await step(0, { week: 80, weekReset: RESET });
  await step(5, { week: 75 });
  await step(5, { week: 78 });
  await step(5, { week: 71 });
  assert.match(told[0].body, /^9 % of the weekly quota went in 15 min, 71 % left\./);
});

test("a new reset starts the weekly history over, even when less is left than before", async () => {
  const { told, step } = setup();
  await step(0, { week: 80, weekReset: RESET });
  await step(1, { week: 70, weekReset: NEXT_RESET });
  assert.equal(told.length, 0);
  await step(5, { week: 60 });
  assert.match(told[0].body, /^10 % of the weekly quota went in 5 min, 60 % left\./);
});

test("a lower reading made hours ago and only seen now is not a fast drop", async () => {
  const { told, step, ago } = setup();
  await step(0, { week: 57, weekReset: RESET });
  await step(1, { week: 38, weekObserved: ago(9 * 60) });
  await step(1, { week: 37, weekObserved: ago(-1) });
  assert.equal(told.length, 0);
});

test("a caller in a loop and a feature at its limit are told, again only hours later", async () => {
  const { told, step } = setup({ health: { callersLastHour: { "noyau/questions": 250, calm: 12 } }, overLimit: [{ name: "titles", label: "Request titles", hourlyLimit: 40 }] });
  await step(0);
  await step(1);
  assert.deepEqual(told.map((entry) => entry.title), ["A program is calling the AI in a loop", "Request titles is paused"]);
  await step(6 * 60 + 1);
  assert.equal(told.length, 4);
});

test("the cause names the agent that spends most, or says nobody stands out", () => {
  const usage = (rows, folders = []) => ({ providers: { codex: { totals: { fresh: 100 }, rows, outside: { folders } } } });
  assert.equal(likelyCause({ engine: "codex", usage: usage([{ name: "Atlas", fresh: 70 }]) }), "Agent Atlas used 70 % of it.");
  assert.match(likelyCause({ engine: "codex", usage: usage([{ name: "Atlas", fresh: 10 }], [{ fresh: 60 }]) }), /outside Noyau/);
  assert.match(likelyCause({ engine: "codex", usage: null }), /No single agent/);
});

test("both stored quota shapes are read", () => {
  assert.deepEqual(quotaWindows({ fiveHour: { remainingPercent: 50, resetsAt: "a" }, sevenDay: { remainingPercent: null } }), [{ isWeekly: false, remaining: 50, resetsAt: "a", observedAt: undefined }]);
  assert.deepEqual(quotaWindows(null), []);
});
