// SPDX-License-Identifier: AGPL-3.0-only
// Clavier virtuel sur téléphone : expose la zone réellement visible en variables CSS pour coller la saisie au clavier.
// iOS (Safari, WKWebView) réduit seulement visualViewport ; Android en adjustResize réduit aussi innerHeight : la référence
// est donc la plus grande hauteur vue clavier fermé.
export const KEYBOARD_THRESHOLD = 120;

export function keyboardMetrics({ baseline, layoutHeight, visualHeight, offsetTop = 0, focused }) {
  const visible = Math.round(visualHeight || layoutHeight || 0);
  const reference = Math.max(Math.round(baseline || 0), Math.round(layoutHeight || 0), visible);
  const inset = Math.max(0, reference - visible - Math.max(0, Math.round(offsetTop)));
  const open = Boolean(focused) && reference - visible > KEYBOARD_THRESHOLD;
  return { open, height: visible, top: Math.max(0, Math.round(offsetTop)), inset: open ? inset : 0, baseline: focused ? reference : Math.max(Math.round(layoutHeight || 0), visible) };
}

export function isEditable(element) {
  if (!element || element.nodeType !== 1) return false;
  if (element.matches?.("input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), textarea, select, [contenteditable=''], [contenteditable=true]")) return true;
  return Boolean(element.closest?.("[contenteditable=true]"));
}

const listeners = new Set();
let state = { open: false, height: 0, top: 0, inset: 0 };
let installed = false;

export function subscribeKeyboard(listener) {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

// Pose --ny-vv-height, --ny-vv-top, --ny-keyboard-inset et la classe ny-keyboard-open sur <html>. Une seule installation.
export function installViewportVars(win = typeof window === "undefined" ? null : window) {
  if (!win || installed) return () => {};
  installed = true;
  const doc = win.document;
  const root = doc.documentElement;
  const viewport = win.visualViewport;
  let baseline = Math.max(win.innerHeight, viewport?.height || 0);
  let frame = 0;
  const apply = () => {
    frame = 0;
    const metrics = keyboardMetrics({ baseline, layoutHeight: win.innerHeight, visualHeight: viewport?.height || win.innerHeight, offsetTop: viewport?.offsetTop || 0, focused: isEditable(doc.activeElement) });
    baseline = metrics.baseline;
    root.style.setProperty("--ny-vv-height", `${metrics.height}px`);
    root.style.setProperty("--ny-vv-top", `${metrics.top}px`);
    root.style.setProperty("--ny-keyboard-inset", `${metrics.inset}px`);
    root.classList.toggle("ny-keyboard-open", metrics.open);
    if (metrics.open !== state.open || metrics.height !== state.height || metrics.top !== state.top) {
      state = { open: metrics.open, height: metrics.height, top: metrics.top, inset: metrics.inset };
      listeners.forEach((listener) => listener(state));
    }
  };
  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(apply); };
  // focusout précède le focusin suivant : attendre une image évite un clignotement de la barre du bas.
  const later = () => win.setTimeout(schedule, 60);
  doc.addEventListener("focusin", schedule);
  doc.addEventListener("focusout", later);
  win.addEventListener("resize", schedule);
  win.addEventListener("orientationchange", () => { baseline = 0; later(); });
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  apply();
  return () => {
    installed = false;
    doc.removeEventListener("focusin", schedule);
    doc.removeEventListener("focusout", later);
    win.removeEventListener("resize", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
  };
}
