// SPDX-License-Identifier: AGPL-3.0-only
import { relativeDate } from "../../relative-date.js";
import { tr } from "../../i18n.js";

const isDayOnly = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date || "");

// A day without time is read as local noon: midnight UTC would show the day before west of Greenwich.
export const reportTime = (date) => Date.parse(isDayOnly(date) ? `${date}T12:00:00` : date) || 0;

// "14:05" today, then "Yesterday", "Monday", "3 Dec"; a report dated without a time never shows one.
export function reportWhen(date, now = Date.now()) {
  const at = reportTime(date);
  return isDayOnly(date) && new Date(at).toDateString() === new Date(now).toDateString() ? tr("common.today") : relativeDate(at, now);
}
