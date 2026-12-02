// SPDX-License-Identifier: AGPL-3.0-only
// Horodatage compact des messages : heure seule aujourd'hui, jour + heure cette semaine, date seule avant.
const cache = new Map();
const format = (locale, options) => {
  const key = `${locale}|${JSON.stringify(options)}`;
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(locale, options));
  return cache.get(key);
};
const TIME = { timeStyle: "short" };
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

export function messageTime(at, locale, now = Date.now()) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / 86400000);
  if (days <= 0) return format(locale, TIME).format(date);
  if (days < 7) return `${format(locale, { weekday: "short" }).format(date)} ${format(locale, TIME).format(date)}`;
  if (date.getFullYear() === new Date(now).getFullYear()) return format(locale, { day: "numeric", month: "short" }).format(date);
  return format(locale, { day: "numeric", month: "short", year: "numeric" }).format(date);
}

export function messageTimeFull(at, locale) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : format(locale, { dateStyle: "full", timeStyle: "short" }).format(date);
}

export function messageTimeIso(at) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
