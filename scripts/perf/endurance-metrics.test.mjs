// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { assess } from "./endurance-metrics.mjs";

test("endurance limits distinguish stable usage, RSS growth and leaked descriptors", () => {
  const make = (rss, fds) => Array.from({ length: 5 }, (_, i) => ({ seconds: i * 300, rssMb: rss(i), fds: fds(i) }));
  assert.deepEqual(assess(make((i) => 200 + i, () => 50)).failures, []);
  assert.match(assess(make((i) => 200 + i * 80, () => 50)).failures.join(" "), /RSS growth/);
  assert.match(assess(make(() => 200, (i) => 50 + i * 10)).failures.join(" "), /FD growth/);
  assert.match(assess(make((i) => 200 + i * 20, () => 50)).failures.join(" "), /RSS slope/);
  assert.throws(() => assess([]), /three samples/);
});
