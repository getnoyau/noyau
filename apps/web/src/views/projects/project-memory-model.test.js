// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { proposalsToShow, replacedBy, subjectKey } from "./project-memory-model.js";

test("a typed subject becomes a valid key", () => {
  assert.equal(subjectKey("  Mise en production ! "), "mise-en-production");
  assert.equal(subjectKey("deploy.rule"), "deploy.rule");
  assert.equal(subjectKey("…"), "");
  assert.match(subjectKey("É".repeat(90)), /^e{60}$/);
});

test("a long list of proposals starts folded", () => {
  const list = Array.from({ length: 12 }, (_, index) => index);
  assert.equal(proposalsToShow(list, false).length, 5);
  assert.equal(proposalsToShow(list, true).length, 12);
});

test("the fact about to be replaced is the one of the same subject and visibility", () => {
  const facts = [{ id: "f_1", key: "a.b", visibility: "private" }, { id: "f_2", key: "a.b", visibility: "project" }];
  assert.equal(replacedBy(facts, "a.b").id, "f_2");
  assert.equal(replacedBy(facts, "a.b", "private").id, "f_1");
  assert.equal(replacedBy(facts, "other"), null);
});
