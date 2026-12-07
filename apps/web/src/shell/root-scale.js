// SPDX-License-Identifier: AGPL-3.0-only
// Wide screens: the whole interface scales up (zoom on <html>) so 2560 and 4K displays at 100 % read like a laptop.
// The step comes from the window width in CSS px, so a manual browser or Electron zoom (which shrinks it) is respected.
// Under CSS zoom Chromium reports rects and pointer coordinates in screen px while styles are written in CSS px:
// once a scale applies, the patches below keep every script (popovers, drag and drop, xterm, canvases) in CSS px.
// Full HD (1920) keeps 1: most desktops are there and read fine at 100 %.
export const SCALE_STEPS = [[3200, 1.5], [2400, 1.25], [2200, 1.1]];
// The coordinate patches below match Chromium's zoom reporting (Chrome, Edge, Electron); other engines keep 1.
export const isChromium = (nav = globalThis.navigator) => /\b(Chrome|Chromium)\//.test(nav?.userAgent || "") && !/\bFirefox\//.test(nav?.userAgent || "");

export function scaleFor(width) {
  for (const [min, scale] of SCALE_STEPS) if (width >= min) return scale;
  return 1;
}

let zoom = 1;
let patched = false;
export const rootZoom = () => zoom;

function divideRect(rect) {
  if (zoom === 1 || !rect) return rect;
  return new DOMRect(rect.x / zoom, rect.y / zoom, rect.width / zoom, rect.height / zoom);
}

function wrapRectList(list) {
  if (zoom === 1) return list;
  const rects = Array.from(list, divideRect);
  rects.item = (index) => rects[index] || null;
  return rects;
}

function patchGetter(proto, name, map) {
  const descriptor = proto && Object.getOwnPropertyDescriptor(proto, name);
  if (!descriptor?.get) return;
  Object.defineProperty(proto, name, { ...descriptor, get() { return map(descriptor.get.call(this)); } });
}

function patchMethod(proto, name, wrap) {
  const original = proto?.[name];
  if (typeof original === "function") proto[name] = wrap(original);
}

