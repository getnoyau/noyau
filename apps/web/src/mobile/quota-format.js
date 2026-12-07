// SPDX-License-Identifier: AGPL-3.0-only
// Quotas on the phone home: short window labels and reset dates, in the app language.
const identity = (key, ...values) => key.replace(/\{(\d+)\}/g, (match, index) => values[index] ?? "");

// "5h", "5 h", "7 j", "7d" -> "5 h" / "7 j" in French, "5h" / "7d" in English, "7 d" in Spanish, "7 T" in German.
const DAY = { fr: "j", es: "d", de: "T" };
export function quotaWindowLabel(label, lang = "fr") {
  const match = /^\s*(\d+)\s*(h|j|d)\s*$/i.exec(String(label || ""));
  if (!match) return label || "";
  const hours = match[2].toLowerCase() === "h";
  return lang === "en" ? `${match[1]}${hours ? "h" : "d"}` : `${match[1]} ${hours ? "h" : DAY[lang] || "j"}`;
}

// Under an hour: "in 40 min"; under a day: "in 5 h"; under a week: day and time; beyond: short date.
export function quotaResetShort(value, { now = Date.now(), locale = "fr-FR", t = identity } = {}) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "";
  const minutes = Math.round((date.getTime() - now) / 60000);
  if (minutes <= 0) return t("Resets now");
  if (minutes < 60) return t("Resets in {0} min", minutes);
  if (minutes < 24 * 60) return t("Resets in {0}h", Math.round(minutes / 60));
  const options = minutes < 7 * 24 * 60 ? { weekday: "short", hour: "numeric" } : { day: "numeric", month: "short" };
  return t("Resets {0}", new Intl.DateTimeFormat(locale, options).format(date));
}
