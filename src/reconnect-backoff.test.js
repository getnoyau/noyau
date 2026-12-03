// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { reconnectDelay } from "./reconnect-backoff.js";

test("the delay doubles, stays capped and keeps at least half of it", () => {
  const low = (attempt) => reconnectDelay(attempt, { baseMs: 1000, maxMs: 15_000, random: () => 0 });
  const high = (attempt) => reconnectDelay(attempt, { baseMs: 1000, maxMs: 15_000, random: () => 1 });
  assert.deepEqual([0, 1, 2, 3, 4, 5, 50].map(high), [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]);
  assert.deepEqual([0, 1, 2, 3, 4].map(low), [500, 1000, 2000, 4000, 7500]);
  assert.equal(reconnectDelay(0, { baseMs: 300, random: () => 0.5 }), 225);
});

test("jitter spreads tabs reconnecting after the same restart", () => {
  const delays = new Set(Array.from({ length: 50 }, () => reconnectDelay(3)));
  assert.ok(delays.size > 10);
  for (const delay of delays) assert.ok(delay >= 4000 && delay <= 8000);
});
