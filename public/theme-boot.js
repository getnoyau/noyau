// SPDX-License-Identifier: AGPL-3.0-only
// Applique le theme et l'apparence du profil avant le premier rendu: pas de flash au demarrage (logique complete dans src/appearance.js).
try {
  var root = document.documentElement;
  var theme = localStorage.getItem("noyau:theme") || "noyau";
  var look = JSON.parse(localStorage.getItem("noyau:appearance") || "null") || {};
  if (look.mode === "system" && window.matchMedia) theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? (theme === "light" ? "noyau" : theme) : "light";
  root.dataset.theme = theme;
  if (/^(compact|spacious)$/.test(look.density)) root.dataset.density = look.density;
  if (/^(system|serif|mono)$/.test(look.font)) root.dataset.font = look.font;
  if (/^(wide|full)$/.test(look.threadWidth)) root.dataset.threadWidth = look.threadWidth;
  if (/^(small|large)$/.test(look.threadText)) root.dataset.threadText = look.threadText;
} catch { /* stockage indisponible: theme par defaut */ }
// Précharge la table de langue (adresses écrites au build dans la meta) : même règle que src/i18n.js.
try {
  var tables = JSON.parse((document.querySelector('meta[name="noyau-language-tables"]') || {}).content || "{}");
  var known = ["fr", "en", "es", "de"];
  var asked = new URLSearchParams(location.search).get("lang");
  var lang = known.indexOf(asked) >= 0 ? asked : localStorage.getItem("noyau:lang");
  if (known.indexOf(lang) < 0 && known.indexOf(root.dataset.defaultLang) >= 0) lang = root.dataset.defaultLang;
  if (known.indexOf(lang) < 0) lang = (navigator.languages || [navigator.language]).map(function (tag) { return String(tag || "").toLowerCase().split("-")[0]; }).filter(function (id) { return known.indexOf(id) >= 0; })[0] || "en";
  // Le pré-démarrage (index.html) affiche son étape dans cette langue, en CSS.
  root.dataset.bootLang = lang;
  if (tables[lang]) {
    var link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = tables[lang];
    document.head.appendChild(link);
  }
} catch { /* pas de préchargement : i18n.js charge la table lui-même */ }
