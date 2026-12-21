// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { canonicalModel, priceUsage, UsagePrices, validateOverride } from "./usage-prices.js";
import { DEFAULT_PRICES, estimateLabel, estimatePrice, PRICE_FIELDS, resolvePrice } from "./usage-pricing.js";
import { usageRoutes } from "./usage-routes.js";

const row = (provider, model, input, output, cacheWrite, cacheRead, messages = 1) => ({ provider, model, input, output, cacheWrite, cacheRead, messages });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test("canonicalModel strips date suffixes, context tags and vendor suffixes", () => {
  assert.equal(canonicalModel("claude-opus-4-5-20251101"), "claude-opus-4-5");
  assert.equal(canonicalModel("Claude-Opus-5[1m]"), "claude-opus-5");
  assert.equal(canonicalModel("claude-sonnet-4-5@20250929"), "claude-sonnet-4-5");
  assert.equal(canonicalModel(null), "");
});

test("validateOverride accepts prices and one-hop mappings, refuses the rest", () => {
  assert.deepEqual(validateOverride("gpt-5.5", { input: "1.25", output: 10, cacheWrite: 0, cacheRead: 0.125 }), { input: 1.25, output: 10, cacheWrite: 0, cacheRead: 0.125 });
  assert.deepEqual(validateOverride("my-model", { mapTo: "claude-opus-5-20260101" }), { mapTo: "claude-opus-5" });
  assert.equal(validateOverride("gpt-5.5", null), null);
  for (const [model, value] of [["gpt-5.5", { input: -1, output: 1, cacheWrite: 1, cacheRead: 1 }], ["gpt-5.5", { input: 1 }], ["gpt-5.5", { input: 1e6, output: 1, cacheWrite: 1, cacheRead: 1 }], ["gpt-5.5", { mapTo: "gpt-5.5" }], ["../etc", { mapTo: "x" }], ["a b", null]]) {
    assert.throws(() => validateOverride(model, value), (error) => error.status === 400);
  }
});

test("priceUsage prices known models, estimates unknown ones and applies overrides", () => {
  const raw = {
    models: [
      row("claude", "claude-opus-5", 1_000_000, 100_000, 200_000, 2_000_000, 4),
      row("claude", "claude-opus-5-20260101", 1_000_000, 0, 0, 0, 1),
      row("codex", "gpt-5.5", 500_000, 50_000, 0, 1_000_000, 3),
      row("codex", "local-thing", 10, 10, 0, 0, 1),
    ],
    unsplit: [{ provider: "claude", fresh: 70, cached: 7 }],
    daily: { "2026-11-25": { "claude\tclaude-opus-5": [1_000_000, 100_000, 200_000, 2_000_000], "claude\t*": [5, 0, 0, 0] } },
  };
  const plain = priceUsage(raw);
  const opus = plain.models.find((item) => item.model === "claude-opus-5");
  assert.deepEqual(opus.aliases, ["claude-opus-5-20260101"]);
  assert.equal(opus.input, 2_000_000);
  assert.equal(opus.priceSource, "default");
  close(opus.cost, 2 * 5 + 0.1 * 25 + 0.2 * 6.25 + 2 * 0.5);
  const guessed = plain.models.find((item) => item.model === "gpt-5.5");
  assert.equal(guessed.priceSource, "estimate");
  assert.deepEqual(guessed.estimate, { basis: "openai", method: "vendor-median" });
  assert.ok(guessed.cost > 0);
  assert.equal(plain.totals.unpriced, 0);
  assert.equal(plain.totals.estimated, 2);
  const local = plain.models.find((item) => item.model === "local-thing");
  close(plain.totals.estimatedCost, guessed.cost + local.cost);
  close(plain.totals.cost, opus.cost + guessed.cost + local.cost);
  assert.equal(plain.days[0].estimated, false);
  assert.equal(plain.totals.unsplitFresh, 70);
  assert.equal(plain.days[0].tokens, 3_300_005);
  close(plain.days[0].cost, 1 * 5 + 0.1 * 25 + 0.2 * 6.25 + 2 * 0.5);
  close(plain.totals.cacheHitRate, 3_000_000 / (2_500_010 + 200_000 + 3_000_000));

  const custom = priceUsage(raw, { "gpt-5.5": { input: 1, output: 10, cacheWrite: 0, cacheRead: 0.1 }, "local-thing": { mapTo: "claude-opus-5" } });
  const gpt = custom.models.find((item) => item.model === "gpt-5.5");
  assert.equal(gpt.priceSource, "custom");
  close(gpt.cost, 0.5 + 0.5 + 0.1);
  // The mapping groups under the original provider and takes the price of the target.
  const mapped = custom.models.find((item) => item.provider === "codex" && item.model === "claude-opus-5");
  assert.deepEqual(mapped.aliases, ["local-thing"]);
  close(mapped.cost, (10 * 5 + 10 * 25) / 1e6);
  assert.equal(custom.totals.unpriced, 0);
  assert.equal(custom.totals.estimated, 0);
});

