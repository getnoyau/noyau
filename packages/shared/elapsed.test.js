// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { formatElapsed, turnStart } from "./elapsed.js";

test("formatElapsed compacts seconds, minutes and hours", () => {
  assert.equal(formatElapsed(12_400), "12 s");
  assert.equal(formatElapsed(185_000), "3 min 05");
  assert.equal(formatElapsed(3_720_000), "1 h 02");
  assert.equal(formatElapsed(185_000, "en"), "3m 05s");
  assert.equal(formatElapsed(-5), "0 s");
});

test("turnStart starts from the last recent request, otherwise from the first instant seen working", () => {
  const now = 10_000_000;
  assert.equal(turnStart(now - 60_000, now - 30_000, now), now - 60_000);
  assert.equal(turnStart(now - 7 * 3600_000, now - 30_000, now), now - 30_000);
  assert.equal(turnStart(now - 10_000, now - 60_000, now), now - 60_000);
  assert.equal(turnStart(null, null, now), now);
});
