// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { clampSpan, mondayOf, monthsIn, progressOf, shiftSpan, spanChanges, spanLength, taskSpan, timelineRange, toDay, toIso, weeksIn } from "./timeline-dates.js";

const span = (start, end) => ({ start: toDay(start), end: toDay(end) });
const RANGE = { from: toDay("2026-09-28"), to: toDay("2027-01-04") };

test("days round-trip and weeks start on Monday, across a clock change", () => {
  assert.equal(toIso(toDay("2026-10-25") + 1), "2026-10-26");
  assert.equal(toIso(mondayOf(toDay("2026-12-19"))), "2026-12-14");
  assert.equal(toIso(mondayOf(toDay("2026-12-14"))), "2026-12-14");
  assert.equal(toIso(mondayOf(toDay("1969-12-30"))), "1969-12-29");
});

test("a span needs one date; a single date is one day", () => {
  assert.equal(taskSpan({}), null);
  assert.deepEqual(taskSpan({ dueDate: "2026-11-16" }), span("2026-11-16", "2026-11-16"));
  assert.deepEqual(taskSpan({ startDate: "2026-11-16" }), span("2026-11-16", "2026-11-16"));
  assert.deepEqual(taskSpan({ startDate: "2026-11-16", dueDate: "2026-12-13" }), span("2026-11-16", "2026-12-13"));
  assert.deepEqual(taskSpan({ startDate: "2026-12-20", dueDate: "2026-12-13" }), span("2026-12-13", "2026-12-13"));
});

test("moving a single-date task keeps one date, stretching it writes both", () => {
  assert.deepEqual(spanChanges({ dueDate: "2026-11-16" }, span("2026-11-18", "2026-11-18")), { dueDate: "2026-11-18" });
  assert.deepEqual(spanChanges({ startDate: "2026-11-16" }, span("2026-11-18", "2026-11-18")), { startDate: "2026-11-18" });
  assert.deepEqual(spanChanges({ dueDate: "2026-11-16" }, span("2026-11-10", "2026-11-16")), { startDate: "2026-11-10", dueDate: "2026-11-16" });
});

test("move and resize stay inside the range and keep one day at least", () => {
  const bar = span("2026-11-16", "2026-12-13");
  assert.deepEqual(shiftSpan(bar, "move", -7, RANGE), span("2026-11-09", "2026-12-06"));
  assert.deepEqual(shiftSpan(bar, "move", 999, RANGE), span("2026-12-07", "2027-01-03"));
  assert.deepEqual(shiftSpan(bar, "start", 999, RANGE), span("2026-12-13", "2026-12-13"));
  assert.deepEqual(shiftSpan(bar, "end", -999, RANGE), span("2026-11-16", "2026-11-16"));
});

test("the range covers today and every task in whole weeks, a wrong year stops at the edge", () => {
  const today = toDay("2026-12-19");
  const range = timelineRange([span("2026-10-01", "2026-10-03"), span("2099-01-01", "2099-01-02")], today);
  assert.equal(range.from, mondayOf(range.from));
  assert.ok(range.from < toDay("2026-10-01") && range.to < toDay("2031-01-01"));
  assert.equal((range.to - range.from) % 7, 0);
  assert.equal(clampSpan(span("2099-01-01", "2099-01-02"), range).end, range.to - 1);
  assert.equal(weeksIn(range).length, (range.to - range.from) / 7);
  const months = monthsIn(RANGE);
  assert.deepEqual(months.map((month) => toIso(month.start)), ["2026-09-28", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01"]);
  assert.equal(months.at(-1).end, RANGE.to);
});

test("length in whole weeks or exact days, progress from the column", () => {
  assert.deepEqual(spanLength(span("2026-11-16", "2026-12-13")), { unit: "week", count: 4 });
  assert.deepEqual(spanLength(span("2026-11-16", "2026-11-18")), { unit: "day", count: 3 });
  const columns = [{ id: "todo", kind: "todo" }, { id: "doing", kind: "doing" }, { id: "qa", kind: "custom" }];
  assert.deepEqual(["todo", "doing", "qa", "gone", "done"].map((status) => progressOf({ status }, columns)), ["planned", "progress", "progress", "planned", "done"]);
});
