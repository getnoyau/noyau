// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { splitInterAgent } from "../packages/shared/inter-agent-thread.js";

const m = (stableId, direction, kind, extra = {}) => ({ stableId, direction, kind, text: stableId, ...extra });

test("an agent request stays marked and its final reply shows in both places", () => {
  const { main, exchanges, founderMessages } = splitInterAgent([m("f1", "in", "founder"), m("r1", "out", "reply", { final: true }), m("a1", "in", "agent", { from: "Finance" }), m("r2", "out", "reply", { final: true })]);
  assert.deepEqual(main.map((x) => x.stableId), ["f1", "r1", "a1", "r2"]);
  assert.equal(main[2].exchange, exchanges[0]);
  assert.deepEqual(exchanges[0].replies.map((x) => x.stableId), ["r2"]);
  assert.deepEqual(founderMessages.map((x) => x.stableId), ["f1", "r1", "r2"]);
});

test("the founder never loses the answer to a request still open when an agent writes", () => {
  const { main, exchanges } = splitInterAgent([m("f1", "in", "founder"), m("a1", "in", "agent"), m("r1", "out", "reply", { final: true }), m("r2", "out", "reply", { final: true })]);
  assert.deepEqual(main.map((x) => x.stableId), ["f1", "a1", "r1", "r2"]);
  assert.deepEqual(exchanges[0].replies.map((x) => x.stableId), ["r2"]);
});
