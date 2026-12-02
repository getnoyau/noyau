// SPDX-License-Identifier: AGPL-3.0-only
// Le texte francais sert de cle (style gettext): une cle absente retombe sur le francais.
const STORAGE_KEY = "noyau:lang";
// Nom natif de chaque langue, comme le sélecteur du site getnoyau.com.
export const LANGUAGES = [
  { id: "fr", label: "Français", locale: "fr-FR" },
  { id: "en", label: "English", locale: "en-US" },
  { id: "es", label: "Español", locale: "es-ES" },
  { id: "de", label: "Deutsch", locale: "de-DE" },
];
const IDS = LANGUAGES.map((language) => language.id);
// Une table par langue, chargée à part : le français (clés) n'en télécharge aucune.
const TABLES = {
  en: () => import("./locales/en.json"),
  es: () => import("./locales/es.json"),
  de: () => import("./locales/de.json"),
};

// Langue passée dans l'adresse (?lang=, lien du site), sinon choisie sur cet appareil, sinon la première langue
// connue du navigateur, sinon l'anglais. La démo publique (data-default-lang) ignore le navigateur.
export function detectLanguage(stored, preferred = [], { asked = null, fallback = null } = {}) {
  if (IDS.includes(asked)) return asked;
  if (IDS.includes(stored)) return stored;
  if (IDS.includes(fallback)) return fallback;
  for (const tag of preferred) {
    const id = String(tag || "").toLowerCase().split("-")[0];
    if (IDS.includes(id)) return id;
  }
  return "en";
}

export function currentLanguage() {
  if (typeof window === "undefined") return "fr";
  let stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch {}
  const asked = new URLSearchParams(location.search).get("lang");
  // A language picked on getnoyau.com sticks for the rest of the visit.
  if (IDS.includes(asked) && asked !== stored) try { localStorage.setItem(STORAGE_KEY, asked); } catch {}
  return detectLanguage(stored, navigator.languages?.length ? navigator.languages : [navigator.language], { asked, fallback: document.documentElement.dataset.defaultLang || null });
}

export const LANGUAGE = currentLanguage();
export const LOCALE = LANGUAGES.find((language) => language.id === LANGUAGE).locale;
if (typeof document !== "undefined") document.documentElement.lang = LANGUAGE;

// Les modules lisent tr() dès leur chargement : la table est attendue ici (préchargée dès le HTML par public/theme-boot.js).
const table = TABLES[LANGUAGE] ? (await TABLES[LANGUAGE]().catch(() => null))?.default || null : null;

export function tr(key, ...values) {
  const text = table && Object.hasOwn(table, key) ? table[key] : key;
  return values.length ? text.replace(/\{(\d+)\}/g, (match, index) => (values[index] ?? "")) : text;
}

// Marque un texte traduit plus tard par tr(variable) (tableaux de libellés) : i18n-check le voit ainsi.
export const trKey = (key) => key;

// Pluriel selon la langue : le français garde le singulier pour 0 et 1 ; l'anglais, l'espagnol et l'allemand seulement pour 1.
export function isSingular(count, language = LANGUAGE) {
  return language === "fr" ? Math.abs(Number(count)) < 2 : Number(count) === 1;
}

export function trPlural(count, one, many) {
  return tr(isSingular(count) ? one : many);
}

// Idem, avec le nombre en {0} et les valeurs suivantes en {1}, {2}… (formes singulier puis pluriel).
export function trCount(count, one, many, ...values) {
  return tr(isSingular(count) ? one : many, count, ...values);
}

// Les textes sont evalues au chargement des modules: changer de langue recharge l'application.
export function setLanguage(next) {
  if (!IDS.includes(next) || next === LANGUAGE) return;
  try { localStorage.setItem(STORAGE_KEY, next); } catch {}
  // A ?lang= left in the address would override the new choice on reload.
  const url = new URL(window.location.href);
  if (url.searchParams.has("lang")) { url.searchParams.delete("lang"); window.location.replace(url.href); return; }
  window.location.reload();
}
