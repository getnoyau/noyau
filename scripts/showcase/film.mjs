// SPDX-License-Identifier: AGPL-3.0-only
// Filming the live demo app: overlay (cursor, camera, rings), slow clock and screenshot loop, then x264 encoding.
// Shared by scripts/render-showcase.mjs (homepage clips) and e2e/site-capture.spec.mjs (feature loops).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Overlay drawn above the app: title card, cursor, highlight rings and callouts. The camera moves <body>.
export const OVERLAY_CSS = `
.demo-banner,.native-demo-bar,.ny-jump-latest,.agent-chat-resync-pill,.task-ticket-suggest{display:none!important}
html{background:#070908;overflow:hidden}
body{transform-origin:0 0;transition:transform var(--cam,1s) cubic-bezier(.65,0,.35,1);will-change:transform}
#mo{position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#eef3ef}
#mo .veil{position:absolute;inset:0;background:radial-gradient(120% 90% at 50% 40%,rgba(7,9,8,.9),rgba(7,9,8,.97));transition:opacity .9s ease}
#mo .card{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center;padding:0 120px;transition:transform .9s cubic-bezier(.65,0,.35,1),opacity .6s ease}
#mo .kick{display:inline-flex;align-items:center;gap:10px;font:600 15px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#b8ff5e;opacity:0;transform:translateY(10px);transition:all .6s cubic-bezier(.2,.8,.2,1)}
#mo .kick i{width:28px;height:2px;background:#b8ff5e;display:inline-block}
#mo h1{margin:22px auto 0;max-width:1080px;font-size:66px;line-height:1.06;letter-spacing:-.035em;font-weight:750}
#mo h1 span{display:inline-block;opacity:0;transform:translateY(26px);transition:opacity .7s cubic-bezier(.2,.8,.2,1),transform .7s cubic-bezier(.2,.8,.2,1);will-change:transform,opacity}
#mo .ex{margin:26px auto 0;max-width:820px;font-size:25px;line-height:1.45;color:#aab4ad;opacity:0;transform:translateY(12px);transition:all .7s cubic-bezier(.2,.8,.2,1)}
#mo.t1 .kick,#mo.t1 h1 span,#mo.t2 .ex{opacity:1;transform:none}
#mo.out .veil{opacity:0}
#mo.out .card{opacity:0;transform:translateY(-62%) scale(.96)}
#mo .lt{position:absolute;left:28px;bottom:26px;display:flex;align-items:center;gap:12px;padding:12px 18px 12px 14px;border-radius:14px;background:rgba(10,13,12,.86);border:1px solid rgba(184,255,94,.28);box-shadow:0 18px 50px rgba(0,0,0,.5);backdrop-filter:blur(10px);opacity:0;transform:translateX(-24px);transition:all .7s cubic-bezier(.2,.8,.2,1)}
#mo .lt b{font:700 13px/1 ui-monospace,monospace;color:#0a0d0c;background:#b8ff5e;border-radius:7px;padding:6px 7px}
#mo .lt span{font-size:19px;font-weight:650;letter-spacing:-.01em}
#mo.out .lt{opacity:1;transform:none}
#mo .cur{position:absolute;left:0;top:0;width:34px;height:34px;opacity:0;transition:transform var(--cd,.8s) cubic-bezier(.45,0,.2,1),opacity .3s;filter:drop-shadow(0 6px 10px rgba(0,0,0,.5))}
#mo .clk{position:absolute;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;border:3px solid #b8ff5e;animation:clk .6s ease-out forwards}
@keyframes clk{from{transform:scale(.2);opacity:1}to{transform:scale(1.3);opacity:0}}
#mo .ring{position:absolute;border-radius:14px;border:2.5px solid #b8ff5e;box-shadow:0 0 0 6px rgba(184,255,94,.14),0 0 40px rgba(184,255,94,.35);opacity:0;transform:scale(1.06);transition:all .5s cubic-bezier(.2,.8,.2,1)}
#mo .ring.on{opacity:1;transform:none}
#mo .note{position:absolute;max-width:520px;padding:13px 18px;border-radius:12px;background:#b8ff5e;color:#0a0d0c;font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-.01em;box-shadow:0 18px 40px rgba(0,0,0,.45);opacity:0;transform:translateY(12px) scale(.96);transition:all .5s cubic-bezier(.2,.8,.2,1)}
#mo .note.on{opacity:1;transform:none}
`;
export const CURSOR = `<svg viewBox="0 0 24 24" width="34" height="34"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.4-6.8L4 20z" fill="#fff" stroke="#0a0d0c" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

// Slow clock: Date, performance, timers and rAF all run at 1/k speed from page start (context init script).
export function slowClock(k) {
  const realNow = performance.now.bind(performance), realDate = Date.now, t0 = realNow(), d0 = realDate();
  const vnow = () => t0 + (realNow() - t0) / k;
  performance.now = vnow;
  const RealDate = Date;
  class SlowDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(d0 + (realNow() - t0) / k); } static now() { return d0 + (realNow() - t0) / k; } }
  globalThis.Date = SlowDate;
  const st = setTimeout, si = setInterval, raf = requestAnimationFrame;
  globalThis.setTimeout = (fn, ms = 0, ...a) => st(fn, ms * k, ...a);
  globalThis.setInterval = (fn, ms = 0, ...a) => si(fn, ms * k, ...a);
  globalThis.requestAnimationFrame = (fn) => raf(() => fn(vnow()));
}

// t: { title, kick } for a title card, or null for a bare loop (cursor and camera only).
export function director(page, t, index, { W, H, SLOW }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));
  // Clip times (s) of key steps: the phone companion clip replays the same steps at the same moments.
  const marks = {};
  let cam = { s: 1, x: 0, y: 0 }, cursor = { x: W * 0.62, y: H * 0.7 };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  // Rect in screen space -> rect in page space, so camera math ignores the current transform.
  const pageRect = (r) => ({ x: (r.x - cam.x) / cam.s, y: (r.y - cam.y) / cam.s, width: r.width / cam.s, height: r.height / cam.s });
  const box = async (locator) => { const r = await locator.first().boundingBox(); if (!r) throw new Error(`no box for ${locator}`); return r; };
  const api = {
    marks,
    start: 0,
    mark(name) { marks[name] = Math.round(((Date.now() / 1000 - api.start) / SLOW) * 100) / 100; },
    async mount() {
      await page.addStyleTag({ content: OVERLAY_CSS });
      await ev(({ t, index, cursor }) => {
        const mo = document.createElement("div"); mo.id = "mo";
        if (!t) { mo.className = "out"; mo.innerHTML = `<div class="cur" style="opacity:1">${cursor}</div>`; document.documentElement.append(mo); return; }
        const words = t.title.split(" ").map((w, i) => `<span style="transition-delay:${0.12 + i * 0.07}s">${w}</span>`).join(" ");
        mo.innerHTML = `<div class="veil"></div><div class="card"><p class="kick"><i></i>${String(index + 1).padStart(2, "0")} · ${t.kick}<i></i></p><h1>${words}</h1></div><div class="cur">${cursor}</div>`;
        document.documentElement.append(mo);
      }, { t, index, cursor: CURSOR });
      if (t) await api.camera({ s: 0.9, x: W * 0.05, y: H * 0.05 }, 0);
      await ev(([x, y]) => { const c = document.querySelector("#mo .cur"); c.style.setProperty("--cd", "0s"); c.style.transform = `translate(${x}px,${y}px)`; }, [cursor.x, cursor.y]);
    },
    async intro() {
      await wait(150); await ev(() => document.getElementById("mo").classList.add("t1"));
      await wait(1500); await ev(() => document.getElementById("mo").classList.add("out"));
      await api.camera({ s: 1, x: 0, y: 0 }, 0.8);
      await ev(() => { document.querySelector("#mo .cur").style.opacity = 1; });
    },
    async camera(next, seconds = 1.1) {
      cam = { ...next };
      await ev(({ s, x, y, d }) => { document.body.style.setProperty("--cam", `${d}s`); document.body.style.transform = `translate(${x}px,${y}px) scale(${s})`; }, { ...cam, d: seconds });
      await wait(seconds * 1000 + 80);
    },
    // Frame a page region (with margin) at most at maxScale, kept inside the viewport.
    async focus(locator, { scale = 1.5, seconds = 1.1, pad = 80 } = {}) {
      const r = pageRect(await box(locator));
      const s = Math.max(1, Math.min(scale, W / (r.width + pad * 2), H / (r.height + pad * 2)));
      const x = Math.min(0, Math.max(W - W * s, W / 2 - (r.x + r.width / 2) * s));
      const y = Math.min(0, Math.max(H - H * s, H / 2 - (r.y + r.height / 2) * s));
      await api.camera({ s, x, y }, seconds);
    },
    reset(seconds = 1) { return api.camera({ s: 1, x: 0, y: 0 }, seconds); },
    async move(locator, { seconds = 0.8, dx = 0.5, dy = 0.5 } = {}) {
      const r = await box(locator);
      await api.cursorTo(r.x + r.width * dx, r.y + r.height * dy, seconds);
    },
    // Drawn cursor to a point (window coordinates), e.g. to follow a real mouse drag.
    async cursorTo(x, y, seconds = 0.8) {
      cursor = { x: x - 4, y: y - 3 };
      await ev(({ x, y, d }) => { const c = document.querySelector("#mo .cur"); c.style.setProperty("--cd", `${d}s`); c.style.transform = `translate(${x}px,${y}px)`; }, { ...cursor, d: seconds });
      await wait(seconds * 1000 + 60);
    },
    async click(locator, options = {}) {
      await api.move(locator, options);
      if (options.mark) api.mark(options.mark);
      await ev(({ x, y }) => { const k = document.createElement("i"); k.className = "clk"; k.style.left = `${x + 4}px`; k.style.top = `${y + 3}px`; document.getElementById("mo").append(k); setTimeout(() => k.remove(), 700); }, cursor);
      await locator.first().click({ force: true });
    },
    // Ring around an element plus a callout; returns a remover.
    async note(locator, text, { side = "below", hold = 2200, pad = 8 } = {}) {
      const r = await box(locator);
      await ev(({ r, text, side, pad, W, H }) => {
        const mo = document.getElementById("mo");
        const ring = document.createElement("div"); ring.className = "ring";
        Object.assign(ring.style, { left: `${r.x - pad}px`, top: `${r.y - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
        const n = document.createElement("div"); n.className = "note"; n.textContent = text;
        mo.append(n); if (side !== "top") mo.append(ring);
        const nb = n.getBoundingClientRect();
        let x = Math.min(Math.max(16, r.x), W - nb.width - 16), y = side === "above" ? r.y - pad - nb.height - 14 : side === "left" ? r.y : r.y + r.height + pad + 14;
        // "top": a caption centred at the top of the frame, for regions that fill the screen.
        if (side === "top") { x = (W - nb.width) / 2; y = 28; }
        if (side === "left") x = Math.max(16, r.x - pad - nb.width - 16);
        if (side === "right") { x = Math.min(W - nb.width - 16, r.x + r.width + pad + 16); y = r.y; }
        if (side !== "top" && y + nb.height > H - 90) y = Math.max(16, r.y - pad - nb.height - 14);
        Object.assign(n.style, { left: `${x}px`, top: `${Math.max(16, y)}px` });
        requestAnimationFrame(() => { ring.classList.add("on"); n.classList.add("on"); });
      }, { r, text, side, pad, W, H });
      await wait(hold);
    },
    async clear(ms = 450) {
      await ev(() => document.querySelectorAll("#mo .ring,#mo .note").forEach((el) => { el.classList.remove("on"); setTimeout(() => el.remove(), 500); }));
      await wait(ms);
    },
    async type(locator, text) { await locator.first().pressSequentially(text, { delay: 55 * SLOW }); },
    wait,
  };
  return api;
}

