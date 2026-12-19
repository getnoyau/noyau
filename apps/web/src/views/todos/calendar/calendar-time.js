// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE } from "../../../i18n.js";
import { localIsoDate } from "../todo-helpers.js";

export const DAY_MINUTES = 24 * 60;
export const SNAP_MINUTES = 15;
// A task has a due time but no length: it takes one hour on the grid.
export const EVENT_MINUTES = 60;
const DAYS_PER_WEEK = 7;
// Midday avoids a date shift when the clocks change.
const MIDDAY_HOUR = 12;

export function isoToDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day, MIDDAY_HOUR);
}

export function addDays(iso, count) {
  const date = isoToDate(iso);
  date.setDate(date.getDate() + count);
  return localIsoDate(date);
}

export function startOfWeek(iso) {
  return addDays(iso, -((isoToDate(iso).getDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK));
}

export const daysFrom = (iso, count) => Array.from({ length: count }, (_, index) => addDays(iso, index));

export function parseTime(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function toTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function snapMinutes(minutes, step = SNAP_MINUTES) {
  return Math.max(0, Math.min(DAY_MINUTES - SNAP_MINUTES, Math.round(minutes / step) * step));
}

// Where a block starts on the grid: a late task still shows whole above midnight.
export const blockStart = (minutes) => Math.min(minutes, DAY_MINUTES - EVENT_MINUTES);

// Share of the day left uncovered by each deeper block, at most: the deepest one keeps the rest.
const CASCADE_STEP = 0.3;
const CASCADE_MAX_SHIFT = 0.6;
// The title line of a covered block stays visible above the next one from this gap on.
const TITLE_MINUTES = 30;

// Overlapping tasks: later ones lie over the earlier ones, shifted to the right, and every title stays visible.
// Tasks that start almost together would hide a title that way: their group sits side by side instead.
// left and width are shares of the day.
export function layoutOverlaps(events) {
  const result = new Map();
  let group = [];
  let columnEnds = [];
  const closeGroup = () => {
    const columns = columnEnds.length;
    const isCascade = columns > 1 && group.every((event, index) => !index || event.start - group[index - 1].start >= TITLE_MINUTES);
    const shift = Math.min(CASCADE_STEP, CASCADE_MAX_SHIFT / Math.max(1, columns - 1));
    for (const { id, column } of group) {
      if (isCascade) result.set(id, { left: column * shift, width: 1 - column * shift, isCascade });
      else result.set(id, { left: column / columns, width: 1 / columns, isCascade });
    }
    group = [];
    columnEnds = [];
  };
  for (const { id, minutes } of [...events].sort((a, b) => a.minutes - b.minutes || a.id.localeCompare(b.id))) {
    const start = blockStart(minutes);
    if (columnEnds.length && columnEnds.every((end) => end <= start)) closeGroup();
    const free = columnEnds.findIndex((end) => end <= start);
    const column = free < 0 ? columnEnds.length : free;
    columnEnds[column] = start + EVENT_MINUTES;
    group.push({ id, column, start });
  }
  closeGroup();
  return result;
}

// Keyboard move: left and right change the day, up and down the time. null when the key does not move a task.
export function moveByKey({ dueDate, dueTime }, key, isLargeStep = false) {
  if (key === "ArrowLeft") return { dueDate: addDays(dueDate, -1), dueTime };
  if (key === "ArrowRight") return { dueDate: addDays(dueDate, 1), dueTime };
  const direction = key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
  const minutes = parseTime(dueTime);
  if (!direction || minutes === null) return null;
  return { dueDate, dueTime: toTime(snapMinutes(minutes + direction * (isLargeStep ? EVENT_MINUTES : SNAP_MINUTES))) };
}

const formatters = new Map();
const formatter = (options) => {
  const key = JSON.stringify(options);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(LOCALE, options));
  return formatters.get(key);
};
const atMinutes = (minutes) => new Date(2026, 0, 1, Math.floor(minutes / 60), minutes % 60);

export const timeLabel = (minutes) => formatter(minutes % 60 ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" }).format(atMinutes(minutes));
// "8:30" and " AM" apart: a narrow block keeps only the first part.
export function timeParts(minutes) {
  const label = timeLabel(minutes);
  const period = formatter({ hour: "numeric" }).formatToParts(atMinutes(minutes)).find((part) => part.type === "dayPeriod")?.value;
  const index = period ? label.indexOf(period) : -1;
  return index > 0 ? { clock: label.slice(0, index), period: label.slice(index) } : { clock: label, period: "" };
}
export const clockLabel = (minutes) => formatter({ hour: "numeric", minute: "2-digit" }).formatToParts(atMinutes(minutes)).filter((part) => part.type !== "dayPeriod").map((part) => part.value).join("").trim();
export const weekdayLabel = (iso) => formatter({ weekday: "short" }).format(isoToDate(iso));
export const dayLabel = (iso) => formatter({ weekday: "short", month: "short", day: "numeric" }).format(isoToDate(iso));
export const longDayLabel = (iso) => formatter({ weekday: "long", month: "long", day: "numeric" }).format(isoToDate(iso));
export const rangeLabel = (from, to) => formatter({ month: "short", day: "numeric" }).formatRange(isoToDate(from), isoToDate(to));
export function monthLabel(from, to = from) {
  const label = formatter({ month: "long", year: "numeric" }).formatRange(isoToDate(from), isoToDate(to));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
export const whenLabel = ({ dueDate, dueTime }) => [dayLabel(dueDate), dueTime && timeLabel(parseTime(dueTime))].filter(Boolean).join(" · ");
