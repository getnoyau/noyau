// SPDX-License-Identifier: AGPL-3.0-only
// Homepage scenes: every frame is drawn on a canvas from the scene's script (film-scenes.mjs) and one clock.
// So a scene can be paused, scrubbed or sped up, zooms stay sharp, and no phone ever opens a video player.
(function () {
  var box = document.querySelector(".showcase");
  if (!box) return;
  var $ = function (selector) { return box.querySelector(selector); };
  var $$ = function (selector) { return Array.prototype.slice.call(box.querySelectorAll(selector)); };
  var data = JSON.parse($(".sc-data").textContent);
  var tabs = $$('[role="tab"]'), panes = $$(".sc-pane"), stills = $$(".sc-still");
  var stage = $(".sc-stage"), canvas = $(".sc-canvas"), say = $(".sc-say"), pause = $(".sc-pause"), speed = $(".sc-speed"), seek = $(".sc-seek"), clock = $(".sc-time");
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ctx = canvas.getContext("2d");
  var index = 0, time = 0, rate = 1, playing = true, visible = false, last = 0, W = 0, H = 0, dpr = 1;

  // Tabs work alike with and without motion; without it each scene shows the capture it ends on.
  function select(next, focus) {
    index = next; time = 0;
    tabs.forEach(function (tab, i) { tab.setAttribute("aria-selected", String(i === next)); tab.tabIndex = i === next ? 0 : -1; tab.querySelector("i").style.transform = still ? "" : "scaleX(0)"; });
    panes.forEach(function (pane, i) { pane.classList.toggle("on", i === next); });
    stills.forEach(function (image, i) { image.classList.toggle("on", i === next); });
    box.setAttribute("data-on", data.scenes[next].key);
    var strip = tabs[next].parentElement;
    strip.scrollTo({ left: tabs[next].offsetLeft - (strip.clientWidth - tabs[next].offsetWidth) / 2, behavior: still ? "auto" : "smooth" });
    if (focus) tabs[next].focus({ preventScroll: true });
    if (still) return;
    caption(data.scenes[next]);
    cache = {}; ahead = false;
    load([data.scenes[next]]);
    seek.max = data.scenes[next].d;
    draw(); run();
  }
  tabs.forEach(function (tab, i) {
    tab.addEventListener("click", function () { select(i); if (!still) setPlaying(true); });
    tab.addEventListener("keydown", function (event) {
      var step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step) { event.preventDefault(); select((index + step + tabs.length) % tabs.length, true); }
    });
  });
  if (still || !ctx) { still = true; return; }

  // ---- Images: those of the scene shown, then of the next one, decoded once by a worker (film-images.js).
  // Each holds 20 MB of graphics memory or more: nothing else is kept, and nothing at all while the player is out of sight.
  var images = {}, icons = {}, LOGO = "logo", waiting = {}, worker = null;
  function decode(url) {
    var image = new Image(); image.src = url;
    return image.decode().then(function () { return { full: image }; });
  }
  function release(pixels) { [pixels.full, pixels.half].forEach(function (bitmap) { if (bitmap && bitmap.close) bitmap.close(); }); }
  function settle(url, pixels) {
    var resolve = waiting[url]; delete waiting[url];
    if (resolve) resolve(pixels.full ? pixels : decode(url)); else release(pixels);
  }
  try {
    if (window.OffscreenCanvas && OffscreenCanvas.prototype.transferToImageBitmap) {
      worker = new Worker(data.worker);
      worker.onmessage = function (event) { settle(event.data.url, event.data); };
      worker.onerror = function () { worker = null; Object.keys(waiting).forEach(function (url) { settle(url, {}); }); };
    }
  } catch (error) { worker = null; }
  function picture(name) {
    var url = name === LOGO ? data.logo : data.shots[name], entry = { pixels: null, dropped: false };
    (worker ? new Promise(function (resolve) { var before = waiting[url]; waiting[url] = resolve; if (!before) worker.postMessage({ url: url, half: name !== LOGO }); }) : decode(url)).then(function (pixels) {
      if (entry.dropped) { release(pixels); return; }
      entry.pixels = pixels;
      if (!raf) draw();
    }, function () {});
    return entry;
  }
  // Images a scene uses, with the second each one is first drawn.
  function needs(scene) {
    var list = scene.merge ? [[LOGO, 3.3]] : [];
    scene.wins.forEach(function (win) { (win.shots || []).forEach(function (shot) { list.push([shot[0], scene.merge ? win.in : shot[1]]); }); });
    return list.sort(function (a, b) { return a[1] - b[1]; });
  }
  function load(scenes) {
    var kept = [].concat.apply([], scenes.map(needs)).map(function (need) { return need[0]; });
    Object.keys(images).forEach(function (name) {
      if (kept.indexOf(name) >= 0) return;
      var entry = images[name]; entry.dropped = true; delete images[name];
      if (entry.pixels) release(entry.pixels);
    });
    kept.forEach(function (name) { if (!images[name]) images[name] = picture(name); });
  }
  // A field starts filling up to 2 s before the capture it is cut from shows.
  var AHEAD_SECONDS = 2.2;
  function ready(scene) { return needs(scene).every(function (need) { return need[1] > time + AHEAD_SECONDS || (images[need[0]] && images[need[0]].pixels); }); }

  // ---- Motion helpers
  function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }
  // Progress of a move that starts at `from` and lasts `seconds`.
  function part(t, from, seconds) { return clamp((t - from) / seconds, 0, 1); }
  function ease(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
  function out(p) { return 1 - Math.pow(1 - p, 3); }
  function spring(p) { return p >= 1 ? 1 : 1 - Math.pow(2, -9 * p) * Math.cos(p * 9); }
  function mix(a, b, p) { return a + (b - a) * p; }
  function round(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.max(0, r)); }

  // ---- Camera: framed boxes, joined by eased moves; a slow push keeps every hold alive.
  var MOVE_SECONDS = 1.15, BAR = 30;
  function frame(target, scene) {
    var small = W < 620, whole = !target, area = target || (small ? scene.small : scene.whole);
    var room = H * (small ? 0.78 : 0.83), margin = whole && !small ? 0.9 : 0.96;
    // Captures hold 2.4 pixels per app pixel: never ask for much more than that.
    var scale = Math.min((W * margin) / area[2], (room * margin) / (area[3] + (whole ? BAR : 0)), 3 / dpr);
    if (whole && !small) scale = Math.max(scale, (W * 0.8) / area[2]);
    var view = { x: area[0] + area[2] / 2, y: whole && !small ? area[1] - BAR - (H * 0.045) / scale + room / 2 / scale : area[1] + area[3] / 2, s: scale };
    if (whole) return view;
    // A close framing never shows more than a sliver of the background beside the window.
    var world = scene.whole, half = W / 2 / scale, tall = room / 2 / scale;
    if (half * 2 < world[2]) view.x = clamp(view.x, world[0] - 16 + half, world[0] + world[2] + 16 - half);
    if (tall * 2 < world[3]) view.y = clamp(view.y, world[1] - BAR - 12 + tall, world[1] + world[3] + 12 - tall);
    return view;
  }
  function camera(scene, t) {
    var view = frame(null, scene), start = 0;
    (scene.cam || []).forEach(function (key) {
      if (t < key[0]) return;
      var next = frame(key[1], scene), p = ease(part(t, key[0], MOVE_SECONDS));
      view = { x: mix(view.x, next.x, p), y: mix(view.y, next.y, p), s: Math.exp(mix(Math.log(view.s), Math.log(next.s), p)) };
      start = key[0];
    });
    view.s *= 1 + 0.012 * Math.min(4, t - start);
    view.room = H * (W < 620 ? 0.78 : 0.83);
    return view;
  }

  // ---- Windows
  function boxOf(win) { return win.box || [0, 0, 1200, 750]; }
  // Part of a capture (world box `from`) drawn at `to`.
  function crop(name, win, from, to) {
    var pixels = images[name].pixels, image = pixels.full, area = boxOf(win), k = image.width / area[2];
    // Far views are drawn from the half-size copy: shrinking the whole one at each frame would rebuild its reductions each time.
    if (pixels.half && (ctx.getTransform().a * to[2]) / (from[2] * k) < 0.56) { image = pixels.half; k /= 2; }
    ctx.drawImage(image, (from[0] - area[0]) * k, (from[1] - area[1]) * k, from[2] * k, from[3] * k, to[0], to[1], to[2], to[3]);
  }
  function lights(x, y, size) { ["#ff5f57", "#febc2e", "#28c840"].forEach(function (color, i) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x + i * size * 1.8, y, size / 2, 0, 7); ctx.fill(); }); }
