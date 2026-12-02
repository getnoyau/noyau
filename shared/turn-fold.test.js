// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { foldTurns } from "./turn-fold.js";

const user = (id, at) => ({ stableId: id, direction: "in", text: id, at });
const note = (id, at) => ({ stableId: id, direction: "out", final: false, text: id, at });
const answer = (id, at) => ({ stableId: id, direction: "out", text: id, at });
const tools = (id, at, extra = {}) => ({ stableId: id, toolGroup: [{ id, kind: "command", status: "ok", at, endedAt: at + 1000, ...extra }], at });

const feed = [
  user("u1", 1000), note("n1", 2000), tools("t1", 3000), answer("a1", 240000),
  user("u2", 300000), tools("t2", 301000), answer("a2", 302000),
  user("u3", 400000), tools("t3", 401000),
];

test("un tour terminé se replie avant sa réponse finale", () => {
  const out = foldTurns(feed);
  assert.deepEqual(out.map((item) => item.stableId), ["u1", "turn-u1", "a1", "u2", "turn-u2", "a2", "u3", "t3"]);
  const fold = out[1].turnFold;
  assert.equal(fold.durationMs, 239000);
  assert.equal(fold.calls.length, 1);
  assert.equal(fold.notes, 1);
  assert.equal(fold.open, false);
});

test("un tour ouvert garde ses éléments sous la ligne de repli", () => {
  const out = foldTurns(feed, { open: new Set(["turn-u1"]) });
  assert.deepEqual(out.slice(0, 5).map((item) => item.stableId), ["u1", "turn-u1", "n1", "t1", "a1"]);
  assert.equal(out[1].turnFold.open, true);
});

test("le dernier tour, un tour sans réponse et la recherche ne se replient pas", () => {
  assert.deepEqual(foldTurns([...feed, answer("a3", 402000)]).map((item) => item.stableId).slice(-3), ["u3", "t3", "a3"]);
  assert.equal(foldTurns(feed, { disabled: true }), feed);
  const single = [user("u1", 1), note("n1", 2), answer("a1", 3), user("u2", 4)];
  assert.deepEqual(foldTurns(single).map((item) => item.stableId), ["u1", "n1", "a1", "u2"]);
});
