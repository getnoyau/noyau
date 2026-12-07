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

  // Live HTML scenes: a scene replays from the start when shown; nothing animates off screen.
  function replay(el) { el.classList.remove("on"); void el.offsetWidth; el.classList.add("on"); }
  var watch = function (el, onShow) {
    if (!("IntersectionObserver" in window)) { el.classList.add("live"); return; }
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var was = el.classList.contains("live");
        el.classList.toggle("live", entry.isIntersecting);
        if (entry.isIntersecting && !was && onShow) onShow();
      });
    }, { threshold: 0.2 }).observe(el);
  };
  // Phone scene: replays every 9 seconds while visible.
  $$(".mobile-phone .sn-phone").forEach(function (phone) {
    phone.classList.add("on");
    if (still) { phone.classList.add("still", "live"); return; }
    watch(phone, function () { replay(phone); });
    setInterval(function () { if (phone.classList.contains("live") && !document.hidden) replay(phone); }, 9000);
  });
  // Hero shot: the cockpit window and the phone replay together, so the phone answers what the desktop asks.
  $$(".px-stage").forEach(function (stage) {
    var parts = $$(".sn-run, .sn-phone", stage);
    if (still) { stage.classList.add("still"); parts.forEach(function (part) { part.classList.add("still", "live"); }); return; }
    if (!("IntersectionObserver" in window)) { parts.forEach(function (part) { part.classList.add("live"); }); return; }
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) { parts.forEach(function (part) { part.classList.toggle("live", entry.isIntersecting); }); });
    }, { threshold: 0.1 }).observe(stage);
    setInterval(function () { if (parts[0].classList.contains("live") && !document.hidden) parts.forEach(replay); }, 10000);
  });
  // Bento scenes: end state without script or under reduced motion, otherwise played each time they come on screen.
  $$(".job-mini").forEach(function (mini) {
    if (still) { mini.classList.add("live"); return; }
    mini.classList.toggle("still", false);
    watch(mini, function () { replay(mini); });
  });
  // Homepage loops (bento cards, phone): the file loads once on screen, plays only while visible; the poster stays under reduced motion.
  if (!still && "IntersectionObserver" in window) $$("video.job-loop, video.phone-loop").forEach(function (video) {
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { if (!video.src) video.src = video.dataset.src; video.play().catch(function () {}); }
        else if (!video.paused) video.pause();
      });
    }, { threshold: 0.2 }).observe(video);
  });
  // Scene player: tabs, caption, window title, progress underline, pause, auto-advance looping through the scenes.
  $$(".showcase.scenes").forEach(function (box) {
    var tabs = $$('[role="tab"]', box), panes = $$(".sc-pane", box), pause = $(".sc-pause", box), title = $(".sc-title span", box);
    var current = 0;
    function select(index, focus) {
      current = index;
      tabs.forEach(function (tab, i) {
        tab.setAttribute("aria-selected", i === index ? "true" : "false");
        tab.tabIndex = i === index ? 0 : -1;
        var bar = $("i", tab); bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
      });
      panes.forEach(function (pane, i) { if (i === index) replay(pane); else pane.classList.remove("on"); });
      box.setAttribute("data-on", tabs[index].id.replace("sc-tab-", ""));
      if (title) title.textContent = $("span", tabs[index]).textContent;
      if (focus) tabs[index].focus();
      var tab = tabs[index];
      if (tab.scrollIntoView && box.classList.contains("live")) { var row = tab.parentElement; row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.clientWidth) / 2, behavior: "smooth" }); }
    }
    function setPaused(paused) {
      box.classList.toggle("hold", paused);
      pause.setAttribute("aria-pressed", String(!paused));
      pause.setAttribute("aria-label", paused ? pause.dataset.play : pause.dataset.pause);
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () { select(i); });
      tab.addEventListener("keydown", function (event) {
        var step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        event.preventDefault(); select((current + step + tabs.length) % tabs.length, true);
      });
      $("i", tab).addEventListener("animationend", function () { if (i === current && !still) select((i + 1) % tabs.length); });
    });
    if (still) { box.classList.add("still", "live"); pause.hidden = true; return; }
    box.classList.add("auto");
    pause.addEventListener("click", function () { setPaused(!box.classList.contains("hold")); });
    watch(box, function () { replay(panes[current]); });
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
    var scrollDriven = window.CSS && CSS.supports("animation-timeline: view()");
    var seen = new IntersectionObserver(function (entries) { entries.forEach(function (entry) { if (entry.isIntersecting) { entry.target.classList.add("in"); seen.unobserve(entry.target); } }); }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    $$(".section-head, .feature, .stats, .pains li, .home-steps li, .home-install, .grid > *, .faq, .cta-big .wrap, #compare .table, main section:not(.hero) .card, main section:not(.hero) .shot, main section:not(.hero) .video, .code-card, .steps > *, .feature-text, .geo-qa, .ticks li, .doc-links > *, .doc-body > h2, .doc-body > pre, .doc-body > .table, .band .wrap > h2, .band .wrap > .lead, .pager, .citable").forEach(function (el) {
      if (el.getBoundingClientRect().top < innerHeight || (el.parentElement && el.parentElement.closest(".rv"))) return;
      var index = Array.prototype.indexOf.call(el.parentElement.children, el) % 4;
      el.classList.add("rv");
      // With scroll-driven animations the block follows the scroll and is never left hidden.
      if (scrollDriven) { el.classList.add("sd"); return; }
      if (index) el.classList.add("rv-d" + Math.min(index, 3)); seen.observe(el);
    });
  }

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
