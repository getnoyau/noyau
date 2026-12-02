// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeProjectOrder, sortProjects } from "./project-order.js";

test("project order keeps visible projects and appends new ones", () => {
  assert.deepEqual(normalizeProjectOrder(["orbit", "nimbus", "vega"], ["nimbus", "orbit", "hidden", "nimbus"]), ["nimbus", "orbit", "vega"]);
  const sorted = sortProjects([["orbit", { name: "Orbit" }], ["nimbus", { name: "Nimbus" }], ["vega", { name: "Atlas" }]], ["orbit", "nimbus"]);
  assert.deepEqual(sorted.map(([id]) => id), ["orbit", "nimbus", "vega"]);
});
