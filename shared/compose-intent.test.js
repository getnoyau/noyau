// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { composeIntent } from "./compose-intent.js";

test("Entrée suit le réglage, Ctrl+Entrée fait l'inverse", () => {
  assert.equal(composeIntent({ working: false, mode: "queue" }), "send");
  assert.equal(composeIntent({ working: true, mode: "queue" }), "queue");
  assert.equal(composeIntent({ working: true, mode: "queue", ctrl: true }), "send");
  assert.equal(composeIntent({ working: true, mode: "steer" }), "send");
  assert.equal(composeIntent({ working: true, mode: "steer", ctrl: true }), "queue");
  assert.equal(composeIntent({ working: true, mode: "steer", ctrl: true, shift: true, queued: 2 }), "steer-oldest");
  assert.equal(composeIntent({ working: false, mode: "steer", ctrl: true, shift: true }), "none");
});
