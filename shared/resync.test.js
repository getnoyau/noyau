// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { newMessageCount } from "./resync.js";

test("compte les messages absents de la copie locale", () => {
  const old = [{ direction: "in", at: 1, text: "a" }, { direction: "out", at: 2, text: "b" }];
  assert.equal(newMessageCount(old, old), 0);
  assert.equal(newMessageCount(old, [...old.slice(1), { direction: "in", at: 3, text: "c" }, { direction: "out", at: 4, text: "d" }]), 2);
  assert.equal(newMessageCount(null, old), 2);
  assert.equal(newMessageCount(old, []), 0);
});
