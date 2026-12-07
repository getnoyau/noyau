// SPDX-License-Identifier: AGPL-3.0-only
// Animated Noyau logo, B2 "Orbit" (Web Animations API, no library): comet-like orbits around a breathing core,
// then they spring into place on the logo while the core lights up once.
// Only transform, opacity and stroke-dashoffset are animated; the final state is exactly the static logo.

export const SOUFFLE_DONE_MS = 800;

const ARCS = ["M256 108a148 148 0 0 1 128 222", "M256 404a148 148 0 0 1-128-222"];
const DEG_PER_UNIT = 1.2; // an arc spans 120° per 100 pathLength units
// dasharray "100 102": an offset of ±101 hides the whole arc, with no leftover round-cap dot.
const EMPTY = 101;
// Trail: delayed copies, thinner and paler, that only show behind the arc's tail.
const TRAIL = [[22, 29, .55], [44, 25, .36], [66, 21, .22], [88, 17, .12], [110, 13, .05]].map(([lag, width, opacity]) => ({ lag, width, opacity }));
const PIVOT = "transform-box:view-box;transform-origin:256px 256px";

const EASE = {
  sine: "cubic-bezier(.37,0,.63,1)",
  inOut: "cubic-bezier(.45,0,.2,1)",
  out: "cubic-bezier(.16,1,.3,1)",
  fade: "cubic-bezier(.4,0,1,1)",
};

let uid = 0;

// detail=false (16-24 px): no trail or glow, which would muddy the drawing.
export function souffleMarkSvg({ detail = true } = {}) {
  const halo = `ny-halo-${++uid}`;
  const stroke = (width) => `fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="100 102"`;
  const ghosts = detail ? ARCS.map((d, i) => TRAIL.map((g, k) =>
    `<g data-part="turn" data-arc="${i}" data-lag="${k}" opacity="${g.opacity}" style="${PIVOT}"><path d="${d}" pathLength="100" ${stroke(g.width)} style="stroke-dashoffset:${EMPTY}"/></g>`).join("")).join("") : "";
  const arcs = ARCS.map((d, i) => `<g data-part="turn" data-arc="${i}" style="${PIVOT}"><path data-part="arc" d="${d}" pathLength="100" ${stroke(32)}/></g>`).join("");
  return `<svg viewBox="88 88 336 336" aria-hidden="true" focusable="false" shape-rendering="geometricPrecision" style="display:block;width:100%;height:100%;overflow:visible">`
    + (detail ? `<defs><radialGradient id="${halo}"><stop offset=".46" stop-color="currentColor" style="stop-opacity:calc(.38 * var(--ny-halo, 1))"/><stop offset=".7" stop-color="currentColor" style="stop-opacity:calc(.12 * var(--ny-halo, 1))"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>`
      + `<g data-part="halo" opacity="0" style="${PIVOT};opacity:0"><circle cx="256" cy="256" r="140" fill="url(#${halo})"/></g>` : "")
    + `<g data-part="core" style="${PIVOT}"><circle cx="256" cy="256" r="64" fill="currentColor"/><circle data-part="flash" cx="256" cy="256" r="64" fill="#fff" style="opacity:0"/></g>`
    + `<g data-part="orbits" style="${PIVOT}"><g data-part="spin" style="${PIVOT}"><g transform="rotate(-35 256 256)">`
    + `<g data-part="trail">${ghosts}</g>${arcs}`
    + `</g></g></g></svg>`;
}

export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const supportsLinear = () => typeof CSS !== "undefined" && CSS.supports?.("animation-timing-function", "linear(0, 1)");

// Damped spring (ζ < 1) sampled as a linear() easing: overshoot then rest, no abrupt end.
export function springEasing(zeta = .6) {
  if (!supportsLinear()) return zeta < .55 ? "cubic-bezier(.34,1.56,.64,1)" : "cubic-bezier(.34,1.3,.64,1)";
  const wd = Math.sqrt(1 - zeta * zeta);
  const end = -Math.log(.002) / zeta;
  const points = [];
  for (let i = 0; i <= 60; i++) {
    const t = end * i / 60;
    points.push(i === 60 ? 1 : +(1 - Math.exp(-zeta * t) * (Math.cos(wd * t) + zeta / wd * Math.sin(wd * t))).toFixed(4));
  }
  return `linear(${points.join(", ")})`;
}

