// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Snooze presets: durations ("3 heures", "30 min", "2 jours") or times ("21:00", "demain 9:00", "lundi 9h").
// French and English. Returns a timestamp in ms, or null if the text is not understood.

// Stored presets are language-neutral keys ("3 h", "tonight 19:00", "monday 9:00"), labelled in the reader's language on display.
export const DEFAULT_SNOOZE_PRESETS = ["1 h", "3 h", "tonight 19:00", "tomorrow 9:00", "monday 9:00"];

/** @type {Array<[RegExp, number, string]>} */
const UNITS = [
  [/^(m|min|mins|minute|minutes)$/, 60_000, "m"],
  [/^(h|heure|heures|hour|hours|hr|hrs)$/, 3_600_000, "h"],
  [/^(j|jour|jours|d|day|days)$/, 86_400_000, "d"],
  [/^(sem|semaine|semaines|w|week|weeks)$/, 7 * 86_400_000, "w"],
];
const UNIT_MS = Object.fromEntries(UNITS.map(([, ms, key]) => [key, ms]));
const DAYS = [
  ["dimanche", "sunday"], ["lundi", "monday"], ["mardi", "tuesday"], ["mercredi", "wednesday"],
  ["jeudi", "thursday"], ["vendredi", "friday"], ["samedi", "saturday"],
];

const clean = (text) => String(text || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");

// Reads a preset into { amount, unit } (unit m/h/d/w) or { day, hours, minutes } (day: "", "tonight", "tomorrow" or an English weekday).
export function snoozeParts(text) {
  const value = clean(text);
  if (!value) return null;
  const duration = value.match(/^(?:dans |in )?(\d+(?:[.,]\d+)?) ?([a-z]+)$/);
  // "9h" stuck together reads as a time; "9 h" or "dans 9h" as a duration.
  if (duration && !(duration[2] === "h" && /^\d+h$/.test(value))) {
    const unit = UNITS.find(([pattern]) => pattern.test(duration[2]));
    const amount = Number(duration[1].replace(",", "."));
    return unit && amount > 0 ? { amount, unit: unit[2] } : null;
  }
  const swapped = value.match(/^(.+?) (aujourd'hui|today|demain|tomorrow|[a-z]+di|[a-z]+day)$/);
  if (swapped) return snoozeParts(`${swapped[2]} ${swapped[1]}`);
  const match = value.match(/^(?:(aujourd'hui|today|ce soir|tonight|demain|tomorrow|[a-z]+) ?)?(?:a |at )?(\d{1,2})(?:[:h](\d{2})?)? ?(am|pm)?$/);
  if (!match) return null;
  let hours = Number(match[2]);
  const minutes = Number(match[3] || 0);
  if (match[4] === "pm" && hours < 12) hours += 12;
  if (match[4] === "am" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  const word = match[1];
  let day = "";
  if (word === "demain" || word === "tomorrow") day = "tomorrow";
  else if (word === "ce soir" || word === "tonight") day = "tonight";
  else if (word && !["aujourd'hui", "today"].includes(word)) {
    const weekday = DAYS.find((names) => names.includes(word));
    if (!weekday) return null;
    day = weekday[1];
  }
  return { day, hours, minutes };
}

// Language-neutral key of a preset typed in French or English, or null when it is not understood.
export function snoozeKey(text) {
  const parts = snoozeParts(text);
  if (!parts) return null;
  if (parts.unit) return `${parts.amount} ${parts.unit}`;
  const clock = `${parts.hours}:${String(parts.minutes).padStart(2, "0")}`;
  return parts.day ? `${parts.day} ${clock}` : clock;
}

// Stored presets from before neutral keys (« 1 heure », « ce soir 19:00 ») become keys; unreadable or repeated ones are dropped.
export function snoozeKeys(list, limit = 8) {
  return [...new Set((Array.isArray(list) ? list : []).map((item) => snoozeKey(String(item).slice(0, 40))).filter(Boolean))].slice(0, limit);
}

export function parseSnooze(text, now = Date.now()) {
  const parts = snoozeParts(text);
  if (!parts) return null;
  if (parts.unit) return now + Math.round(parts.amount * UNIT_MS[parts.unit]);
  const date = new Date(now);
  date.setHours(parts.hours, parts.minutes, 0, 0);
  if (parts.day === "tomorrow") date.setDate(date.getDate() + 1);
  else if (parts.day && parts.day !== "tonight") {
    let ahead = (DAYS.findIndex((names) => names[1] === parts.day) - date.getDay() + 7) % 7;
    if (ahead === 0) ahead = 7;
    date.setDate(date.getDate() + ahead);
  } else if (date.getTime() <= now) date.setDate(date.getDate() + 1);
  return date.getTime();
}

// Short wake-up label: "21:00", "demain 9:00", "lun. 9:00", then the date; or "Indefinitely" for indefinite snooze.
export function wakeLabel(value, now = Date.now(), locale = "fr-FR", words = { tomorrow: "demain" }) {
  if (value === "indefinite") return words.indefinite || "Indefinitely";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const days = Math.floor((new Date(date).setHours(0, 0, 0, 0) - today.getTime()) / 86_400_000);
  if (days <= 0) return clock;
  if (days === 1) return `${words.tomorrow} ${clock}`;
  if (days < 7) return `${new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date)} ${clock}`;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(date);
}
