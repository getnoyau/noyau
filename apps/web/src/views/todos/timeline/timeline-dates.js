// SPDX-License-Identifier: AGPL-3.0-only
// Timeline arithmetic on whole days (days since 1970-01-01, UTC), so a time zone or a clock change never shifts a bar.
const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const PAST_PADDING_DAYS = 42;
const FUTURE_PADDING_DAYS = 112;
// A mistyped year must not create a timeline centuries wide: bars beyond this stop at the edge.
const MAX_PAST_DAYS = 730;
const MAX_FUTURE_DAYS = 1_095;
export const DEFAULT_SPAN_DAYS = 7;

export const toDay = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const toIso = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
// 1970-01-01 was a Thursday.
export const mondayOf = (day) => day - ((((day + 3) % WEEK_DAYS) + WEEK_DAYS) % WEEK_DAYS);

const isoDay = (value) => {
  const day = value ? toDay(String(value).slice(0, 10)) : Number.NaN;
  return Number.isNaN(day) ? null : day;
};

// First and last day of a task, both included; null without any date. One date alone is a one-day bar.
export function taskSpan(todo) {
  const start = isoDay(todo.startDate);
  const end = isoDay(todo.dueDate);
  if (start === null && end === null) return null;
  return { start: Math.min(start ?? end, end ?? start), end: end ?? start };
}

// Fields to save for a new span. A task with a single date keeps a single date until its bar is stretched.
export function spanChanges(todo, span) {
  if (span.start === span.end) {
    if (todo.dueDate && !todo.startDate) return { dueDate: toIso(span.end) };
    if (todo.startDate && !todo.dueDate) return { startDate: toIso(span.start) };
  }
  return { startDate: toIso(span.start), dueDate: toIso(span.end) };
}

// edge: "move" shifts the whole bar, "start" and "end" resize it (one day at least).
export function shiftSpan(span, edge, days, range) {
  if (edge === "start") return { ...span, start: Math.max(range.from, Math.min(span.start + days, span.end)) };
  if (edge === "end") return { ...span, end: Math.min(range.to - 1, Math.max(span.end + days, span.start)) };
  const shift = Math.max(range.from - span.start, Math.min(days, range.to - 1 - span.end));
  return { start: span.start + shift, end: span.end + shift };
}

// Whole weeks around today and every task; `to` is excluded.
export function timelineRange(spans, today) {
  const from = Math.min(today, ...spans.map((span) => span.start));
  const to = Math.max(today, ...spans.map((span) => span.end));
  return {
    from: mondayOf(Math.max(from, today - MAX_PAST_DAYS) - PAST_PADDING_DAYS),
    to: mondayOf(Math.min(to, today + MAX_FUTURE_DAYS) + FUTURE_PADDING_DAYS) + WEEK_DAYS,
  };
}

export function clampSpan(span, range) {
  const clamp = (day) => Math.min(range.to - 1, Math.max(range.from, day));
  return { start: clamp(span.start), end: clamp(span.end) };
}

export function weeksIn({ from, to }) {
  return Array.from({ length: (to - from) / WEEK_DAYS }, (_, index) => from + index * WEEK_DAYS);
}

export function monthsIn({ from, to }) {
  const months = [];
  let start = from;
  while (start < to) {
    const date = new Date(start * DAY_MS);
    const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY_MS;
    months.push({ start, end: Math.min(next, to) });
    start = next;
  }
  return months;
}

// { unit, count }: whole weeks read better than "28 days"; anything else stays exact.
export function spanLength({ start, end }) {
  const days = end - start + 1;
  return days % WEEK_DAYS === 0 ? { unit: "week", count: days / WEEK_DAYS } : { unit: "day", count: days };
}

// planned | progress | done, from the task's column; a task whose column is gone counts as planned, as on the board.
export function progressOf(todo, columns) {
  if (todo.status === "done" || todo.completed) return "done";
  const column = columns.find((item) => item.id === todo.status);
  return !column || column.id === "todo" || column.kind === "todo" ? "planned" : "progress";
}
