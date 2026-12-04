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

// Moment à venir : « aujourd'hui 18:00 », « demain 09:00 », « lundi 09:00 », « 3 déc. 09:00 ».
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
