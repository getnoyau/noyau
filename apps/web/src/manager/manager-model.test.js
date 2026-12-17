// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { tr } from "../i18n.js";
import { budgetReading, cadenceOptions, managerStatus, reviewMessageId } from "./manager-model.js";
import { relativeToNow } from "../relative-date.js";

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-12-17T18:00:00Z");
const at = (hours) => new Date(NOW + hours * HOUR_MS).toISOString();

test("the next review is announced only while it is ahead", () => {
  const next = managerStatus({ nextReviewAt: at(5) }, NOW);
  assert.deepEqual(next, { tone: "ok", label: tr("manager.nextReview", relativeToNow(at(5), NOW)), at: at(5) });
  assert.equal(managerStatus({ nextReviewAt: at(-23) }, NOW).label, tr("manager.startingSoon"));
  assert.equal(managerStatus({ nextReviewAt: at(5), isRequested: true }, NOW).label, tr("manager.startingSoon"));
});

test("a due review says what it waits for", () => {
  for (const [heldReason, key] of [["measure", "manager.heldMeasure"], ["quota", "manager.heldQuota"], ["busy", "manager.heldBusy"], ["founder", "manager.heldFounder"], ["hourly", "manager.heldHourly"]]) {
    assert.deepEqual(managerStatus({ nextReviewAt: at(-1), heldReason }, NOW), { tone: "warn", label: tr(key) });
  }
  assert.equal(managerStatus({ nextReviewAt: at(2), heldReason: "busy" }, NOW).tone, "ok");
});

test("paused, running, capped and given up come before the schedule", () => {
  assert.equal(managerStatus({ nextReviewAt: at(5), isPaused: true }, NOW).label, tr("common.paused"));
  assert.equal(managerStatus({ nextReviewAt: at(5), isRunning: true }, NOW).label, tr("manager.reviewing"));
  assert.equal(managerStatus({ nextReviewAt: at(5), isCapped: true, capResetsAt: at(48) }, NOW).label, tr("manager.cappedUntil", relativeToNow(at(48), NOW)));
  assert.equal(managerStatus({ nextReviewAt: at(-1), heldReason: "budget" }, NOW).label, tr("manager.capped"));
  assert.equal(managerStatus({ isGivenUp: true, isPaused: true }, NOW).tone, "bad");
});

test("a budget without a measure has no number and no bar", () => {
  assert.deepEqual(budgetReading({ cap: 5, status: "unmeasurable", reason: "no-tokens" }), { percent: null, cap: 5, fillPercent: null, level: null });
  assert.deepEqual(budgetReading({ cap: 5, status: "ok", percent: 0 }), { percent: 0, cap: 5, fillPercent: 0, level: "ok" });
  assert.equal(budgetReading({ cap: 5, status: "ok", percent: 4 }).level, "near");
  assert.deepEqual(budgetReading({ cap: 5, status: "ok", percent: 9.2 }), { percent: 9.2, cap: 5, fillPercent: 100, level: "over" });
  assert.equal(budgetReading({ cap: 0, status: "ok", percent: 0 }).level, "over");
});

test("a custom cadence stays in the list", () => {
  assert.deepEqual(cadenceOptions(24).map((option) => option.value), [24, 168]);
  assert.deepEqual(cadenceOptions(6).map((option) => option.value), [24, 168, 6]);
});

test("the review's message is the latest one that holds its first finding", () => {
  const messages = [
    { stableId: "a", direction: "out", text: "### 1. The `refund` page is wrong" },
    { stableId: "b", direction: "in", text: "The refund page is wrong, do it" },
    { stableId: "c", direction: "out", text: "Done." },
  ];
  assert.equal(reviewMessageId(messages, ["The refund page is wrong"]), "a");
  assert.equal(reviewMessageId(messages, ["Something else"]), null);
  assert.equal(reviewMessageId(messages, []), null);
  assert.equal(reviewMessageId(messages, undefined), null);
});
