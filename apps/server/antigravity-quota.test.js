// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { antigravityFamily } from "../../packages/shared/antigravity-family.js";
import { AntigravityQuotaService, parseAntigravityUsage } from "./antigravity-quota.js";

const SAMPLE = [
  "Gemini Models\tWeekly Limit Remaining\t96%\t2026-09-06T12:44:54Z",
  "Gemini Models\tFive Hour Limit Remaining\t77%\t2026-08-30T17:44:54Z",
  "Claude and GPT models\tWeekly Limit Remaining\t100%\t2026-09-06T13:20:03Z",
  "Claude and GPT models\tFive Hour Limit Remaining\t100%\t2026-08-30T18:20:03Z",
].join("\n");

test("the Antigravity reading gives the Gemini windows, shortest first", () => {
  const quota = parseAntigravityUsage(SAMPLE);
  assert.deepEqual(quota.windows.map(({ label, remainingPercent }) => [label, remainingPercent]), [["5 h", 77], ["7 j", 96]]);
  assert.equal(quota.windows[0].resetsAt, "2026-08-30T17:44:54.000Z");
  assert.equal(quota.families.length, 4);

  const spacedSample = [
    "Gemini Models          Weekly Limit Remaining     96%   2026-09-06T12:44:54Z",
    "Gemini Models          Five Hour Limit Remaining  77%   2026-08-30T17:44:54Z",
  ].join("\n");
  const spacedQuota = parseAntigravityUsage(spacedSample);
  assert.equal(spacedQuota.windows[0].remainingPercent, 77);
  assert.equal(spacedQuota.windows[1].remainingPercent, 96);
});

test("an output with no reading does not replace the known quotas", async () => {
  assert.equal(parseAntigravityUsage("Antigravity CLI 1.1.22\nNothing to report"), null);
  const service = new AntigravityQuotaService({ store: { set: async () => { throw new Error("écriture interdite"); } }, binary: "agy", run: async () => ({ stdout: "" }) });
  await assert.rejects(() => service.refresh(), /reading unreadable/);
});

test("the reading is stored as-is for the UI", async () => {
  const saved = {};
  const service = new AntigravityQuotaService({
    store: { set: async (key, value) => { saved[key] = value; } },
    binary: "agy",
    run: async () => ({ stdout: SAMPLE }),
  });
  await service.refresh();
  assert.equal(saved.antigravity.windows[0].remainingPercent, 77);
  assert.match(saved.antigravity.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("the plan shows two windows even when a separate Gemini model has its own", () => {
  const usage = parseAntigravityUsage([
    "Gemini Models  5-hour  96%  2026-11-01T22:59:02Z",
    "Gemini Models  Weekly  83%  2026-11-06T22:05:33Z",
    "Gemini 4 Argon  Weekly  100%  2026-11-08T19:05:46Z",
  ].join("\n"));
  assert.deepEqual(usage.windows.map((item) => [item.family, item.label]), [["Gemini Models", "5 h"], ["Gemini Models", "7 j"]]);
  assert.equal(usage.families.length, 3);
});


test("Gemini disabled five-hour window stays visible as disabled without a fabricated percentage", () => {
  const quota = parseAntigravityUsage([
    "Gemini Models\tFive Hour Limit Remaining\tdisabled\t",
    "Gemini Models\tWeekly Limit Remaining\t0%\t2026-11-07T00:00:00Z",
  ].join("\n"));
  assert.equal(quota.windows.length, 1);
  assert.deepEqual(quota.unavailableWindows, [{ family: "Gemini Models", label: "5 h", windowMinutes: 300, disabled: true }]);
  assert.equal(quota.unavailableWindows[0].remainingPercent, undefined);
});

test("an unused window without a renewal date is kept", () => {
  const quota = parseAntigravityUsage([
    "Gemini Models\tWeekly Limit Remaining\t100%\t",
    "Gemini Models\tFive Hour Limit Remaining\t100%\t2026-12-13T01:17:19Z",
    "Claude and GPT models\tWeekly Limit Remaining\t100%\t",
  ].join("\n"));
  assert.deepEqual(quota.windows.map(({ label, remainingPercent, resetsAt }) => [label, remainingPercent, resetsAt]), [["5 h", 100, "2026-12-13T01:17:19.000Z"], ["7 j", 100, null]]);
  assert.equal(quota.families.length, 3);
});

test("a window renewing before the next poll is read again just after its renewal", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-12-12T23:16:00Z") });
  const outputs = [
    "Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-12T23:18:00Z\nGemini Models\tFive Hour Limit Remaining\tdisabled\t",
    "Gemini Models\tWeekly Limit Remaining\t100%\t2026-12-19T23:18:00Z\nGemini Models\tFive Hour Limit Remaining\t100%\t2026-12-13T04:18:00Z",
  ];
  let reads = 0;
  const service = new AntigravityQuotaService({ store: { set: async () => {} }, binary: "agy", run: async () => ({ stdout: outputs[Math.min(reads++, 1)] }) });
  const until = async (done) => { while (!done()) await new Promise((resolve) => setImmediate(resolve)); };
  service.start();
  await until(() => service.renewalTimer);
  assert.equal(reads, 1);
  context.mock.timers.tick(120_000);
  assert.equal(reads, 1);
  context.mock.timers.tick(10_000);
  await until(() => !service.renewalTimer);
  assert.equal(reads, 2);
  assert.equal(service.renewalTimer, null);
});

test("an agent without a model is judged on the pool of agy's default model", async (context) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "agy-settings-"));
  context.after(() => fs.rm(folder, { recursive: true, force: true }));
  const settingsFile = path.join(folder, "settings.json");
  let saved;
  const service = new AntigravityQuotaService({ store: { set: async (_key, value) => { saved = value; } }, binary: "agy", run: async () => ({ stdout: SAMPLE }), settingsFile });
  const shortest = (model) => antigravityFamily(saved, model).windows[0].remainingPercent;
  await service.refresh();
  assert.equal(shortest(), 100);
  await fs.writeFile(settingsFile, JSON.stringify({ model: "Gemini Neon (High)" }));
  await service.refresh();
  assert.equal(shortest(), 77);
  assert.equal(shortest("claude-opus-5-5-medium"), 100);
  await fs.writeFile(settingsFile, JSON.stringify({ model: "Claude Opus 5.5 (Medium)" }));
  await service.refresh();
  assert.equal(shortest(), 100);
  assert.equal(shortest("gemini-4-neon-high"), 77);
  assert.equal(saved.windows[0].remainingPercent, 77);
});
