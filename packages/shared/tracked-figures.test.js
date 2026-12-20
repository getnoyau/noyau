// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { isStaleFigure } from "./tracked-figures.js";

test("a figure is stale two weeks after its last update, or when it was never dated", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  assert.equal(isStaleFigure({ updatedAt: "2026-12-07T12:00:00Z" }, now), false);
  assert.equal(isStaleFigure({ updatedAt: "2026-12-06T11:59:00Z" }, now), true);
  assert.equal(isStaleFigure({}, now), true);
});
