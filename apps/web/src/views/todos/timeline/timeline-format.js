// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE, tr, trCount } from "../../../i18n.js";
import { spanLength } from "./timeline-dates.js";

const DAY_MS = 86_400_000;
const formatter = (options) => {
  const format = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", ...options });
  return (day) => format.format(day * DAY_MS);
};

export const dayNumber = formatter({ day: "numeric" });
export const dayAndMonth = formatter({ day: "numeric", month: "short" });
const monthShort = formatter({ month: "short" });
const monthAndYear = formatter({ month: "short", year: "numeric" });
const isJanuary = (day) => new Date(day * DAY_MS).getUTCMonth() === 0;

export const monthLabel = (day) => (isJanuary(day) ? monthAndYear(day) : monthShort(day));

// "Nov 16 – Dec 13 · 4 wks"
export function spanLabel(span) {
  const { unit, count } = spanLength(span);
  const length = unit === "week" ? trCount(count, "todos.timelineWeek", "todos.timelineWeeks") : trCount(count, "todos.timelineDay", "todos.timelineDays");
  return `${span.start === span.end ? dayAndMonth(span.start) : `${dayAndMonth(span.start)} – ${dayAndMonth(span.end)}`} · ${length}`;
}

export const PROGRESS_LABELS = { planned: tr("projects.planned"), progress: tr("common.progress"), done: tr("common.done") };
