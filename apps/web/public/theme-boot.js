// SPDX-License-Identifier: AGPL-3.0-only
// Applies the profile theme and appearance before the first render: no flash at startup (full logic in apps/web/src/appearance.js).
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
  root.dataset.persona = /^(builder|team)$/.test(look.persona) ? look.persona : "developer";
} catch { /* storage unavailable: default theme */ }
// Wide screens scale up before the first paint (same steps as src/shell/root-scale.js, which takes over on load).
try {
  var width = /\b(Chrome|Chromium)\//.test(navigator.userAgent) && !/\bFirefox\//.test(navigator.userAgent) ? window.innerWidth : 0, scale = width >= 3200 ? 1.5 : width >= 2400 ? 1.25 : width >= 2200 ? 1.1 : 1;
  if (scale !== 1) { document.documentElement.style.zoom = String(scale); document.documentElement.style.setProperty("--ny-zoom", String(scale)); }
} catch { /* no zoom: normal size */ }
// Preloads the language table (addresses written into the meta at build time): same rule as src/i18n.js.
try {
  var tables = JSON.parse((document.querySelector('meta[name="noyau-language-tables"]') || {}).content || "{}");
  var known = ["fr", "en", "es", "de"];
  var asked = new URLSearchParams(location.search).get("lang");
  var lang = known.indexOf(asked) >= 0 ? asked : localStorage.getItem("noyau:lang");
  if (known.indexOf(lang) < 0 && known.indexOf(root.dataset.defaultLang) >= 0) lang = root.dataset.defaultLang;
  if (known.indexOf(lang) < 0) lang = (navigator.languages || [navigator.language]).map(function (tag) { return String(tag || "").toLowerCase().split("-")[0]; }).filter(function (id) { return known.indexOf(id) >= 0; })[0] || "en";
  // The pre-boot step (index.html) shows in this language, through CSS.
  root.dataset.bootLang = lang;
  // English is always loaded too: it backs up any key missing from the chosen table.
  [lang, "en"].filter(function (id, index, list) { return tables[id] && list.indexOf(id) === index; }).forEach(function (id) {
    var link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = tables[id];
    document.head.appendChild(link);
  });
} catch { /* no preload: i18n.js loads the table itself */ }