function parts(svg) {
  const q = (s) => svg.querySelector(s);
  return {
    core: q('[data-part="core"]'), flash: q('[data-part="flash"]'), halo: q('[data-part="halo"]'),
    orbits: q('[data-part="orbits"]'), spin: q('[data-part="spin"]'), trail: q('[data-part="trail"]'),
    arcs: [0, 1].map((i) => {
      const turn = q(`[data-part="turn"][data-arc="${i}"]:not([data-lag])`);
      const ghosts = TRAIL.map((g, k) => q(`[data-arc="${i}"][data-lag="${k}"]`)).filter(Boolean)
        .map((turnEl, k) => ({ turn: turnEl, path: turnEl.firstElementChild, lag: TRAIL[k].lag }));
      return { turn, path: turn.firstElementChild, ghosts };
    }),
  };
}

const css = (el) => getComputedStyle(el);
const matrix = (el) => { const t = css(el).transform; return !t || t === "none" ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(t); };
const angleOf = (el) => { const m = matrix(el); return Math.atan2(m.b, m.a) * 180 / Math.PI; };
const scaleOf = (el) => { const m = matrix(el); return Math.hypot(m.a, m.b); };
const opacityOf = (el) => parseFloat(css(el).opacity);
const offsetOf = (el) => parseFloat(css(el).strokeDashoffset) || 0;

// Loop described as data (selector, keyframes, duration, delay): the same source feeds the Web Animations API
// and the index.html CSS preboot (scripts/preboot-logo.mjs), hence a seamless handoff between them.
export const ORBIT_PERIOD = 1600;
const ARC_SEL = (i) => `[data-part="turn"][data-arc="${i}"]:not([data-lag])`;
const GHOST_SEL = (i, k) => `[data-arc="${i}"][data-lag="${k}"]`;
// Fade at both ends: the round cap never shows as an isolated dot.
const fadeEnds = [{ opacity: 0, easing: EASE.out }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .86, easing: EASE.fade }, { opacity: 0 }];

export function loopSpec({ detail = true, reducedMotion = false } = {}) {
  const loop = (sel, keyframes, duration, delay = 0) => ({ sel, keyframes, duration, delay });
  if (reducedMotion) return [loop('[data-part="core"]', [{ opacity: 1, easing: EASE.sine }, { opacity: .5, easing: EASE.sine }, { opacity: 1 }], 1800)];
  const P = ORBIT_PERIOD;
  // Continuous rotation (the only linear motion); head and tail speed up in turn: both ends are always moving.
  const spec = [loop('[data-part="spin"]', [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], P * 3)];
  for (const i of [0, 1]) {
    // The arc offset by half a period is also ~135° ahead: remove that so it stays opposite the other.
    const base = -i * 135;
    const copies = [{ sel: ARC_SEL(i), lag: 0 }, ...(detail ? TRAIL.map((g, k) => ({ sel: GHOST_SEL(i, k), lag: g.lag })) : [])];
    for (const { sel, lag } of copies) {
      const delay = lag - i * P / 2;
      spec.push(loop(sel, [{ transform: `rotate(${base}deg)` }, { transform: `rotate(${base + 150}deg)` }], P, delay));
      spec.push(loop(`${sel} > path`, [
        { strokeDashoffset: EMPTY, easing: "cubic-bezier(.55,0,.15,1)" }, { strokeDashoffset: 0, offset: .5, easing: "cubic-bezier(.6,0,.4,1)" },
        { strokeDashoffset: -EMPTY },
      ], P, delay));
      spec.push(loop(`${sel} > path`, fadeEnds, P, delay));
    }
  }
  // Breathing: the core swells, the glow brightens, the orbits barely follow.
  const breathe = (from, to) => [{ ...from, easing: EASE.sine }, { ...to, easing: EASE.sine }, { ...from }];
  spec.push(loop('[data-part="core"]', breathe({ transform: "scale(.86)" }, { transform: "scale(1)" }), P));
  if (detail) spec.push(loop('[data-part="halo"]', breathe({ opacity: .25, transform: "scale(.9)" }, { opacity: 1, transform: "scale(1.04)" }), P));
  spec.push(loop('[data-part="orbits"]', breathe({ transform: "scale(.985)" }, { transform: "scale(1.012)" }), P));
  return spec;
}

// Soft fade-in on creation (except when resuming the preboot, already visible).
export const FADE_IN = { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 240, easing: EASE.out };

// Both arcs settle on opposite slots (up to 180°), always turning forward.
function landings(starts) {
  const ahead = (from, parity) => { let k = Math.ceil((from + 24) / 180); if (((k % 2) + 2) % 2 !== parity) k += 1; return k * 180; };
  const options = [0, 1].map((first) => starts.map((a, i) => ahead(a, (first + i) % 2)));
  const cost = (l) => l.reduce((sum, v, i) => sum + v - starts[i], 0);
  return cost(options[0]) <= cost(options[1]) ? options[0] : options[1];
}