// Films run(director) live: frames carry their own timestamps and are retimed to real speed afterwards.
// area: the window region to film ({ x, y, width, height }), the whole window by default.
export async function recordClip({ context, page, W, H, SCALE, SLOW, run, area = null }) {
  const clip = { x: 0, y: 0, width: W, height: H, ...(area || {}), scale: SCALE };
  const cdp = await context.newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 / SLOW });
  const frames = [];
  // Screenshot loop, not screencast: headless screencast frames stay at CSS size, screenshots keep the device scale.
  let capturing = true;
  const loop = (async () => {
    while (capturing) {
      const before = Date.now();
      const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 92, optimizeForSpeed: true, clip }).catch(() => null);
      if (shot) frames.push({ data: shot.data, at: (before + Date.now()) / 2000 });
    }
  })();
  const start = Date.now() / 1000;
  await run(start);
  const end = Date.now() / 1000;
  // Stop the loop before retiming: a shot still in flight would keep real time and freeze the clip for minutes.
  capturing = false; await loop;
  while (frames.length > 1 && frames.at(-1).at > end) frames.pop();
  for (const frame of frames) frame.at = start + (frame.at - start) / SLOW;
  return { frames, start, clipEnd: start + (end - start) / SLOW };
}

// Frames -> H.264 mp4 at 30 fps (muted, faststart). width: output width in pixels, crf: quality (lower is better).
export function encodeClip({ frames, clipEnd, dir, out, ffmpeg = "ffmpeg", crf = 20, width = null }) {
  fs.mkdirSync(dir, { recursive: true });
  const list = [];
  frames.forEach((frame, i) => {
    const name = path.join(dir, `${String(i).padStart(5, "0")}.jpg`);
    fs.writeFileSync(name, Buffer.from(frame.data, "base64"));
    const next = frames[i + 1]?.at ?? clipEnd;
    list.push(`file '${name}'`, `duration ${Math.max(0.001, next - frame.at).toFixed(4)}`);
  });
  list.push(`file '${path.join(dir, `${String(frames.length - 1).padStart(5, "0")}.jpg`)}'`);
  fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
  const filters = [width ? `scale=${width}:-2:flags=lanczos` : null, "fps=30", "format=yuv420p"].filter(Boolean).join(",");
  const run = spawnSync(ffmpeg, ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", filters, "-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-crf", String(crf), "-movflags", "+faststart", "-an", out], { stdio: "inherit" });
  fs.rmSync(dir, { recursive: true, force: true });
  if (run.status) throw new Error(`ffmpeg failed for ${path.basename(out)}`);
}
