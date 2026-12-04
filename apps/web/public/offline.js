// SPDX-License-Identifier: AGPL-3.0-only
// Page hors ligne autonome : langue et thème du compte, état explicite, relance automatique avec compte à rebours.
(function () {
  var root = document.documentElement;
  var store = function (key) { try { return localStorage.getItem(key); } catch (error) { return null; } };
  var known = ["fr", "en", "es", "de"];
  // Même règle que apps/web/src/i18n.js : choix enregistré, sinon première langue connue du navigateur, sinon l'anglais.
  var lang = store("noyau:lang");
  if (known.indexOf(lang) < 0) lang = (navigator.languages || [navigator.language]).map(function (tag) { return String(tag || "").toLowerCase().split("-")[0]; }).filter(function (id) { return known.indexOf(id) >= 0; })[0] || "en";
  var theme = store("noyau:theme");
  if (!theme) theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "noyau";
  root.dataset.theme = theme === "light" ? "light" : "noyau";
  root.lang = lang;
  var text = {
    fr: { networkTitle: "Pas de connexion réseau", networkLead: "Cet appareil n'est relié à aucun réseau. Noyau se reconnecte tout seul dès que le Wi-Fi ou les données mobiles reviennent.", waitNetwork: "Au retour du réseau", inSeconds: "Dans {0} s", checking: "Essai en cours…", language: "Langue" },
    en: { networkTitle: "No network connection", networkLead: "This device is not connected to any network. Noyau reconnects on its own as soon as Wi-Fi or mobile data comes back.", waitNetwork: "When the network is back", inSeconds: "In {0} s", checking: "Trying…", language: "Language" },
    es: { networkTitle: "Sin conexión de red", networkLead: "Este dispositivo no está conectado a ninguna red. Noyau se reconecta solo en cuanto vuelvan el wifi o los datos móviles.", waitNetwork: "Al volver la red", inSeconds: "En {0} s", checking: "Probando…", language: "Idioma" },
    de: { networkTitle: "Keine Netzwerkverbindung", networkLead: "Dieses Gerät ist mit keinem Netzwerk verbunden. Noyau verbindet sich von selbst wieder, sobald WLAN oder mobile Daten zurück sind.", waitNetwork: "Sobald das Netz zurück ist", inSeconds: "In {0} s", checking: "Versuch läuft…", language: "Sprache" },
  }[lang];
  var $ = function (id) { return document.getElementById(id); };
  var main = document.querySelector("main");
  var title = $("title"), lead = $("lead"), next = $("next"), retry = $("retry");
  document.querySelectorAll("[data-" + lang + "]").forEach(function (node) { node.textContent = node.getAttribute("data-" + lang); });
  var serverTitle = title.textContent, serverLead = lead.textContent;
  $("address").textContent = location.host;
  $("lang").value = lang;
  $("lang").setAttribute("aria-label", text.language);
  $("lang").addEventListener("change", function (event) { try { localStorage.setItem("noyau:lang", event.target.value); } catch (error) { /* stockage indisponible */ } location.reload(); });
  var delay = 2000, due = 0, busy = false;
  function online() { return navigator.onLine !== false; }
  function paint() {
    var net = online();
    main.dataset.state = net ? "server" : "network";
    title.textContent = net ? serverTitle : text.networkTitle;
    lead.textContent = net ? serverLead : text.networkLead;
    if (busy) next.textContent = text.checking;
    else if (!net) next.textContent = text.waitNetwork;
    else next.textContent = text.inSeconds.replace("{0}", Math.max(0, Math.ceil((due - Date.now()) / 1000)));
  }
  function schedule() { due = Date.now() + delay; delay = Math.min(delay * 2, 30000); paint(); }
  function attempt() {
    if (busy || !online()) return paint();
    busy = true; retry.disabled = true; paint();
    // N'importe quelle réponse prouve que le serveur répond : on recharge l'adresse demandée.
    fetch("/version.json", { cache: "no-store" }).then(function () { location.reload(); }, function () { busy = false; retry.disabled = false; schedule(); });
  }
  retry.addEventListener("click", function () { delay = 2000; attempt(); });
  window.addEventListener("online", function () { delay = 2000; attempt(); });
  window.addEventListener("offline", paint);
  setInterval(function () { if (!busy && online() && due && Date.now() >= due) attempt(); else paint(); }, 500);
  schedule();
})();