// Shadows come from one blurred square, stretched by its nine parts: a live blur this wide is the costliest thing a canvas can draw.
  var shade = null, SHADE = 44;
  function shadowed(area, alpha, blur, drop, fill) {
    if (!shade) {
      shade = document.createElement("canvas"); shade.width = shade.height = SHADE * 6;
      var pen = shade.getContext("2d"); pen.shadowColor = "#000"; pen.shadowBlur = 40; pen.shadowOffsetX = 1000; pen.fillRect(SHADE - 1000, SHADE, SHADE * 4, SHADE * 4);
    }
    var c = Math.min(blur * 1.1, area[2] / 2, area[3] / 2), y = area[1] + drop, cut = [0, SHADE * 2, SHADE * 4, SHADE * 6];
    var across = [area[0] - c, area[0] + c, area[0] + area[2] - c, area[0] + area[2] + c], down = [y - c, y + c, y + area[3] - c, y + area[3] + c];
    ctx.save(); ctx.globalAlpha *= alpha;
    for (var i = 0; i < 9; i++) {
      var col = i % 3, row = (i / 3) | 0, w = across[col + 1] - across[col], h = down[row + 1] - down[row];
      if (w > 0 && h > 0) ctx.drawImage(shade, cut[col], cut[row], SHADE * 2, SHADE * 2, across[col], down[row], w, h);
    }
    ctx.restore(); ctx.fillStyle = fill; ctx.fill();
  }
  function windowFrame(scene, win, t) {
    var area = boxOf(win), x = area[0], y = area[1], w = area[2], h = area[3], show = out(part(t, win.in || 0, 0.6)), leave = win.out ? ease(part(t, win.out, 0.5)) : 0;
    // The merge scene opens its own window, out of the logo.
    if (scene.merge) show = 1;
    if (!show || leave === 1) return;
    ctx.save();
    ctx.globalAlpha *= show * (1 - leave);
    ctx.translate(0, (1 - show) * 60 + leave * 60);
    var edge = win.phone ? 9 : 0, bar = win.phone ? 0 : BAR, radius = win.phone ? 50 : 14;
    round(x - edge, y - bar - edge, w + edge * 2, h + bar + edge * 2, radius);
    shadowed([x - edge, y - bar - edge, w + edge * 2, h + bar + edge * 2], 0.7, 50, 24, win.phone ? "#222926" : "#171c19");
    ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(232,237,233,.22)"; ctx.stroke();
    if (bar) lights(x + 20, y - bar / 2, 10);
    ctx.save();
    if (win.phone) round(x, y, w, h, radius - edge); else { ctx.beginPath(); ctx.roundRect(x, y, w, h, [0, 0, radius, radius]); }
    ctx.clip();
    if (win.vault) vault(win, t); else content(scene, win, t);
    if (win.dim) { ctx.fillStyle = "rgba(0,0,0," + win.dim + ")"; ctx.fillRect(x, y, w, h); }
    ctx.restore();
    if (win.vault) { ctx.fillStyle = "#b6bfb9"; ctx.font = "600 12px " + sans; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(win.vault.title + " — Obsidian", x + w / 2, y - bar / 2); ctx.textAlign = "left"; }
    ctx.restore();
  }
  function content(scene, win, t) {
    var area = boxOf(win);
    win.shots.forEach(function (shot, i) {
      var later = win.shots[i + 1];
      if (t < shot[1] || (later && t > later[1] + 0.3)) return;
      ctx.save();
      // The first capture is there from the start; the next ones fade in.
      if (i) ctx.globalAlpha *= part(t, shot[1], 0.22);
      crop(shot[0], win, area, area);
      ctx.restore();
    });
    (scene.type || []).forEach(function (key) {
      if (t < key[0] || t > win.shots[1][1]) return;
      var field = [key[3][0] + 3, key[3][1] + 3, key[3][2] - 6, key[3][3] - 6], text = key[4] || [0, field[3], 1], wide = text[3] || field[2], rows = text[2], height = text[1], filled = part(t, key[0], key[1]) * rows;
      // The empty end of the field covers the hint of the capture underneath.
      crop(key[2], win, [field[0] + field[2] - 4, field[1], 3, field[3]], field);
      for (var row = 0; row < Math.ceil(filled); row++) {
        var width = wide * (Math.floor(Math.min(1, filled - row) * 34) / 34), line = [field[0], field[1] + text[0] + row * height, width, height];
        if (width) crop(key[2], win, line, line);
      }
    });
  }
  // The same note in the vault, as the Markdown file it is.
  function vault(win, t) {
    var area = win.box, note = win.vault;
    ctx.fillStyle = "#1b1726"; ctx.fillRect(area[0], area[1], area[2], area[3]);
    ctx.textBaseline = "alphabetic";
    var y = area[1] + 46;
    note.lines.concat([note.typed.slice(0, Math.floor(note.typed.length * part(t, note.from, note.to - note.from)))]).forEach(function (line, i, all) {
      var title = line[0] === "#", done = /^- \[x\]/.test(line), typing = i === all.length - 1;
      ctx.font = (title ? "700 24px " : "500 19px ") + (title ? sans : mono);
      ctx.fillStyle = title ? "#f3f0ff" : done ? "#8d86a3" : typing ? "#c9b8ff" : "#ddd8ea";
      ctx.fillText(line, area[0] + 30, y);
      if (typing && t > 0.8 && (t % 1 < 0.55 || t < note.to)) { ctx.fillStyle = "#a88bff"; ctx.fillRect(area[0] + 32 + ctx.measureText(line).width, y - 17, 2.5, 22); }
      y += title ? 26 : 36;
    });
  }

  // ---- Elements in motion over the windows
  function effects(scene, t) {
    var main = scene.wins[0];
    (scene.fly || []).forEach(function (key) {
      if (t < key[0] || t > key[1] + 0.12) return;
      var from = key[3], to = key[4], p = ease(part(t, key[0] + 0.1, key[1] - key[0] - 0.15)), lift = Math.sin(Math.PI * clamp(part(t, key[0], key[1] - key[0]), 0.04, 1));
      ctx.fillStyle = "#101311"; round(from[0] - 2, from[1] - 2, from[2] + 4, from[3] + 4, 8); ctx.fill();
      ctx.setLineDash([7, 6]); ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(184,255,94,.75)"; round(to[0], to[1], to[2], to[3], 8); ctx.stroke(); ctx.setLineDash([]);
      ctx.save();
      ctx.translate(mix(from[0], to[0], p) + from[2] / 2, mix(from[1], to[1], p) + from[3] / 2 - lift * 26);
      ctx.rotate(lift * 0.055); ctx.scale(1 + lift * 0.07, 1 + lift * 0.07);
      round(-from[2] / 2, -from[3] / 2, from[2], from[3], 8); shadowed([-from[2] / 2, -from[3] / 2, from[2], from[3]], 0.75, 34, 18, "#1a1f1c"); ctx.save(); ctx.clip();
      crop(key[2], main, from, [-from[2] / 2, -from[3] / 2, from[2], from[3]]); ctx.restore();
      ctx.lineWidth = 2; ctx.strokeStyle = "#b8ff5e"; ctx.stroke();
      ctx.restore();
    });
    (scene.ring || []).forEach(function (key) {
      var p = spring(part(t, key[0], 0.7)) * (1 - part(t, key[1], 0.3)), area = key[2], gap = (1 - p) * 14;
      if (t < key[0] || p <= 0) return;
      ctx.save(); ctx.globalAlpha *= clamp(p, 0, 1); ctx.strokeStyle = "#b8ff5e";
      round(area[0] - gap, area[1] - gap, area[2] + gap * 2, area[3] + gap * 2, 10);
      [[12, 0.1], [7, 0.16], [2.2, 1]].forEach(function (line) { ctx.globalAlpha = clamp(p, 0, 1) * line[1]; ctx.lineWidth = line[0]; ctx.stroke(); }); ctx.restore();
    });
    (scene.link || []).forEach(function (key) {
      if (t < key[0] || t > key[1]) return;
      var a = key[2], b = key[3], p = ease(part(t, key[0], key[1] - key[0]));
      for (var i = 0; i < 18; i++) {
        var q = clamp(p - i * 0.018, 0, 1), x = mix(a[0], b[0], q), y = mix(a[1], b[1], q) - Math.sin(Math.PI * q) * 120;
        ctx.globalAlpha = 1 - i / 18; ctx.fillStyle = i ? "#b8ff5e" : "#f2ffe2"; ctx.beginPath(); ctx.arc(x, y, 7 - i * 0.32, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    });
    (scene.pop || []).forEach(function (key) {
      var p = t < key[1] ? spring(part(t, key[0], 0.8)) : 1 - ease(part(t, key[1], 0.35));
      if (t < key[0] || p <= 0) return;
      var area = key[3], zoom = 1 + (key[4] - 1) * p, shown = clamp(p, 0, 1), app = boxOf(main);
      ctx.fillStyle = "rgba(0,0,0," + 0.58 * shown + ")"; ctx.fillRect(app[0], app[1], app[2], app[3]);
      // Enlarged, it stays inside its window.
      var reach = (area[2] * zoom) / 2 + 8, middle = area[0] + area[2] / 2;
      if (reach * 2 < app[2]) middle = mix(middle, clamp(middle, app[0] + reach, app[0] + app[2] - reach), shown);
      ctx.save(); ctx.translate(middle, area[1] + area[3] / 2 - 6 * shown); ctx.scale(zoom, zoom);
      round(-area[2] / 2, -area[3] / 2, area[2], area[3], 10); shadowed([-area[2] / 2, -area[3] / 2, area[2], area[3]], 0.8 * shown, 46, 22, "#141816"); ctx.save(); ctx.clip();
      crop(key[2], main, area, [-area[2] / 2, -area[3] / 2, area[2], area[3]]); ctx.restore();
      ctx.lineWidth = 2 / zoom; ctx.strokeStyle = "rgba(184,255,94," + shown + ")"; ctx.stroke(); ctx.restore();
    });
  }
  var arrow = new Path2D("M3 1.5 L3 22 L8.6 17.1 L12.2 25.2 L16 23.5 L12.4 15.6 L19.8 15 Z");
  function cursor(scene, t, scale) {
    var keys = scene.cur;
    if (!keys || t < keys[0][0] - 0.01) return;
    var x = keys[0][1], y = keys[0][2], press = 0;
    for (var i = 1; i < keys.length; i++) {
      // It leaves in time to arrive exactly when the script says; a dragged card keeps it company all the way.
      var drag = (scene.fly || []).some(function (fly) { return fly[1] === keys[i][0]; }), travel = drag ? keys[i][0] - keys[i - 1][0] - 0.2 : Math.min(0.85, keys[i][0] - keys[i - 1][0] - 0.15);
      var p = ease(part(t, keys[i][0] - travel, travel)), dx = keys[i][1] - keys[i - 1][1], dy = keys[i][2] - keys[i - 1][2];
      x += dx * p; y += dy * p - (drag ? 0 : Math.sin(Math.PI * p) * Math.min(40, Math.abs(dx) * 0.08));
    }
    ctx.save(); ctx.translate(x, y); ctx.scale(1 / scale, 1 / scale);
    keys.forEach(function (key) {
      if (!key[3] || t < key[0] - 0.12 || t > key[0] + 0.6) return;
      var p = part(t, key[0], 0.6);
      press = Math.max(press, 1 - Math.abs(part(t, key[0] - 0.12, 0.3) * 2 - 1));
      if (p) { ctx.globalAlpha = 1 - p; ctx.lineWidth = 3.5 * (1 - p) + 0.5; ctx.strokeStyle = "#b8ff5e"; ctx.beginPath(); ctx.arc(0, 0, 8 + out(p) * 34, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
    });
    var size = (W < 620 ? 0.95 : 1.25) * (1 - press * 0.16);
    ctx.scale(size, size);
    if (scene.touch) { ctx.globalAlpha = 0.45 + press * 0.4; ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.fill(); }
    else { ctx.translate(-2, 1.5); ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fill(arrow); ctx.translate(-1, -3); ctx.fillStyle = "#fff"; ctx.fill(arrow); ctx.lineWidth = 1.4; ctx.strokeStyle = "#0a0d0c"; ctx.stroke(arrow); }
    ctx.restore();
  }

  // ---- First scene: the terminals print, the logo swallows them one by one, then the app opens out of it.
  var COLORS = { d: "#8b958f", w: "#e8ede9", B: "#ffffff", t: "#8fb4ff", g: "#5ee6a0", o: "#e08a63", b: "#6fb8ff", v: "#b79cff" };
  var mono = '"JetBrains Mono",ui-monospace,monospace', sans = "Inter,ui-sans-serif,system-ui,sans-serif";
  var TERM = { w: 470, h: 312, in: 0.25, every: 0.28, print: 2.1, suck: 4.2, gap: 0.42, take: 1.05, burst: 7.05 };
  function glyph(brand, x, y, size) {
    var view = brand.viewBox.split(" ").map(Number), k = size / view[3], set = icons[brand.label] || (icons[brand.label] = brand.paths.map(function (path) { return { path: new Path2D(path.d), rule: path.evenodd ? "evenodd" : "nonzero" }; }));
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k); ctx.fillStyle = brand.color || "#e8ede9"; set.forEach(function (one) { ctx.fill(one.path, one.rule); }); ctx.restore();
  }
  function terminal(item, t, start) {
    var w = TERM.w, h = TERM.h;
    round(0, 0, w, h, 12); ctx.fillStyle = "#0f1211"; ctx.fill();
    ctx.save(); ctx.clip(); ctx.fillStyle = "#1b211e"; ctx.fillRect(0, 0, w, 32); ctx.restore();
    ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(232,237,233,.26)"; round(0, 0, w, h, 12); ctx.stroke();
    lights(18, 16, 10);
    ctx.textBaseline = "middle"; ctx.font = "500 13px " + sans; ctx.fillStyle = "#b6bfb9";
    var half = ctx.measureText(item.title).width / 2;
    ctx.fillText(item.title, w / 2 - half + 11, 17); glyph(item.brand, w / 2 - half - 11, 9, 15);
    // Characters appear at typing speed, over the whole screen.
    var total = item.lines.reduce(function (sum, line) { return sum + line.reduce(function (n, run) { return n + (run === "box" ? 0 : run[1].length); }, 4); }, 0), left = total * part(t, start + 0.25, TERM.print), y = 54;
    item.lines.forEach(function (line) {
      if (left <= 0) return;
      var x = 18, framed = line[0] === "box";
      if (framed) { ctx.lineWidth = 1; ctx.strokeStyle = item.engine === "claude" && y < 60 ? "#d97757" : "#4a544e"; round(14, y - 14, w - 28, 28, 7); ctx.stroke(); x = 26; }
      line.forEach(function (run) {
        if (run === "box" || left <= 0) return;
        var text = run[1].slice(0, Math.ceil(left));
        ctx.font = (run[0] === "B" || run[0] === "t" ? "700 " : "400 ") + (run[0] === "t" ? 18 : 13) + "px " + mono; ctx.fillStyle = COLORS[run[0]]; ctx.fillText(text, x, y); x += ctx.measureText(text).width; left -= run[1].length;
      });
      left -= 4; y += framed ? 31 : line.length ? 22 : 12;
    });
  }
  var cache = {};
  function merge(scene, t) {
    var small = W < 620, cx = W / 2, cy = H * 0.44, unit = Math.min(W * 0.62, H * 0.86) * (small ? 1.35 : 1), count = scene.merge.length;
    var appear = spring(part(t, 3.35, 1)), eaten = 0;
    scene.merge.forEach(function (item, i) { eaten += ease(part(t, TERM.suck + (count - 1 - i) * TERM.gap + 0.55, 0.5)); });
    var burst = part(t, TERM.burst, 0.75);
    // Halo behind everything, brighter with each terminal.
    if (appear && burst < 1) {
      var halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, unit * (0.5 + eaten * 0.07));
      halo.addColorStop(0, "rgba(184,255,94," + clamp((0.16 + eaten * 0.07) * appear, 0, 1) + ")"); halo.addColorStop(1, "rgba(184,255,94,0)");
      ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
    }
    scene.merge.forEach(function (item, i) {
      // The front terminal, drawn last, goes first.
      var start = TERM.in + i * TERM.every, go = TERM.suck + (count - 1 - i) * TERM.gap, place = small ? item.small : item.at, width = place[2] * W, k = width / TERM.w;
      var x = place[0] * W, y = place[1] * H, show = spring(part(t, start, 0.8)), gone = part(t, go, TERM.take);
      if (t < start || gone === 1) return;
      if (!gone) {
        var sway = Math.sin(t * 1.3 + i * 2) * 3;
        ctx.save(); ctx.globalAlpha = clamp(part(t, start, 0.25), 0, 1); ctx.translate(x + width / 2, y + sway + (TERM.h * k) / 2); ctx.scale(k * (0.86 + show * 0.14), k * (0.86 + show * 0.14)); ctx.translate(-TERM.w / 2, -TERM.h / 2);
        round(0, 0, TERM.w, TERM.h, 12); shadowed([0, 0, TERM.w, TERM.h], 0.75, 40, 20, "#0f1211"); terminal(item, t, start); ctx.restore();
        return;
      }
      // Swallowed: the terminal is cut into thin bands, the nearest to the logo leaves first and narrows on its way in.
      var sheet = cache[i], wide = Math.round(width * dpr), high = Math.round(TERM.h * k * dpr);
      if (!sheet || sheet.width !== wide) {
        sheet = cache[i] = document.createElement("canvas"); sheet.width = wide; sheet.height = high;
        var screen = ctx; ctx = sheet.getContext("2d"); ctx.scale(wide / TERM.w, wide / TERM.w); terminal(item, 99, 0); ctx = screen;
      }
      var bands = Math.round(TERM.h * k), tall = TERM.h * k, side = x + width / 2 < cx - 8 ? -1 : x + width / 2 > cx + 8 ? 1 : 0, below = y + tall / 2 > cy;
      var spot = function (f) {
        var lag = below ? f : 1 - f, p = part(gone, lag * 0.42, 0.58); p = p * p * (3 - 2 * p) * p;
        var swirl = Math.sin(Math.PI * p) * unit * 0.2 * (side || (i % 2 ? 1 : -1));
        return { x: mix(x + width / 2, cx, p) + swirl * (below ? 1 : -1) * 0.6, y: mix(y + f * tall, cy, p), w: width * Math.pow(1 - p, 1.25), a: 1 - part(p, 0.9, 0.1) };
      };
      for (var band = 0; band < bands; band++) {
        var a = spot(band / bands), b = spot((band + 1) / bands), height = Math.abs(b.y - a.y) + 0.8;
        if (a.w < 0.6) continue;
        ctx.globalAlpha = a.a; ctx.drawImage(sheet, 0, (band / bands) * high, wide, high / bands, a.x - a.w / 2, Math.min(a.y, b.y), a.w, height);
      }
      ctx.globalAlpha = 1;
    });
    // One ripple for each terminal that reaches the core.
    scene.merge.forEach(function (item, i) {
      var p = part(t, TERM.suck + i * TERM.gap + 0.8, 0.8);
      if (!p || p === 1) return;
      ctx.globalAlpha = (1 - p) * 0.8; ctx.lineWidth = 3 * (1 - p) + 0.5; ctx.strokeStyle = "#b8ff5e"; ctx.beginPath(); ctx.arc(cx, cy, unit * (0.12 + out(p) * 0.42), 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
    });
    if (t > 3.35 && burst < 0.45) {
      // It turns faster as it feeds, then gathers itself before opening.
      var spin = Math.max(0, t - 3.35), turn = spin * 18 + spin * spin * 3.6, frames = 60, cell = Math.floor(turn) % frames;
      var pulse = 1; scene.merge.forEach(function (item, i) { var q = part(t, TERM.suck + i * TERM.gap + 0.75, 0.5); pulse += Math.sin(Math.PI * q) * 0.09; });
      var gather = ease(part(t, TERM.burst - 0.45, 0.45)), size = unit * 1.06 * appear * pulse * (1 + eaten * 0.02) * (1 - gather * 0.42) * (1 + burst * 3), logo = images[LOGO].pixels.full, cw = logo.width / 8, ch = logo.height / 8, tallness = (size * ch) / cw;
      ctx.globalAlpha = 1 - burst / 0.45; ctx.drawImage(logo, (cell % 8) * cw, Math.floor(cell / 8) * ch, cw, ch, cx - size / 2, cy - tallness / 2, size, tallness); ctx.globalAlpha = 1;
    }
    if (burst && burst < 1) {
      var radius = out(burst) * Math.hypot(W, H) * 0.62, flash = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      flash.addColorStop(0, "rgba(240,255,222," + (1 - burst) + ")"); flash.addColorStop(0.55, "rgba(184,255,94," + (1 - burst) * 0.75 + ")"); flash.addColorStop(1, "rgba(184,255,94,0)");
      ctx.fillStyle = flash; ctx.fillRect(0, 0, W, H);
    }
  }

  // ---- Captions: the words of each line rise one after the other; *starred* words take the accent.
  var lines = [];
  function caption(scene) {
    say.textContent = ""; lines = [];
    scene.say.forEach(function (line, i) {
      var row = document.createElement("span"), words = [], marked = false;
      row.className = "sc-line";
      line[1].split(/(\*)/).forEach(function (piece) {
        if (piece === "*") { marked = !marked; return; }
        var parts = /\s/.test(line[1]) || !window.Intl || !Intl.Segmenter ? piece.split(/(\s+)/) : Array.from(new Intl.Segmenter(document.documentElement.lang, { granularity: "word" }).segment(piece), function (s) { return s.segment; });
        parts.forEach(function (text) {
          if (!text.trim()) { row.appendChild(document.createTextNode(text)); return; }
          var word = document.createElement(marked ? "b" : "span"); word.textContent = text; row.appendChild(word); words.push(word);
        });
      });
      say.appendChild(row);
      lines.push({ row: row, words: words, from: line[0], to: scene.say[i + 1] ? scene.say[i + 1][0] - 0.1 : 1e9 });
    });
  }
  function captions(t) {
    lines.forEach(function (line) {
      var leave = part(t, line.to - 0.22, 0.22), on = t >= line.from && leave < 1;
      line.row.style.visibility = on ? "visible" : "hidden";
      if (!on) return;
      line.row.style.opacity = 1 - leave; line.row.style.transform = "translateY(" + -leave * 18 + "px)";
      line.words.forEach(function (word, i) {
        var p = part(t, line.from + i * 0.075, 0.5), up = spring(p);
        word.style.opacity = clamp(p * 3, 0, 1); word.style.transform = "translateY(" + (1 - up) * 0.9 + "em) scale(" + (0.8 + up * 0.2) + ")";
      });
    });
  }

  function draw() {
    var scene = data.scenes[index];
    if (!W) return;
        captions(time);
    var p = time / scene.d;
    tabs[index].querySelector("i").style.transform = "scaleX(" + p + ")";
    if (document.activeElement !== seek || playing) seek.value = time;
    seek.style.setProperty("--at", p * 100 + "%");
    clock.textContent = "0:" + String(Math.floor(time)).padStart(2, "0") + " / 0:" + String(Math.round(scene.d)).padStart(2, "0");
    var waits = !ready(scene);
    // Back in sight, the last picture stays until its captures are there again.
    if (waits && shown === index) return;
    shown = index;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.imageSmoothingQuality = "low";
    if (waits) return;
    box.classList.add("is-drawn");
    var t = time, view = camera(scene, t);
    if (scene.merge) merge(scene, t);
    var open = scene.merge ? out(part(t, TERM.burst + 0.06, 0.85)) : 1;
    if (!open) return;
    ctx.save();
    if (scene.merge && open < 1) {
      // The window grows out of the core.
      var cx = W / 2, cy = H * 0.44, size = 0.12 + 0.88 * spring(part(t, TERM.burst + 0.06, 1.1));
      ctx.globalAlpha = clamp(open * 2.2, 0, 1); ctx.translate(cx, cy); ctx.scale(size, size); ctx.translate(-cx, -cy);
    }
    ctx.globalAlpha *= scene.merge ? 1 : part(t, 0, 0.35);
    ctx.translate(W / 2, view.room / 2); ctx.scale(view.s, view.s); ctx.translate(-view.x, -view.y);
    scene.wins.forEach(function (win) { windowFrame(scene, win, t); });
    effects(scene, t); cursor(scene, t, view.s);
    ctx.restore();
  }

  // The loop only exists while a scene plays in sight. Fast screens get every second or third frame: more would only heat the computer.
  var raf = 0, shown = -1, ahead = false, MIN_FRAME_MS = 11;
  function active() { return visible && playing && !document.hidden; }
  function run() { if (!raf && active()) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function tick(now) {
    raf = 0;
    if (!active()) return;
    raf = requestAnimationFrame(tick);
    if (now - last < MIN_FRAME_MS) return;
    var scene = data.scenes[index], step = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (ready(scene)) time += step * rate;
    if (time >= scene.d) { select((index + 1) % tabs.length); return; }
    if (!ahead && time > scene.d / 2) { ahead = true; load([scene, data.scenes[(index + 1) % tabs.length]]); }
    draw();
  }
  // Out of sight for a few seconds, the player gives its graphics memory back; it downloads nothing again, the browser keeps the files.
  var REST_MS = 4000, rest = 0;
  function watch() {
    clearTimeout(rest);
    if (visible && !document.hidden) { if (!Object.keys(images).length) { ahead = false; load([data.scenes[index]]); } run(); }
    else rest = setTimeout(function () { load([]); cache = {}; }, REST_MS);
  }
  function setPlaying(next) {
    playing = next; box.classList.toggle("hold", !next);
    pause.setAttribute("aria-pressed", String(next)); pause.setAttribute("aria-label", next ? pause.dataset.pause : pause.dataset.play);
    run();
  }
  pause.addEventListener("click", function () { setPlaying(!playing); });
  stage.addEventListener("click", function () { setPlaying(!playing); });
  speed.addEventListener("click", function () { rate = rate === 1 ? 2 : 1; speed.setAttribute("aria-pressed", String(rate === 2)); speed.textContent = "x" + rate; });
  var resume = false;
  seek.addEventListener("input", function () { if (playing) { resume = true; setPlaying(false); } time = clamp(Number(seek.value), 0, data.scenes[index].d - 0.01); draw(); });
  seek.addEventListener("change", function () { if (resume) { resume = false; setPlaying(true); } });
  function measure() {
    W = stage.clientWidth; H = stage.clientHeight; dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); cache = {}; shown = -1; draw();
  }
  var started = false;
  box.classList.add("is-film");
  document.addEventListener("visibilitychange", function () { if (started) watch(); });
  // The graphics card was reset (sleep, driver, memory): every picture it held is blank.
  canvas.addEventListener("contextrestored", function () { load([]); cache = {}; shade = null; shown = -1; watch(); });
  new ResizeObserver(measure).observe(stage);
  new IntersectionObserver(function (entries) { visible = entries[entries.length - 1].isIntersecting; box.classList.toggle("live", visible); if (started) watch(); }, { threshold: 0.1 }).observe(stage);
  // Captures load when the player comes near, never on a page left at its top on a slow line.
  var near = new IntersectionObserver(function (entries) { if (entries.some(function (entry) { return entry.isIntersecting; })) { near.disconnect(); started = true; select(0); measure(); watch(); } }, { rootMargin: "200px" });
  near.observe(stage);
  // Test hook: the exact moment a capture of the page must show.
  box.filmAt = function (i, t) { setPlaying(false); select(i); time = t; draw(); return ready(data.scenes[i]); };
})();