function install(win) {
  if (patched) return;
  patched = true;
  const toCss = (value) => (zoom === 1 || typeof value !== "number" ? value : value / zoom);
  const toScreen = (value) => (zoom === 1 ? value : value * zoom);
  for (const proto of [win.Element?.prototype, win.Range?.prototype]) {
    patchMethod(proto, "getBoundingClientRect", (original) => function getBoundingClientRect() { return divideRect(original.call(this)); });
    patchMethod(proto, "getClientRects", (original) => function getClientRects() { return wrapRectList(original.call(this)); });
  }
  for (const name of ["clientX", "clientY", "pageX", "pageY", "x", "y", "movementX", "movementY", "offsetX", "offsetY"]) patchGetter(win.MouseEvent?.prototype, name, toCss);
  for (const name of ["clientX", "clientY", "pageX", "pageY", "radiusX", "radiusY"]) patchGetter(win.Touch?.prototype, name, toCss);
  patchMethod(win.Document?.prototype, "elementFromPoint", (original) => function elementFromPoint(x, y) { return original.call(this, toScreen(x), toScreen(y)); });
  patchMethod(win.Document?.prototype, "elementsFromPoint", (original) => function elementsFromPoint(x, y) { return original.call(this, toScreen(x), toScreen(y)); });
  patchMethod(win.Document?.prototype, "caretRangeFromPoint", (original) => function caretRangeFromPoint(x, y) { return original.call(this, toScreen(x), toScreen(y)); });
  patchMethod(win.Document?.prototype, "caretPositionFromPoint", (original) => function caretPositionFromPoint(x, y, options) { return original.call(this, toScreen(x), toScreen(y), options); });
  for (const name of ["innerWidth", "innerHeight"]) {
    const descriptor = Object.getOwnPropertyDescriptor(win, name) || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(win), name);
    if (descriptor?.get) Object.defineProperty(win, name, { configurable: true, enumerable: true, get: () => toCss(descriptor.get.call(win)), set: descriptor.set ? (value) => descriptor.set.call(win, value) : undefined });
  }
  // <html> carries the zoom, so its own box and the window scroll are measured in screen px, unlike its descendants.
  const isRoot = (element) => element === win.document.documentElement;
  const ElementProto = win.Element?.prototype;
  for (const name of ["clientWidth", "clientHeight", "scrollWidth", "scrollHeight"]) {
    const descriptor = ElementProto && Object.getOwnPropertyDescriptor(ElementProto, name);
    if (descriptor?.get) Object.defineProperty(ElementProto, name, { ...descriptor, get() { const value = descriptor.get.call(this); return isRoot(this) ? Math.round(toCss(value)) : value; } });
  }
  for (const name of ["scrollTop", "scrollLeft"]) {
    const descriptor = ElementProto && Object.getOwnPropertyDescriptor(ElementProto, name);
    if (descriptor?.get && descriptor.set) Object.defineProperty(ElementProto, name, { ...descriptor, get() { const value = descriptor.get.call(this); return isRoot(this) ? toCss(value) : value; }, set(value) { descriptor.set.call(this, isRoot(this) ? toScreen(value) : value); } });
  }
  const scrollArgs = (args) => (typeof args[0] === "object" && args[0] ? [{ ...args[0], ...(args[0].left != null ? { left: toScreen(args[0].left) } : {}), ...(args[0].top != null ? { top: toScreen(args[0].top) } : {}) }] : args.map((value) => (typeof value === "number" ? toScreen(value) : value)));
  for (const name of ["scrollTo", "scroll", "scrollBy"]) {
    const original = win[name];
    if (typeof original === "function") win[name] = function scrollWindow(...args) { return original.apply(win, scrollArgs(args)); };
    patchMethod(ElementProto, name, (method) => function scrollElement(...args) { return method.apply(this, isRoot(this) ? scrollArgs(args) : args); });
  }
  for (const name of ["scrollX", "scrollY", "pageXOffset", "pageYOffset"]) {
    const descriptor = Object.getOwnPropertyDescriptor(win, name) || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(win), name);
    if (descriptor?.get) Object.defineProperty(win, name, { configurable: true, enumerable: true, get: () => toCss(descriptor.get.call(win)) });
  }
  for (const name of ["width", "height", "offsetLeft", "offsetTop", "pageLeft", "pageTop"]) patchGetter(win.VisualViewport?.prototype, name, toCss);
  // Canvases (xterm, charts) size their backing store from devicePixelRatio: zoomed CSS px need more device px to stay sharp.
  const ratio = Object.getOwnPropertyDescriptor(win, "devicePixelRatio") || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(win), "devicePixelRatio");
  if (ratio?.get) Object.defineProperty(win, "devicePixelRatio", { configurable: true, enumerable: true, get: () => ratio.get.call(win) * zoom });
}

/** Applies the scale of the current window width and follows resizes. `rawWidth` reads the width before any patch. */
export function startRootScale(win = window) {
  if (!isChromium(win.navigator)) return () => {};
  const root = win.document.documentElement;
  const descriptor = Object.getOwnPropertyDescriptor(win, "innerWidth") || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(win), "innerWidth");
  const rawWidth = () => (descriptor?.get ? descriptor.get.call(win) : win.innerWidth);
  const apply = () => {
    const next = scaleFor(rawWidth());
    if (next === zoom && root.dataset.scale === String(next)) return;
    if (next !== 1) install(win);
    zoom = next;
    root.style.zoom = next === 1 ? "" : String(next);
    root.style.setProperty("--ny-zoom", String(next));
    root.dataset.scale = String(next);
    win.dispatchEvent(new CustomEvent("noyau:root-scale", { detail: next }));
  };
  apply();
  win.addEventListener("resize", apply);
  return () => win.removeEventListener("resize", apply);
}
