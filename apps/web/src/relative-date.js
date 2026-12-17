// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE, tr } from "./i18n.js";

export function relativeDate(at, now = Date.now()) {
  if (!at) return "";
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return tr("common.justNow");
  if (minutes < 60) return tr("common.minAgo", minutes);
  const date = new Date(at);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const days = Math.floor((new Date(today.toDateString()) - new Date(date.toDateString())) / 86_400_000);
  if (days === 1) return tr("relative.yesterday");
  if (days < 7) return date.toLocaleDateString(LOCALE, { weekday: "long" });
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

// Upcoming moment: "today 18:00", "tomorrow 09:00", "Monday 09:00", "3 Dec 09:00".
export function upcomingDate(at, now = Date.now()) {
  if (!at) return "";
  const date = new Date(at);
  const today = new Date(now);
  const time = date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(date.toDateString()) - new Date(today.toDateString())) / 86_400_000);
  if (days === 0) return tr("relative.today", time);
  if (days === 1) return tr("common.tomorrow2", time);
  if (days > 1 && days < 7) return `${date.toLocaleDateString(LOCALE, { weekday: "long" })} ${time}`;
  return `${date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })} ${time}`;
}

// Distance from now in words: "in 5 hours", "3 days ago".
export function relativeToNow(at, now = Date.now()) {
  const formatter = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  const seconds = Math.round((new Date(at).getTime() - now) / 1000);
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}
