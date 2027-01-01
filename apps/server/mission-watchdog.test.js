// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { answerFeature, upsertFeature } from "./mission-progress.js";

test("an answer sends the feature back to work and keeps what was said", () => {
  const { features } = upsertFeature([], "Ship", { status: "blocked", question: "Which?", choices: "A|B" });
  const { feature } = answerFeature(features, "Ship", "A");
  assert.equal(feature.status, "inProgress");
  assert.equal(feature.question, undefined);
  assert.deepEqual({ question: feature.answer.question, text: feature.answer.text }, { question: "Which?", text: "A" });
  assert.throws(() => answerFeature(features, "Ship", " "), /Answer required/);
  assert.throws(() => answerFeature([feature], "Ship", "x"), /not waiting/);
});
