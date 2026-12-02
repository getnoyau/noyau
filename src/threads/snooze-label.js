// SPDX-License-Identifier: AGPL-3.0-only
import { snoozeParts } from "../../shared/snooze-time.js";
import { LOCALE, tr, trCount } from "../i18n.js";

// 2026-11-29 is a Sunday: weekday names come from Intl in the reader's language.
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Display label of a stored preset key ("3 h", "tonight 19:00"); anything unreadable is shown as typed.
export function snoozeLabel(key, locale = LOCALE) {
  const parts = snoozeParts(key);
  if (!parts) return String(key || "");
  if (parts.unit) {
    const amount = new Intl.NumberFormat(locale).format(parts.amount);
    if (parts.unit === "m") return tr("{0} min", amount);
    if (parts.unit === "h") return trCount(parts.amount, "{0} heure", "{0} heures").replace(String(parts.amount), amount);
    if (parts.unit === "d") return trCount(parts.amount, "{0} jour", "{0} jours").replace(String(parts.amount), amount);
    return trCount(parts.amount, "{0} semaine", "{0} semaines").replace(String(parts.amount), amount);
  }
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(2026, 10, 29, parts.hours, parts.minutes));
  if (parts.day === "tonight") return tr("ce soir {0}", clock);
  if (parts.day === "tomorrow") return tr("demain {0}", clock);
  if (parts.day) return `${new Intl.DateTimeFormat(locale, { weekday: "long" }).format(new Date(2026, 10, 29 + WEEKDAYS.indexOf(parts.day)))} ${clock}`;
  return clock;
}