test("estimatePrice: a new version takes the closest known version of its family", () => {
  assert.deepEqual(estimatePrice("claude-opus-5-7"), { rate: DEFAULT_PRICES["claude-opus-5-6"], basis: "claude-opus-5-6", method: "family" });
  assert.equal(estimatePrice("claude-opus-6-20270101").basis, "claude-opus-5-6");
  assert.equal(estimatePrice("gpt-6.3-astra").basis, "gpt-6.2-astra");
  assert.equal(estimatePrice("anthropic/claude-sonnet-5-7-preview").basis, "claude-sonnet-5-6");
  // Between two known versions: the previous one, not the next.
  assert.equal(estimatePrice("claude-opus-4-9").basis, "claude-opus-4-8");
  // Older than anything known: the closest one above.
  assert.equal(estimatePrice("claude-haiku-3").basis, "claude-haiku-4-5");
});

test("estimatePrice: unknown family falls back to the provider median, then the table median, never 0", () => {
  const anthropic = Object.entries(DEFAULT_PRICES).filter(([id]) => id.startsWith("claude-"));
  const sorted = anthropic.map(([, rate]) => rate.input).sort((a, b) => a - b);
  const middle = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const nova = estimatePrice("claude-nova-1");
  assert.equal(nova.method, "vendor-median");
  assert.equal(nova.basis, "anthropic");
  close(nova.rate.input, middle);
  assert.equal(estimatePrice("o5-mini").basis, "openai");
  assert.equal(estimatePrice("orbit-chat", { provider: "codex" }).basis, "openai");
  const local = estimatePrice("atlas/qwen3:32b", { provider: "ollama" });
  assert.equal(local.method, "global-median");
  for (const field of PRICE_FIELDS) assert.ok(local.rate[field] > 0, field);
});

test("resolvePrice: custom price wins, then the public table, then an estimate", () => {
  assert.equal(resolvePrice("claude-opus-5-5").source, "default");
  assert.equal(resolvePrice("claude-opus-5-5").estimate, null);
  const custom = { input: 1, output: 2, cacheWrite: 0, cacheRead: 0 };
  assert.deepEqual(resolvePrice("Claude-Opus-5-7[1m]", { overrides: { "claude-opus-5-7": custom } }), { rate: custom, source: "custom", estimate: null });
  const guessed = resolvePrice("claude-opus-5-7");
  assert.equal(guessed.source, "estimate");
  assert.equal(estimateLabel(guessed.estimate), "Estimation : tarif de claude-opus-5-6");
});

test("priceUsage flags days and totals that contain estimates", () => {
  const result = priceUsage({
    models: [row("claude", "claude-opus-5-7", 1_000_000, 0, 0, 0, 1), row("claude", "claude-opus-5-5", 1_000_000, 0, 0, 0, 1)],
    daily: { "2026-11-26": { "claude\tclaude-opus-5-5": [1_000_000, 0, 0, 0] }, "2026-11-27": { "claude\tclaude-opus-5-7": [1_000_000, 0, 0, 0] } },
  });
  const next = result.models.find((item) => item.model === "claude-opus-5-7");
  close(next.cost, 4);
  assert.equal(next.estimateLabel, "Estimation : tarif de claude-opus-5-6");
  assert.deepEqual(result.days.map((day) => day.estimated), [false, true]);
  close(result.days[1].cost, 4);
  assert.equal(result.totals.estimated, 1);
  close(result.totals.estimatedCost, 4);
  close(result.totals.cost, 8);
});

