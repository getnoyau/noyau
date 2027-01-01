// SPDX-License-Identifier: AGPL-3.0-only
// Safety net: if the React bundle does not mount (browser too old, broken cache, missing asset),
// show a recovery panel. CSP forbids inline script, hence this file. It must parse on the oldest
// WebViews the apps install on (Chrome 52): no syntax newer than ES2016.
(function () {
  var DELAY = 8000;
  var loadFailed = false;
  window.addEventListener("error", function (event) {
    var tag = event.target && event.target.tagName;
    if (tag === "SCRIPT" || tag === "LINK") loadFailed = true;
  }, true);

  // Same minimums as the build target in vite.config.js.
  function outdatedAdvice() {
    var agent = navigator.userAgent;
    var ios = /(?:iPhone|iPad|iPod)[^)]* OS (\d+)_/.exec(agent);
    if (ios) return Number(ios[1]) < 16 ? "Update iOS to version 16 or later." : "";
    var chrome = /(?:Chrome|Chromium)\/(\d+)/.exec(agent);
    if (chrome) {
      if (Number(chrome[1]) >= 107) return "";
      return /Android/.test(agent) ? "Update Android System WebView or Chrome in the Play Store." : "Update your browser.";
    }
    var firefox = /Firefox\/(\d+)/.exec(agent);
    if (firefox) return Number(firefox[1]) < 104 ? "Update your browser." : "";
    var safari = /Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari/.exec(agent);
    return safari && Number(safari[1]) < 16 ? "Update Safari to version 16 or later." : "";
  }

  function reset() {
    var jobs = [];
    if (window.caches && caches.keys) jobs.push(caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) { return caches.delete(key); }));
    }));
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(navigator.serviceWorker.getRegistrations().then(function (list) {
        return Promise.all(list.map(function (registration) { return registration.unregister(); }));
      }));
    }
    Promise.all(jobs).catch(function () {}).then(function () {
      location.replace("/?reset=" + Date.now());
    });
  }

  function button(label, onclick, className) {
    var element = document.createElement("button");
    element.type = "button";
    if (className) element.className = className;
    element.textContent = label;
    element.onclick = onclick;
    return element;
  }

  function render() {
    if (window.__noyauMounted) return;
    var host = document.querySelector(".preboot span");
    if (!host) return;
    // Old engines know neither `inset` (before Chrome 87) nor CSS grid (before 57): the panel would sit in a corner.
    var screen = host.parentNode;
    screen.style.top = screen.style.right = screen.style.bottom = screen.style.left = "0";
    if (window.CSS && !window.CSS.supports("display", "grid")) {
      screen.style.display = host.style.display = "flex";
      screen.style.alignItems = screen.style.justifyContent = host.style.alignItems = "center";
      host.style.flexDirection = "column";
    }
    var advice = outdatedAdvice();
    // A service worker or a file that did not load are the cases where the cache can be at fault.
    var cacheSuspect = !advice && (loadFailed || Boolean(navigator.serviceWorker && navigator.serviceWorker.controller));
    var status = host.querySelector("small");
    if (status) status.style.display = "none";
    var note = document.createElement("small");
    note.className = "preboot-note";
    note.textContent = advice
      ? "This browser engine is too old to run Noyau. " + advice
      : cacheSuspect ? "Noyau did not load. Its cached files may be damaged." : "Noyau did not start.";
    var actions = document.createElement("div");
    actions.className = "preboot-actions";
    actions.appendChild(button("Try again", function () { location.reload(); }));
    if (cacheSuspect) actions.appendChild(button("Reset the app", reset, "danger"));
    host.appendChild(note);
    host.appendChild(actions);
  }

  if (new URLSearchParams(location.search).has("reset")) history.replaceState(null, "", "/");
  setTimeout(render, DELAY);
})();
