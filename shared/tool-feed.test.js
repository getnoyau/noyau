// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mergeToolGroups, visibleCalls, visibleMessages, summarizeGroup } from "./tool-feed.js";

const msg = (id, at, extra = {}) => ({ stableId: id, at, direction: "out", ...extra });
const call = (id, at, extra = {}) => ({ id, at, kind: "command", status: "ok", ...extra });

test("les appels se groupent entre les messages", () => {
  const feed = mergeToolGroups([msg("m1", 10, { direction: "in" }), msg("m2", 50), { stableId: "q", queuedItem: {} }], [call("a", 20), call("b", 30), call("c", 60)]);
  assert.deepEqual(feed.map((item) => item.toolGroup ? item.toolGroup.map((c) => c.id).join("+") : item.stableId), ["m1", "a+b", "m2", "c", "q"]);
});

test("niveaux d'affichage", () => {
  const calls = [call("a", 1), call("b", 2, { status: "error" }), call("c", 3, { status: "running" })];
  assert.deepEqual(visibleCalls(calls, "failed").map((c) => c.id), ["b", "c"]);
  assert.equal(visibleCalls(calls, "zen").length, 0);
  assert.deepEqual(visibleMessages([msg("n", 1, { final: false }), msg("f", 2)], "zen").map((m) => m.stableId), ["f"]);
});

test("résumé de groupe", () => {
  const summary = summarizeGroup([call("a", 1), call("b", 2, { kind: "edit", changes: [{ path: "x" }, { path: "y" }] }), call("c", 3, { kind: "write", detail: "x" }), call("d", 4, { status: "error" })]);
  assert.deepEqual(summary.parts, [{ kind: "command", count: 2 }, { kind: "edit", count: 2 }]);
  assert.equal(summary.failed, 1);
});
