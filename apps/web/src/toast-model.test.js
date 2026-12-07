// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { approvalChoices, durationText, eventLabelKey, groupToasts, sessionIdOf, testsFact, toastEvent, turnDuration } from "./toast-model.js";

test("each feed item maps to one toast event", () => {
  const agent = (target) => toastEvent({ kind: "agent", target });
  assert.equal(agent({ state: "done" }), "done");
  assert.equal(agent({ state: "waiting", ask: "approval" }), "approval");
  assert.equal(agent({ state: "waiting" }), "question");
  assert.equal(agent({ state: "limited" }), "quota");
  assert.equal(agent({ state: "error" }), "error");
  assert.equal(toastEvent({ kind: "quota" }), "quota");
  assert.equal(toastEvent({ kind: "reminder" }), "reminder");
  assert.equal(toastEvent({ kind: "todo" }), "info");
});

test("plain-language labels for non-developer profiles", () => {
  assert.equal(eventLabelKey("approval", true), "toast.approval");
  assert.equal(eventLabelKey("approval", false), "toast.approvalPlain");
  assert.equal(eventLabelKey("unknown", false), "toast.info");
});

test("the agent comes from the target or the link", () => {
  assert.equal(sessionIdOf({ target: { kind: "session", id: "a1" } }), "a1");
  assert.equal(sessionIdOf({ url: "/?session=a2&profile=p" }), "a2");
  assert.equal(sessionIdOf({ url: "/?view=notes" }), null);
});

test("test counts are read from the last message in several languages", () => {
  assert.deepEqual(testsFact("Paiement en un geste : 48 tests réussis."), { passed: true, count: 48 });
  assert.deepEqual(testsFact("1,204 tests passed, lint clean"), { passed: true, count: 1204 });
  assert.deepEqual(testsFact("3 tests failed in checkout.spec"), { passed: false, count: 3 });
  assert.equal(testsFact("Refactored the parser."), null);
});

test("turn duration only when plausible, and short to read", () => {
  assert.equal(turnDuration(1000, 2000), null);
  assert.equal(turnDuration(0, 4 * 60_000), 4 * 60_000);
  assert.equal(turnDuration(NaN, 5), null);
  assert.equal(durationText(4 * 60_000, "en"), "4m");
  assert.equal(durationText(95 * 60_000, "en"), "1h 35m");
  assert.equal(durationText(12_000, "en"), "12s");
});

test("toasts of one agent stack together, newest group first", () => {
  const toast = (id, sessionId, at) => ({ sessionId, item: { id, at } });
  const groups = groupToasts([toast("a", "s1", 1), toast("b", "s2", 5), toast("c", "s1", 9), toast("d", null, 3)]);
  assert.deepEqual(groups.map((group) => group.key), ["s1", "s2", "d"]);
  assert.deepEqual(groups[0].toasts.map((entry) => entry.item.id), ["c", "a"]);
});

test("approve and deny come from the permission menu", () => {
  const card = { kind: "approval", options: [{ index: 1, label: "Yes", tone: "accept" }, { index: 2, label: "Yes, don't ask again", tone: "always" }, { index: 3, label: "No, and tell Claude", tone: "reject" }] };
  assert.deepEqual(approvalChoices(card), { approve: card.options[0], deny: card.options[2] });
  assert.equal(approvalChoices({ kind: "question", options: [] }), null);
});
