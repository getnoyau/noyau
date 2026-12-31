// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { callAskedAbout, mergeToolGroups, visibleCalls, visibleMessages, summarizeGroup } from "./tool-feed.js";

const msg = (id, at, extra = {}) => ({ stableId: id, at, direction: "out", ...extra });
const call = (id, at, extra = {}) => ({ id, at, kind: "command", status: "ok", ...extra });

test("calls are grouped between messages", () => {
  const feed = mergeToolGroups([msg("m1", 10, { direction: "in" }), msg("m2", 50), { stableId: "q", queuedItem: {} }], [call("a", 20), call("b", 30), call("c", 60)]);
  assert.deepEqual(feed.map((item) => item.toolGroup ? item.toolGroup.map((c) => c.id).join("+") : item.stableId), ["m1", "a+b", "m2", "c", "q"]);
});

test("niveaux d'affichage", () => {
  const calls = [call("a", 1), call("b", 2, { status: "error" }), call("c", 3, { status: "running" })];
  assert.deepEqual(visibleCalls(calls, "failed").map((c) => c.id), ["b", "c"]);
  assert.equal(visibleCalls(calls, "zen").length, 0);
  assert.deepEqual(visibleMessages([msg("n", 1, { final: false }), msg("f", 2)], "zen").map((m) => m.stableId), ["f"]);
});

test("zen keeps the notes of the turn still running, so a mid-turn question shows", () => {
  const feed = [msg("u1", 1, { direction: "in" }), msg("n1", 2, { final: false }), msg("f1", 3), msg("u2", 4, { direction: "in" }), msg("n2", 5, { final: false })];
  assert.deepEqual(visibleMessages(feed, "zen").map((m) => m.stableId), ["u1", "f1", "u2", "n2"]);
  assert.deepEqual(visibleMessages([...feed, msg("f2", 6)], "zen").map((m) => m.stableId), ["u1", "f1", "u2", "f2"]);
});

test("group summary", () => {
  const summary = summarizeGroup([call("a", 1), call("b", 2, { kind: "edit", changes: [{ path: "x" }, { path: "y" }] }), call("c", 3, { kind: "write", detail: "x" }), call("d", 4, { status: "error" })]);
  assert.deepEqual(summary.parts, [{ kind: "command", count: 2 }, { kind: "edit", count: 2 }]);
  assert.equal(summary.failed, 1);
});

test("a question is tied to the call it names, never to a guess between several", () => {
  const call = (id, title, status = "running") => ({ id, title, status });
  const prompt = { question: "Bash command\n  npm run migrate -- --target\n  staging\nDo you want to proceed?" };
  const asked = call("b", "npm run migrate -- --target staging");
  assert.equal(callAskedAbout([call("a", "npm run migrate"), asked, call("c", "npm run build")], prompt), asked);
  assert.equal(callAskedAbout([call("a", "npm test"), call("c", "npm run build")], prompt), null);
  assert.equal(callAskedAbout([call("a", "npm test")], prompt)?.id, "a");
  assert.equal(callAskedAbout([call("b", asked.title, "ok"), call("d", asked.title, "background")], prompt), null);
  assert.equal(callAskedAbout([asked], null), null);
});
