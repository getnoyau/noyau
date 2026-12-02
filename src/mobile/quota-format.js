// SPDX-License-Identifier: AGPL-3.0-only
// Quotas sur l'accueil téléphone : libellés de fenêtre et dates de reset courts, dans la langue de l'app.
const identity = (key, ...values) => key.replace(/\{(\d+)\}/g, (match, index) => values[index] ?? "");

// « 5h », « 5 h », « 7 j », « 7d » → « 5 h » / « 7 j » en français, « 5h » / « 7d » en anglais, « 7 d » en espagnol, « 7 T » en allemand.
const DAY = { fr: "j", es: "d", de: "T" };
export function quotaWindowLabel(label, lang = "fr") {
  const match = /^\s*(\d+)\s*(h|j|d)\s*$/i.exec(String(label || ""));
  if (!match) return label || "";
  const hours = match[2].toLowerCase() === "h";
  return lang === "en" ? `${match[1]}${hours ? "h" : "d"}` : `${match[1]} ${hours ? "h" : DAY[lang] || "j"}`;
}

// Moins d'une heure : « dans 40 min » ; moins d'un jour : « dans 5 h » ; moins d'une semaine : jour et heure ; au-delà : date courte.
export function quotaResetShort(value, { now = Date.now(), locale = "fr-FR", t = identity } = {}) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "";
  const minutes = Math.round((date.getTime() - now) / 60000);
  if (minutes <= 0) return t("Renouvellement imminent");
  if (minutes < 60) return t("Renouvelé dans {0} min", minutes);
  if (minutes < 24 * 60) return t("Renouvelé dans {0} h", Math.round(minutes / 60));
  const options = minutes < 7 * 24 * 60 ? { weekday: "short", hour: "numeric" } : { day: "numeric", month: "short" };
  return t("Renouvelé {0}", new Intl.DateTimeFormat(locale, options).format(date));
}
