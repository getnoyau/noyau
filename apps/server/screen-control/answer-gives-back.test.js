// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { ScreenSession } from "./session.js";

function session() {
  let now = 100_000;
  const kept = [];
  const driver = { releaseAll: async () => {}, banner() {} };
  const made = new ScreenSession({ sessionId: "a", driver, now: () => now, onKept: () => kept.push(true) });
  return { made, kept, later: (ms) => { now += ms; } };
}

test("answering the card gives back a screen taken by a touch, not one taken on purpose", () => {
  for (const [takenBy, controller] of [["input", "agent"], ["noyau", "user"]]) {
    const { made } = session();
    const card = made.requestConfirm("publish", "Post it");
    made.setController("user", { takenBy });
    made.answerConfirm(card.id, true);
    assert.equal(made.controller, controller, takenBy);
  }
});

test("a screen kept by a touch is said once, when the agent waits for it", () => {
  const { made, kept } = session();
  made.setController("user", { takenBy: "input" });
  assert.equal(kept.length, 0);
  assert.throws(() => made.assertCanAct("agent"), /taken/);
  assert.throws(() => made.assertCanAct("agent"), /taken/);
  assert.equal(kept.length, 1);
  assert.equal(made.state().isKeptWaiting, true);
  made.setController("agent");
  assert.equal(made.state().isKeptWaiting, false);
});
