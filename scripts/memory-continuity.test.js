// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { METHODS } from "./memory-continuity/methods.mjs";
import { controlSet, developmentSet, PATHS } from "./memory-continuity/scenarios.mjs";
import { scoreAnswer, scoreText } from "./memory-continuity/score.mjs";

const TOKENS = 6000;
const scenarios = [...developmentSet(), ...controlSet()];

test("the scenarios cover the six directions and overflow the budget", () => {
  assert.equal(new Set(scenarios.map((item) => `${item.source}>${item.target}`)).size, PATHS.length);
  for (const { id, messages } of scenarios) assert.ok(messages.reduce((sum, item) => sum + item.text.length, 0) > TOKENS * 4 * 3, id);
});

test("Noyau's handover keeps the request, the rules, the changed value, the work done and the next step", () => {
  for (const scenario of scenarios) {
    const found = scoreText(METHODS.noyau(scenario, TOKENS), scenario.expect);
    assert.deepEqual(Object.entries(found).filter(([, isThere]) => !isThere), [], scenario.id);
  }
});

test("every method gets the same room", () => {
  for (const scenario of scenarios) for (const [name, build] of Object.entries(METHODS)) assert.ok(build(scenario, TOKENS).length <= TOKENS * 4, `${scenario.id} ${name}`);
});

test("an answer that gives the replaced value is marked stale, and an unreadable one scores nothing", () => {
  const { expect } = developmentSet()[0];
  const answer = (rules) => scoreAnswer(JSON.stringify({ request: "filtre par pays", rules, done: ["filtres"], next: "export" }), expect);
  assert.equal(answer(["Export en XLSX"]).isStale, true);
  assert.equal(answer(["Export en CSV, plus en XLSX"]).isStale, false);
  assert.equal(scoreAnswer("I do not know", expect).isUnreadable, true);
});
