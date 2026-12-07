// SPDX-License-Identifier: AGPL-3.0-only
// Single script of getnoyau.com (external for the CSP): no third-party calls, no trackers.
(function () {
  var html = document.documentElement;
  function $(selector, root) { return (root || document).querySelector(selector); }
  function $$(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function copyText(button, text) {
    var label = button.textContent;
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(function () { button.textContent = button.dataset.copied; setTimeout(function () { button.textContent = label; }, 2000); });
  }

  // Theme: dark by default; header and footer button, remembered from page to page.
  $$(".theme").forEach(function (toggle) {
    toggle.addEventListener("click", function () {
      var now = html.dataset.theme || "dark";
      var next = now === "light" ? "dark" : "light";
      html.dataset.theme = next;
      try { localStorage.setItem("noyau-site-theme", next); } catch (e) {}
    });
  });

  // Dropdown menus (phone menu, languages): closed on a link click, a click elsewhere and on Escape.
  var menus = $$("details.menu, details.langs, details.nav-dd");
  menus.forEach(function (menu) { $$("a", menu).forEach(function (a) { a.addEventListener("click", function () { menu.open = false; }); }); });
  document.addEventListener("click", function (event) { menus.forEach(function (menu) { if (menu.open && !menu.contains(event.target)) menu.open = false; }); });
  document.addEventListener("keydown", function (event) { if (event.key === "Escape") menus.forEach(function (menu) { if (menu.open) { menu.open = false; $("summary", menu).focus(); } }); });

  // One-command install box.
  $$(".install-box").forEach(function (box) {
    var code = $("code", box), copy = $(".copy", box);
    $$("[role=tab]", box).forEach(function (tab) {
      tab.addEventListener("click", function () {
        $$("[role=tab]", box).forEach(function (t) { t.setAttribute("aria-selected", String(t === tab)); });
        code.textContent = tab.dataset.cmd;
      });
    });
    copy.addEventListener("click", function () { copyText(copy, code.textContent); });
  });
  $$("[data-copy-target]").forEach(function (button) { button.addEventListener("click", function () { copyText(button, $("#" + button.dataset.copyTarget).textContent); }); });

  // Visitor's system: the home button downloads its installer directly, its download card comes first.
  var ua = navigator.userAgent, mobileUa = /iPhone|iPad|Android/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
  var detected = mobileUa ? "" : /Windows/.test(ua) ? "windows" : /Mac/.test(ua) ? "macos" : /Linux|X11|CrOS/.test(ua) ? "linux" : "";
  $$("[data-os-download]").forEach(function (link) {
    var href = detected && link.getAttribute("data-dl-" + detected), label = $(".dl-label", link);
    if (!href) return;
    link.href = href; link.setAttribute("download", "");
    if (label) label.textContent = link.getAttribute("data-dl-label-" + detected);
    var icon = $('.dl-os[data-os="' + detected + '"]', link);
    if (icon) icon.hidden = false;
  });
  var card = $('.dl-card[data-os="' + (mobileUa ? "mobile" : detected) + '"]');
  if (card) card.classList.add("is-detected");

  // Download: one system at a time, the visitor's by default; without script, everything stays shown.
  var systems = $(".systems");
  if (systems) {
    var show = function (id) {
      $$(".os-tab", systems).forEach(function (tab) { tab.setAttribute("aria-current", String(tab.dataset.os === id)); });
      $$(".os", systems).forEach(function (panel) { panel.hidden = panel.dataset.os !== id; });
    };
    systems.classList.add("is-tabs");
    $$(".os h2", systems).forEach(function (title) { title.classList.add("sr"); });
    if (detected) { var mark = $('.os-tab[data-os="' + detected + '"] .detected', systems); if (mark) mark.hidden = false; }
    var wanted = location.hash.slice(1);
    show($('.os[data-os="' + wanted + '"]', systems) ? wanted : detected || "linux");
    $$(".os-tab", systems).forEach(function (tab) {
      tab.addEventListener("click", function (event) { event.preventDefault(); show(tab.dataset.os); history.replaceState(null, "", "#" + tab.dataset.os); });
    });
  }

  // Docs code blocks: Copy button.
  var article = $(".doc-body");
  if (article) {
    $$("pre", article).forEach(function (pre) {
      var button = document.createElement("button");
      button.type = "button"; button.className = "pre-copy"; button.textContent = article.dataset.copy; button.dataset.copied = article.dataset.copied;
      button.addEventListener("click", function () { copyText(button, $("code", pre).textContent); });
      pre.appendChild(button);
    });
  }

  // Docs search: the site's static index, loaded on the first keystroke.
  $$(".doc-search").forEach(function (box) {
    var input = $("input", box), list = $(".results", box), index = null, loading = null, active = -1;
    var load = function () {
      if (!loading) loading = fetch(box.dataset.index).then(function (response) { return response.json(); }).then(function (data) { index = data; });
      return loading;
    };
    var fold = function (text) { return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); };
    var render = function () {
      var query = fold(input.value.trim());
      list.textContent = "";
      active = -1;
      if (!query || !index) { list.hidden = true; return; }
      var terms = query.split(/\s+/);
      var hits = index.map(function (entry) {
        var title = fold(entry.t), heading = fold(entry.h || ""), text = fold(entry.x), score = 0;
        for (var i = 0; i < terms.length; i++) {
          var term = terms[i], found = false;
          if (title.indexOf(term) >= 0) { score += 6; found = true; }
          if (heading.indexOf(term) >= 0) { score += 4; found = true; }
          if (text.indexOf(term) >= 0) { score += 1; found = true; }
          if (!found) return null;
        }
        return { entry: entry, score: score - (entry.h ? 0 : -1) };
      }).filter(Boolean).sort(function (a, b) { return b.score - a.score; }).slice(0, 8);
      if (!hits.length) {
        var empty = document.createElement("li"); empty.className = "empty"; empty.textContent = box.dataset.empty; list.appendChild(empty);
      }
      hits.forEach(function (hit) {
        var item = document.createElement("li"), link = document.createElement("a"), title = document.createElement("b"), text = document.createElement("span");
        link.href = hit.entry.u;
        title.textContent = hit.entry.h ? hit.entry.t + " › " + hit.entry.h : hit.entry.t;
        var plain = hit.entry.x, at = fold(plain).indexOf(terms[0]);
        text.textContent = (at > 40 ? "…" + plain.slice(at - 30, at + 110) : plain.slice(0, 140)) + "…";
        link.appendChild(title); link.appendChild(text); item.appendChild(link); list.appendChild(item);
      });
      list.hidden = false;
    };
    var move = function (step) {
      var links = $$("a", list);
      if (!links.length) return;
      active = (active + step + links.length) % links.length;
      links.forEach(function (link, i) { link.classList.toggle("is-active", i === active); });
      links[active].scrollIntoView({ block: "nearest" });
    };
    input.addEventListener("focus", load);
    input.addEventListener("input", function () { load().then(render); });
    input.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
      else if (event.key === "Enter") { var links = $$("a", list); if (links.length) { event.preventDefault(); location.href = links[Math.max(active, 0)].href; } }
      else if (event.key === "Escape") { input.value = ""; list.hidden = true; }
    });
    document.addEventListener("click", function (event) { if (!box.contains(event.target)) list.hidden = true; });
  });
  document.addEventListener("keydown", function (event) {
    var input = $(".doc-search input");
    if (input && event.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { event.preventDefault(); input.focus(); }
  });

  // Videos (feature page loops): loaded after the page, never played if the visitor reduces motion.
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $$(".video").forEach(function (box) {
    var nativePlayer = $("video:not([data-src])", box);
    if (nativePlayer) {
      if (!still) addEventListener("load", function () { nativePlayer.play().catch(function () {}); });
      return;
    }
    var video = $("video[data-src]", box), button = $(".play:not(.full)", box), fullButton = $(".full", box);
    if (!video || !button) return;
    var sync = function () { button.setAttribute("aria-pressed", String(!video.paused)); button.setAttribute("aria-label", video.paused ? button.dataset.play : button.dataset.pause); };
    var load = function () { if (!video.src) video.src = video.dataset.src; };
    var play = function () { load(); video.play().catch(function () {}); };
    video.addEventListener("play", sync); video.addEventListener("pause", sync);
    button.addEventListener("click", function () { if (video.paused) play(); else video.pause(); });
    if (!still && box.classList.contains("clip") && "IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) { entries.forEach(function (entry) { if (entry.isIntersecting) play(); else if (!video.paused) video.pause(); }); }, { threshold: 0.15 }).observe(box);
    } else if (!still) addEventListener("load", play);
    // Full screen: standard API, otherwise iOS's native player (webkitEnterFullscreen); double-click too.
    var full = function () {
      load();
      if (video.requestFullscreen) video.requestFullscreen().catch(function () {});
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      video.play().catch(function () {});
    };
    if (fullButton) fullButton.addEventListener("click", full);
    video.addEventListener("dblclick", full);
  });

  // Phone section: the capture loads and plays only while on screen.
  $$(".mobile-phone video[data-src]").forEach(function (v) {
    if (still || !("IntersectionObserver" in window)) { v.src = v.getAttribute("data-src"); v.controls = still; return; }
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          if (!v.getAttribute("src")) v.src = v.getAttribute("data-src");
          var p = v.play(); if (p && p.catch) p.catch(function () {});
        } else v.pause();
      });
    }, { threshold: 0.25 }).observe(v);
  });
  // Homepage showcase: each tab plays its motion clip from the start and its end always moves to the next tab, looping
  // after the last one; only pause stops it. The player bar seeks, pauses and speeds up. Without clips: still captures.
  $$(".showcase").forEach(function (box) {
    var tabs = $$('[role="tab"]', box);
    if (!tabs.length) return;
    var frame = $(".sc-frame", box);
    // getClientRects, not offsetParent: a full-screen frame is fixed and has no offsetParent.
    var clips = function () { return Boolean(frame) && frame.getClientRects().length > 0 && !still; };
    var rate = 1, ctl = $(".sc-ctl", box);
    var shown = function () { return bare || $("#sc-pane-" + box.getAttribute("data-on") + " video", box); };
    var phoneShown = function () { return $('.sc-phone [data-pane="' + box.getAttribute("data-on") + '"] video', box); };
    var current = function () { return tabs.findIndex(function (tab) { return tab.getAttribute("aria-selected") === "true"; }); };
    function syncPhoneTime(pv, t) {
      if (!pv) return;
      var apply = function () {
        try {
          var max = pv.duration ? Math.max(0, pv.duration - 0.05) : t;
          pv.currentTime = Math.max(0, Math.min(max, t));
        } catch (e) {}
      };
      if (pv.readyState >= 1) apply();
      else pv.addEventListener("loadedmetadata", apply, { once: true });
    }
    // A bare video in full screen (iPhone player, browser's own full screen) cannot show another pane: it plays the next clips itself.
    var bare = null, bareAt = -1, bareHome = "";
    var clipSrc = function (index) { var v = $("#" + tabs[index].getAttribute("aria-controls") + " video", box); return v ? v.getAttribute("src") || v.currentSrc : ""; };
    function bareNext() {
      if (bareAt + 1 >= tabs.length) return;
      var j = bareAt + 1, src = clipSrc(j);
      if (!src) return;
      bareAt = j; bare.src = src; bare.playbackRate = rate;
      var p = bare.play(); if (p && p.catch) p.catch(function () {});
    }
    function bareBegin(v, i) { if (bare === v) return; bare = v; bareAt = i; bareHome = v.getAttribute("src") || ""; }
    function bareEnd() {
      if (!bare) return;
      var v = bare, at = bareAt, t = v.currentTime;
      bare = null;
      if (v.getAttribute("src") !== bareHome) { v.src = bareHome; v.load(); }
      select(at);
      var target = shown();
      if (target && t) { var seekTo = function () { try { target.currentTime = Math.min(t, (target.duration || t) - 0.05); } catch (e) {} }; if (target.readyState >= 1) seekTo(); else target.addEventListener("loadedmetadata", seekTo, { once: true }); }
      if (t) syncPhoneTime(phoneShown(), t);
    }
    function sync() {
      var key = box.getAttribute("data-on");
      $$(".sc-frame video", box).forEach(function (v) {
        if (v === bare) { v.playbackRate = rate; return; }
        var on = clips() && !document.hidden && !box.classList.contains("paused") && v.closest(".sc-pane").id === "sc-pane-" + key;
        v.playbackRate = rate;
        if (!on) { v.pause(); return; }
        if (v.preload === "none") v.preload = "auto";
        var p = v.play(); if (p && p.catch) p.catch(function () {});
      });
      var main = shown();
      $$(".sc-phone video", box).forEach(function (pv) {
        var on = clips() && !bare && !document.hidden && !box.classList.contains("paused") && pv.closest(".sc-pane").getAttribute("data-pane") === key;
        pv.playbackRate = rate;
        if (!on) { pv.pause(); return; }
        if (pv.preload === "none") pv.preload = "auto";
        if (main && pv.readyState >= 1 && Math.abs(pv.currentTime - main.currentTime) > 0.25) syncPhoneTime(pv, main.currentTime);
        var p = pv.play(); if (p && p.catch) p.catch(function () {});
      });
    }
    function select(index, focus) {
      var key = tabs[index].id.replace("sc-tab-", "");
      tabs.forEach(function (tab, i) { tab.setAttribute("aria-selected", i === index ? "true" : "false"); tab.tabIndex = i === index ? 0 : -1; });
      $$(".sc-pane", box).forEach(function (pane) { pane.classList.toggle("on", pane.id === "sc-pane-" + key || pane.getAttribute("data-pane") === key); });
      box.setAttribute("data-on", key);
      var title = $(".sc-title span", box);
      if (title) title.textContent = $("span", tabs[index]).firstChild.textContent;
      // A tab without a phone capture hides the phone frame instead of leaving it empty.
      box.classList.toggle("no-phone", !$('.sc-phone [data-pane="' + key + '"]', box));
      box.classList.remove("paused");
      if (focus) tabs[index].focus();
      var v = $("#sc-pane-" + key + " video", box);
      if (v) { try { v.currentTime = 0; } catch (e) {} }
      var pv = $('.sc-phone [data-pane="' + key + '"] video', box);
      if (pv) { try { pv.currentTime = 0; } catch (e) {} }
      sync();
    }
    // Clip end and progress bar end can both fire: only the first one advances. Stop at the last tab instead of looping endlessly.
    function next(i) {
      if (current() !== i || box.classList.contains("paused")) return;
      if (i + 1 < tabs.length) select(i + 1);
      else { box.classList.add("paused"); sync(); }
    }
    tabs.forEach(function (tab, i) {
      var v = $("#" + tab.getAttribute("aria-controls") + " video", box);
      tab.addEventListener("click", function () { select(i); });
      tab.addEventListener("keydown", function (event) {
        var step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        event.preventDefault(); select((current() + step + tabs.length) % tabs.length, true);
      });
      $("i", tab).addEventListener("animationend", function () { if (!v || !clips()) next(i); });
      if (!v) return;
      if (still) { v.controls = true; return; }
      v.addEventListener("loadedmetadata", function () { if (v.duration) tab.style.setProperty("--sc-d", v.duration + "s"); });
      v.addEventListener("ended", function () { if (bare === v) bareNext(); else next(i); });
      v.addEventListener("webkitbeginfullscreen", function () { bareBegin(v, i); });
      v.addEventListener("webkitendfullscreen", bareEnd);
    });
    if (still) { box.classList.add("still"); return; }
    box.classList.add("auto");
    if (ctl) {
      var seek = $("input", ctl), time = $(".sc-time", ctl), playButton = $('[data-act="play"]', ctl), rateButton = $('[data-act="rate"]', ctl);
      var jump = function (v, to) {
        if (!v.duration) return;
        var t = Math.max(0, Math.min(v.duration - 0.05, to));
        v.currentTime = t;
        syncPhoneTime(phoneShown(), t);
      };
      ctl.addEventListener("click", function (event) {
        var button = event.target.closest("button"), v = shown();
        if (!button || !v) return;
        var act = button.getAttribute("data-act");
        if (act === "back") jump(v, v.currentTime - 5);
        else if (act === "fwd") jump(v, v.currentTime + 5);
        else if (act === "full") { toggleFull(v); return; }
        else if (act === "rate") { rate = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; button.textContent = rate + "×"; }
        else if (act === "play") {
          if (box.classList.contains("paused") || v.paused) {
            if (v.ended || (v.duration && v.currentTime >= v.duration - 0.1)) {
              try { v.currentTime = 0; } catch (e) {}
              syncPhoneTime(phoneShown(), 0);
            }
            box.classList.remove("paused");
          } else box.classList.add("paused");
        }
        sync();
      });
      // The pause button next to the tabs drives the same play/pause as the player bar.
      var tabPause = $(".sc-pause", box);
      if (tabPause) tabPause.addEventListener("click", function () { playButton.click(); });
      // Full screen keeps the player bar: the whole frame goes full screen; iPhone Safari only allows the bare video.
      var fullButton = $('[data-act="full"]', ctl);
      var fullNow = function () { return (document.fullscreenElement || document.webkitFullscreenElement) === frame; };
      var toggleFull = function (v) {
        if (fullNow()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
        var enter = frame.requestFullscreen || frame.webkitRequestFullscreen;
        if (enter) { var p = enter.call(frame); if (p && p.catch) p.catch(function () {}); }
        else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
      };
      var onFull = function () {
        var el = document.fullscreenElement || document.webkitFullscreenElement;
        if (el && el.tagName === "VIDEO" && box.contains(el)) bareBegin(el, tabs.findIndex(function (tab) { return $("#" + tab.getAttribute("aria-controls") + " video", box) === el; }));
        else if (!el && bare) bareEnd();
        var on = fullNow();
        box.classList.toggle("full", on);
        fullButton.setAttribute("aria-pressed", String(on));
        fullButton.setAttribute("aria-label", on ? fullButton.dataset.exit : fullButton.dataset.full);
        sync();
      };
      document.addEventListener("fullscreenchange", onFull);
      document.addEventListener("webkitfullscreenchange", onFull);
      // Only an active drag freezes the bar: a seek bar that merely kept focus used to stay stuck on the next clip.
      var dragging = false;
      seek.addEventListener("pointerdown", function () { dragging = true; });
      window.addEventListener("pointerup", function () { dragging = false; });
      window.addEventListener("pointercancel", function () { dragging = false; });
      seek.addEventListener("change", function () { seek.blur(); });
      seek.addEventListener("input", function () {
        var v = shown();
        if (!v || !v.duration) return;
        var t = seek.value / 1000 * v.duration;
        v.currentTime = t;
        syncPhoneTime(phoneShown(), t);
      });
      var clock = function (t) { t = Math.floor(t || 0); return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0"); };
      // One loop drives the seek bar, the timer, the play icon and the progress line of the active tab.
      (function tick() {
        var v = shown(), on = clips();
        if (box.classList.contains("clipmode") && !(on && v)) tabs.forEach(function (tab) { $("i", tab).style.transform = ""; });
        box.classList.toggle("clipmode", on && Boolean(v));
        if (on && v) {
          var p = v.duration ? v.currentTime / v.duration : 0;
          if (!dragging) seek.value = Math.round(p * 1000);
          time.textContent = clock(v.currentTime);
          var playing = !v.paused;
          if (playButton.getAttribute("aria-pressed") !== String(playing)) {
            playButton.setAttribute("aria-pressed", String(playing)); playButton.setAttribute("aria-label", playing ? playButton.dataset.pause : playButton.dataset.play);
            if (tabPause) { tabPause.setAttribute("aria-pressed", String(playing)); tabPause.setAttribute("aria-label", playing ? tabPause.dataset.pause : tabPause.dataset.play); }
          }
          tabs.forEach(function (tab) { $("i", tab).style.transform = tab.getAttribute("aria-selected") === "true" ? "scaleX(" + p.toFixed(4) + ")" : "scaleX(0)"; });
          var pv = phoneShown();
          if (pv && pv.readyState >= 1 && !bare) {
            if (pv.playbackRate !== rate) pv.playbackRate = rate;
            if (v.paused && !pv.paused) pv.pause();
            else if (!v.paused && pv.paused && !document.hidden && !box.classList.contains("paused")) { var pp = pv.play(); if (pp && pp.catch) pp.catch(function () {}); }
            if (Math.abs(pv.currentTime - v.currentTime) > 0.35) syncPhoneTime(pv, v.currentTime);
          }
        }
        if (rateButton.textContent !== rate + "×") rateButton.textContent = rate + "×";
        requestAnimationFrame(tick);
      })();
    }
    box.addEventListener("mouseenter", function () { if (!clips()) box.classList.add("hold"); });
    box.addEventListener("mouseleave", function () { box.classList.remove("hold"); });
    document.addEventListener("visibilitychange", function () { box.classList.toggle("hold", document.hidden); sync(); });
    window.addEventListener("resize", sync);
    sync();
  });

  // Halo following the mouse on cards.
  if (!still) $$(".card").forEach(function (card) {
    card.addEventListener("pointermove", function (event) {
      var r = card.getBoundingClientRect();
      card.style.setProperty("--mx", (event.clientX - r.left) + "px"); card.style.setProperty("--my", (event.clientY - r.top) + "px");
    });
  });

  // Soft reveal of blocks below the fold, cascading between neighbors; what is already on screen does not move.
  if (!still && "IntersectionObserver" in window) {
    var seen = new IntersectionObserver(function (entries) { entries.forEach(function (entry) { if (entry.isIntersecting) { entry.target.classList.add("in"); seen.unobserve(entry.target); } }); }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    $$(".section-head, .feature, .stats, .pains li, .home-steps li, .home-install, .grid > *, .faq, .cta-big .wrap, #compare .table, main section:not(.hero) .card, main section:not(.hero) .shot, main section:not(.hero) .video, .code-card, .steps > *, .feature-text, .geo-qa, .ticks li, .doc-links > *, .doc-body > h2, .doc-body > pre, .doc-body > .table, .band .wrap > h2, .band .wrap > .lead, .pager, .citable").forEach(function (el) {
      if (el.getBoundingClientRect().top < innerHeight || (el.parentElement && el.parentElement.closest(".rv"))) return;
      var index = Array.prototype.indexOf.call(el.parentElement.children, el) % 4;
      el.classList.add("rv"); if (index) el.classList.add("rv-d" + Math.min(index, 3)); seen.observe(el);
    });
  }

  // 60fps Motion Design Hero Reel: auto-advances across 4 chapters, pauses on click/hover.
  $$(".motion-reel").forEach(function (reel) {
    var scenes = $$(".mr-scene", reel);
    var tabs = $$(".mr-tab", reel);
    var toggle = $(".mr-toggle", reel);
    if (!scenes.length) return;
    var index = 0, paused = still, timer = null;
    function show(next) {
      index = (next + scenes.length) % scenes.length;
      reel.setAttribute("data-scene", String(index));
      scenes.forEach(function (el, i) { el.classList.toggle("on", i === index); });
      tabs.forEach(function (t, i) {
        t.classList.toggle("on", i === index);
        t.setAttribute("aria-selected", i === index ? "true" : "false");
        // Restart CSS progress animation cleanly on scene switch.
        var bar = $("i", t);
        if (bar && i === index) { bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = ""; }
      });
    }
    function schedule() {
      clearTimeout(timer);
      if (paused || document.hidden) return;
      timer = setTimeout(function () { show(index + 1); schedule(); }, 4800);
    }
    function setPaused(val) {
      paused = val;
      reel.classList.toggle("paused", paused);
      if (toggle) { toggle.setAttribute("aria-pressed", paused ? "true" : "false"); toggle.textContent = paused ? toggle.dataset.play : toggle.dataset.pause; }
      schedule();
    }
    tabs.forEach(function (tab, i) { tab.addEventListener("click", function () { show(i); schedule(); }); });
    if (toggle) toggle.addEventListener("click", function () { setPaused(!paused); });
    reel.addEventListener("mouseenter", function () { clearTimeout(timer); reel.classList.add("paused"); });
    reel.addEventListener("mouseleave", function () { if (!paused) { reel.classList.remove("paused"); schedule(); } });
    document.addEventListener("visibilitychange", schedule);
    setPaused(still);
  });

  // Contact form (/contact/) with optional Cloudflare Turnstile verification.
  var contactForm = $("#contact-form");
  if (contactForm) {
    var topicParam = new URLSearchParams(location.search).get("topic");
    var topicSelect = contactForm.querySelector('select[name="topic"]');
    if (topicParam && topicSelect && topicSelect.querySelector('option[value="' + topicParam + '"]')) {
      topicSelect.value = topicParam;
    }
    var statusEl = $(".cf-status", contactForm);
    var submitBtn = $('button[type="submit"]', contactForm);
    var turnstileSlot = $("#turnstile-slot", contactForm);
    var turnstileToken = "";
    var turnstileWidgetId = null;

    fetch("/api/contact", { cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (cfg) {
        if (!cfg || !cfg.turnstileSiteKey || !turnstileSlot) return;
        var script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = function () {
          if (!window.turnstile) return;
          turnstileWidgetId = window.turnstile.render(turnstileSlot, {
            sitekey: cfg.turnstileSiteKey,
            callback: function (token) { turnstileToken = token; },
            "expired-callback": function () { turnstileToken = ""; },
          });
        };
        document.head.appendChild(script);
      })
      .catch(function () {});

    contactForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(contactForm).entries());
      data.turnstileToken = turnstileToken;
      statusEl.textContent = "";
      statusEl.className = "cf-status";
      submitBtn.disabled = true;
      submitBtn.textContent = contactForm.dataset.sending || "Sending…";
      fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
        .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (result) {
          if (!result.ok) {
            statusEl.textContent = (result.body && result.body.error) || "Error sending message.";
            statusEl.className = "cf-status err";
            if (window.turnstile && turnstileWidgetId !== null) { window.turnstile.reset(turnstileWidgetId); turnstileToken = ""; }
            return;
          }
          statusEl.textContent = contactForm.dataset.success || "Message sent.";
          statusEl.className = "cf-status ok";
          contactForm.reset();
          if (window.turnstile && turnstileWidgetId !== null) { window.turnstile.reset(turnstileWidgetId); turnstileToken = ""; }
        })
        .catch(function () {
          statusEl.textContent = "Network error. Please try again.";
          statusEl.className = "cf-status err";
        })
        .finally(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = contactForm.dataset.submit || "Send";
        });
    });
  }

})();