// startTime: moment (document.timeline) the loop started, to resume exactly the phase of a loop already on screen.
export function createSouffle(svg, { reducedMotion = prefersReducedMotion(), startTime = null } = {}) {
  const p = parts(svg);
  const supported = typeof svg.animate === "function";
  let loop = [], closing = [], state = "done", pending = null;
  const make = (list) => (el, keyframes, opts) => { if (!el) return null; const a = el.animate(keyframes, { fill: "both", ...opts }); list.push(a); return a; };

  function stop() { [...loop, ...closing].forEach((a) => a.cancel()); loop = []; closing = []; pending = null; }

  function restart() {
    stop();
    if (!supported) { state = "done"; return; }
    const play = make(loop);
    for (const l of loopSpec({ detail: Boolean(p.halo), reducedMotion })) {
      play(svg.querySelector(l.sel), l.keyframes, { duration: l.duration, delay: l.delay, iterations: Infinity });
    }
    if (startTime != null && Number.isFinite(startTime)) loop.forEach((a) => { a.startTime = startTime; });
    else if (!reducedMotion) play(svg, FADE_IN.keyframes, { duration: FADE_IN.duration, easing: FADE_IN.easing });
    state = "loading";
  }

  function close() {
    const play = make(closing);
    if (reducedMotion) {
      play(p.core, [{ opacity: opacityOf(p.core) }, { opacity: 1 }], { duration: 240, easing: EASE.out });
      return;
    }
    const D = SOUFFLE_DONE_MS;
    const snap = {
      core: scaleOf(p.core), orbits: scaleOf(p.orbits), spin: angleOf(p.spin), svg: opacityOf(svg),
      halo: p.halo && { opacity: opacityOf(p.halo), scale: scaleOf(p.halo) },
      arcs: p.arcs.map((a) => ({ offset: offsetOf(a.path), opacity: opacityOf(a.path), turn: angleOf(a.turn) })),
    };
    // The loop freezes where it is: the finish animations, created later, take precedence.
    // pause() only lands on the next frame: pin the time read above so a late frame (busy CPU) cannot shift the spin past the snapshot.
    loop.forEach((a) => { const t = a.currentTime; a.pause(); a.currentTime = t; });
    play(svg, [{ opacity: snap.svg }, { opacity: 1 }], { duration: 160 });

    {
      // An arc fading from its tail is rewritten as an arc growing from its head, rotated by as much: same image, forward motion.
      const arcs = snap.arcs.map((a) => a.offset < 0 ? { ...a, offset: -a.offset, turn: a.turn - a.offset * DEG_PER_UNIT } : a);
      const land = landings(arcs.map((a, i) => snap.spin + a.turn + i * 180));
      arcs.forEach((a, i) => {
        play(p.arcs[i].turn, [{ transform: `rotate(${a.turn}deg)` }, { transform: `rotate(${land[i] - snap.spin - i * 180}deg)` }], { duration: D, easing: springEasing(.62) });
        play(p.arcs[i].path, [{ strokeDashoffset: a.offset, opacity: a.opacity }, { strokeDashoffset: 0, opacity: 1 }], { duration: 420, easing: EASE.out });
      });
      play(p.orbits, [{ transform: `scale(${snap.orbits})` }, { transform: "scale(1)" }], { duration: 420, easing: EASE.inOut });
    }
    play(p.trail, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: EASE.fade });
    // The core winds up, lights up once as the orbits close, then returns exactly to its size.
    play(p.core, [
      { transform: `scale(${snap.core})`, easing: EASE.inOut }, { transform: "scale(.9)", offset: .34, easing: EASE.out },
      { transform: "scale(1.1)", offset: .5, easing: springEasing(.42) }, { transform: "scale(1)" },
    ], { duration: D });
    play(p.flash, [{ opacity: 0 }, { opacity: 0, offset: .4, easing: EASE.out }, { opacity: .5, offset: .5, easing: "cubic-bezier(.3,0,.2,1)" }, { opacity: 0 }], { duration: D });
    if (snap.halo) play(p.halo, [
      { opacity: snap.halo.opacity, transform: `scale(${snap.halo.scale})`, easing: EASE.inOut }, { opacity: .15, transform: "scale(.9)", offset: .38, easing: EASE.out },
      { opacity: 1, transform: "scale(1.1)", offset: .52, easing: "cubic-bezier(.3,0,.2,1)" }, { opacity: 0, transform: "scale(1.22)" },
    ], { duration: D });
  }

  function done() {
    if (state !== "loading") return pending || Promise.resolve();
    state = "closing";
    close();
    const mine = closing;
    pending = Promise.all(mine.map((a) => a.finished)).then(() => {
      if (closing !== mine) return;
      stop();
      state = "done";
    }, () => {});
    return pending;
  }

  restart();
  return { done, restart, destroy() { stop(); state = "done"; }, get state() { return state; } };
}
