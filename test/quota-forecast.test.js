// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { forecastQuota } from "../apps/server/quota-forecast.js";

const row = (percent, messages = 40) => ({ kind: "agent", percent, messages });

test("forecast: quartiles of per-agent weekly use, times the number of agents", () => {
  const stats = {
    status: "ok",
    providers: {
      claude: { estimate: { available: true }, rows: [row(2), row(4), row(6), row(8), row(10), row(50, 2), { kind: "agent", messages: 30 }] },
      codex: { estimate: { available: true }, rows: [row(1), row(2)] },
      antigravity: { estimate: { available: false }, rows: [row(5), row(5), row(5)] },
    },
  };
  const result = forecastQuota(stats, { agents: "3" });
  assert.equal(result.available, true);
  assert.equal(result.agents, 3);
  assert.equal(result.providers.length, 1);
  assert.deepEqual(result.providers[0], { provider: "claude", basis: 5, perAgent: { low: 4, typical: 6, high: 8 }, total: { low: 12, typical: 18, high: 24 } });
});

test("forecast: no figure without enough history, and the count is bounded", () => {
  assert.deepEqual(forecastQuota({ status: "scanning" }), { agents: 1, available: false, reason: "no-stats", providers: [] });
  const thin = forecastQuota({ status: "ok", providers: { claude: { estimate: { available: true }, rows: [row(3), row(4)] } } }, { agents: 500 });
  assert.equal(thin.available, false);
  assert.equal(thin.reason, "not-enough-history");
  assert.equal(thin.agents, 20);
  assert.equal(forecastQuota({ status: "ok", providers: {} }, { agents: -2 }).agents, 1);
});
