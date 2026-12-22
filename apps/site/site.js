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
  // Phones get their own button: Google Play on Android, the iPhone install steps while the App Store app is not out.
  var phone = /Android/.test(ua) ? "android" : mobileUa ? "ios" : "";
  var buttonOs = detected || phone;
  $$("[data-os-download]").forEach(function (link) {
    var href = buttonOs && link.getAttribute("data-dl-" + buttonOs), label = $(".dl-label", link);
    if (!href) return;
    link.href = href;
    if (/\/releases\/download\//.test(href)) link.setAttribute("download", "");
    if (label) label.textContent = link.getAttribute("data-dl-label-" + buttonOs);
    var icon = $('.dl-os[data-os="' + buttonOs + '"]', link);
    if (icon) icon.hidden = false;
  });
  if (buttonOs) $$('[data-os-note="' + buttonOs + '"]').forEach(function (note) { note.hidden = false; });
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

  // Clips: the still stays in the page; its muted loop plays under it and is drawn on a canvas above it, only while in sight.
  // The video itself is never seen or touched: some phone browsers add their player's buttons to every video, and refused
  // autoplay (iOS Low Power Mode) would show a large play button. Refused, or under reduced motion, the still simply stays.
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var canCopy = "VideoFrame" in window;
  $$("[data-clip]").forEach(function (box) {
    var button = $(".play", box), video = null, canvas = null, pen = null, pixels = null, inSight = false, wanted = !still;
    var sync = function () { var playing = Boolean(video && !video.paused); button.setAttribute("aria-pressed", String(playing)); button.setAttribute("aria-label", playing ? button.dataset.pause : button.dataset.play); };
    // One frame of the video on the canvas, its pixels copied where the browser can: drawn straight from the video,
    // frames pile up in Chromium's caches (300 MB more). Cost: 45 % of a core on the homepage, where plain videos took 30 %.
    var show = function (source) {
      var frame = null, place = function () {
        if (canvas) return;
        canvas = document.createElement("canvas"); canvas.setAttribute("aria-hidden", "true");
        canvas.width = source.videoWidth; canvas.height = source.videoHeight;
        pen = canvas.getContext("2d", { alpha: false, willReadFrequently: canCopy });
        box.insertBefore(canvas, button);
      };
      var drawn = function () { place(); pen.drawImage(source, 0, 0, canvas.width, canvas.height); };
      if (!canCopy) { drawn(); return Promise.resolve(); }
      return Promise.resolve().then(function () {
        frame = new VideoFrame(source);
        if (!pixels) pixels = new ImageData(source.videoWidth, source.videoHeight);
        if (frame.allocationSize({ format: "RGBA" }) !== pixels.data.length) throw new Error("frame size");
        return frame.copyTo(pixels.data, { format: "RGBA" });
      }).then(function () { if (video === source && pixels) { place(); pen.putImageData(pixels, 0, 0); } }, function () { if (video === source) { canCopy = false; drawn(); } })
        .finally(function () { if (frame) frame.close(); });
    };
    var create = function () {
      // Each start draws in its own run, once per frame of the clip (30 a second). Not requestVideoFrameCallback: in WebKit it stalls after a pause.
      var source = video = document.createElement("video"), run = 0, shown = -1;
      var next = function (mine) {
        requestAnimationFrame(function () {
          if (mine !== run || video !== source || source.paused) return;
          if (source.readyState < 2 || Math.abs(source.currentTime - shown) < 0.03) { next(mine); return; }
          shown = source.currentTime;
          show(source).then(function () { next(mine); });
        });
      };
      ["muted", "loop", "playsinline", "disablepictureinpicture", "disableremoteplayback"].forEach(function (name) { source.setAttribute(name, ""); });
      source.muted = true; source.tabIndex = -1; source.setAttribute("aria-hidden", "true");
      source.addEventListener("play", sync); source.addEventListener("pause", function () { run++; sync(); });
      source.addEventListener("playing", function () { next(++run); });
      source.src = box.dataset.clip;
      box.prepend(source);
    };
    // Off screen, the still is back and everything else goes, decoder and pixels freed at once: a phone keeps only the clips it shows.
    var release = function () {
      if (canvas) { canvas.remove(); canvas.width = canvas.height = 0; canvas = pen = pixels = null; }
      if (video) { var old = video; video = null; old.pause(); old.removeAttribute("src"); old.load(); old.remove(); sync(); }
    };
    var update = function () {
      if (wanted && inSight && !document.hidden) { if (!video) create(); video.play().catch(function () {}); }
      else if (video && !video.paused) video.pause();
    };
    button.hidden = false;
    button.addEventListener("click", function () { wanted = !video || video.paused; inSight = true; update(); });
    document.addEventListener("visibilitychange", update);
    if ("IntersectionObserver" in window) new IntersectionObserver(function (entries) {
      var entry = entries[entries.length - 1], visible = entry.isIntersecting;
      inSight = visible && entry.intersectionRatio >= 0.15;
      if (visible) update(); else release();
    }, { threshold: [0, 0.15] }).observe(box);
  });

  // Homepage 3D logo: its loop, an animated image that starts on the still, covers it once the page has loaded, while the logo is in sight.
  // Not a video: some phone browsers open even a muted one in their full-screen player.
  var connection = navigator.connection, hero = $(".home-hero .logo3d");
  if (hero && !still && !(connection && connection.saveData) && "IntersectionObserver" in window) addEventListener("load", function () {
    var inSight = false, stop = null, shown = "";
    // One frame held at a time, its pixels copied to a canvas kept off the graphics card.
    // As an animated image, or through drawImage or a bitmap, frames pile up in the browser's caches: 300 MB or more.
    function play(image) {
      var canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { alpha: false, willReadFrequently: true }), pixels = null;
      var over = false, decoder = null, timer = 0, undo = null;
      canvas.dataset.loop = image.dataset.loop;
      function step(index, due) {
        return decoder.decode({ frameIndex: index }).then(function (result) {
          var frame = result.image, ms = (frame.duration || 33333) / 1000;
          if (!pixels) { canvas.width = frame.displayWidth; canvas.height = frame.displayHeight; pixels = new ImageData(canvas.width, canvas.height); }
          return frame.copyTo(pixels.data, { format: "RGBA" }).finally(function () { frame.close(); }).then(function () {
            if (over) return;
            timer = setTimeout(function () {
              pen.putImageData(pixels, 0, 0);
              if (!canvas.isConnected) hero.append(canvas);
              step((index + 1) % decoder.tracks.selectedTrack.frameCount, Math.max(due + ms, performance.now())).catch(giveUp);
            }, Math.max(0, due - performance.now()));
          });
        });
      }
      function giveUp() { if (!over && !undo) { canvas.remove(); undo = swap(image); } }
      fetch(image.dataset.loop).then(function (response) { return response.arrayBuffer(); }).then(function (file) {
        if (over) return;
        decoder = new ImageDecoder({ data: file, type: "image/avif" });
        // Closing the decoder rejects this promise too, which nothing else here waits for.
        decoder.tracks.ready.catch(function () {});
        return decoder.completed.then(function () { return step(0, performance.now()); });
      }).catch(giveUp);
      return function () { over = true; clearTimeout(timer); canvas.remove(); if (undo) undo(); if (decoder) decoder.close(); };
    }
    // Browsers without a frame decoder swap the image itself.
    function swap(image) {
      var before = image.src, over = false, loop = new Image();
      loop.onload = function () { if (!over) image.src = loop.src; };
      loop.src = image.dataset.loop;
      return function () { over = true; image.src = before; };
    }
    var decodes = "ImageDecoder" in window ? ImageDecoder.isTypeSupported("image/avif").catch(function () { return false; }) : Promise.resolve(false);
    function animate() {
      decodes.then(function (can) {
        var theme = inSight && !document.hidden ? (html.dataset.theme === "light" ? "light" : "dark") : "";
        if (theme === shown) return;
        shown = theme;
        if (stop) { stop(); stop = null; }
        if (!theme) return;
        var image = $(".on-" + theme, hero);
        stop = can ? play(image) : swap(image);
      });
    }
    new IntersectionObserver(function (entries) { inSight = entries[entries.length - 1].intersectionRatio > 0.25; animate(); }, { threshold: [0, 0.25, 0.3] }).observe(hero);
    new MutationObserver(animate).observe(html, { attributes: true, attributeFilter: ["data-theme"] });
    document.addEventListener("visibilitychange", animate);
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
    $$(".section-head, .feature, .stats, .pains li, .grid > *, .faq, .cta-big .wrap, main section:not(.hero) .card, main section:not(.hero) .shot, main section:not(.hero) .video, .code-card, .steps > *, .feature-text, .geo-qa, .ticks li, .doc-links > *, .doc-body > h2, .doc-body > pre, .doc-body > .table, .band .wrap > h2, .band .wrap > .lead, .pager, .citable").forEach(function (el) {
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