test("UsagePrices persists overrides privately and resets them", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-usage-prices-"));
  const file = path.join(dir, "usage-prices.json");
  const prices = new UsagePrices({ file });
  await prices.load();
  await prices.set("GPT-5.5", { input: 1, output: 2, cacheWrite: 0, cacheRead: 0 });
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const again = new UsagePrices({ file });
  await again.load();
  assert.deepEqual(again.overrides, { "gpt-5.5": { input: 1, output: 2, cacheWrite: 0, cacheRead: 0 } });
  await again.set("gpt-5.5", null);
  assert.deepEqual(again.overrides, {});
});

test("usage routes: prices editable by the primary profile only, never through an API token", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-usage-routes-"));
  const usagePrices = new UsagePrices({ file: path.join(dir, "p.json") });
  await usagePrices.load();
  const asked = [];
  const quotaStats = { models: async (period) => { asked.push(period); return { status: "ok", scannedAt: 1, scanning: false, models: [row("codex", "gpt-5.5", 1_000_000, 0, 0, 0)], unsplit: [], daily: {} }; } };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    const who = request.headers["x-test"];
    request.profile = { id: who === "other" ? "guest" : "owner" };
    if (who === "token") request.apiTokenId = "tok";
    next();
  });
  app.use("/api/usage", usageRoutes({ quotaStats, usagePrices, primaryProfileId: "owner" }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (who, method, url, body) => fetch(`${base}${url}`, { method, headers: { "x-test": who, "content-type": "application/json" }, body: body && JSON.stringify(body) });

  const first = await (await call("owner", "GET", "/api/usage?period=90d")).json();
  assert.equal(first.period, "90d");
  assert.equal(first.canEditPrices, true);
  assert.equal(first.models[0].priceSource, "estimate");
  assert.equal(first.totals.estimated, 1);
  assert.equal(asked[0].to - asked[0].from, 90 * 86_400_000);
  assert.equal((await (await call("token", "GET", "/api/usage")).json()).canEditPrices, false);
  assert.equal((await call("owner", "GET", "/api/usage?from=2026-11-20&to=2026-11-01")).status, 400);

  const price = { input: 2, output: 8, cacheWrite: 0, cacheRead: 0.5 };
  assert.equal((await call("token", "PUT", "/api/usage/prices/gpt-5.5", price)).status, 403);
  assert.equal((await call("other", "PUT", "/api/usage/prices/gpt-5.5", price)).status, 403);
  assert.equal((await call("owner", "PUT", "/api/usage/prices/gpt-5.5", { input: "abc" })).status, 400);
  assert.deepEqual(usagePrices.overrides, {});
  assert.equal((await call("owner", "PUT", "/api/usage/prices/gpt-5.5", price)).status, 200);
  assert.equal((await call("other", "GET", "/api/usage")).status, 403, "machine-wide spend stays with admins");
  const priced = await (await call("token", "GET", "/api/usage")).json();
  assert.equal(priced.canEditPrices, false);
  assert.equal(priced.models[0].cost, 2);
  assert.equal(priced.models[0].priceSource, "custom");
  assert.equal((await call("owner", "PUT", "/api/usage/prices/gpt-5.5", { reset: true })).status, 200);
  assert.deepEqual(usagePrices.overrides, {});
});

test("prices GPT 6.1 Sol and Terra using public API equivalents", () => {
  const result = priceUsage({ models: [row("codex", "gpt-6.1-terra", 1_000_000, 1_000_000, 0, 1_000_000), row("codex", "gpt-6.1-sol", 1_000_000, 1_000_000, 0, 1_000_000)] });
  close(result.models.find((item) => item.model === "gpt-6.1-terra").cost, 6.05);
  close(result.models.find((item) => item.model === "gpt-6.1-sol").cost, 12.1);
});

test("the models agents run on by default have their own price, not an estimate", () => {
  for (const [model, input, output] of [["claude-opus-5-6", 4, 20], ["claude-sonnet-5-6", 2, 10]]) {
    const { source, rate } = resolvePrice(model);
    assert.deepEqual([source, rate.input, rate.output], ["default", input, output]);
  }
});
