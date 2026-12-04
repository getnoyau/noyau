// SPDX-License-Identifier: AGPL-3.0-only
// Shared behaviour of every modal window (.ny-modal-layer, the palette, notification sheets, the Git drawer), whichever component renders it:
// focus moves inside on open and comes back on close, Tab stays inside, Escape closes the topmost one only.
// Components that already handle Escape keep doing so; this only fills the gap when nothing reacted.

export const LAYER_SELECTOR = [".ny-modal-layer", ".palette-backdrop", ".nyc-layer"].join(", ");
const PANEL_SELECTOR = "[role=dialog], [role=alertdialog], .ny-modal, .palette";
const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), [contenteditable=true]";

import { tr } from "./i18n.js";

const shown = (el) => el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
export function openLayers(doc = document) {
  return [...doc.querySelectorAll(LAYER_SELECTOR)].filter((el) => shown(el) && !el.parentElement?.closest(LAYER_SELECTOR));
}
export function topLayer(doc = document) {
  const layers = openLayers(doc);
  // Later in the DOM wins on equal z-index; portals land at the end of body.
  return layers.sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0))[layers.length - 1] || null;
}
const panelOf = (layer) => (layer.matches(PANEL_SELECTOR) ? layer : layer.querySelector(PANEL_SELECTOR)) || layer;
const focusables = (root) => [...root.querySelectorAll(FOCUSABLE)].filter((el) => shown(el) && !el.closest("[inert], [aria-hidden=true]"));

// Closes a layer the way a click on its backdrop would; layers that refuse (busy) stay open.
function dismiss(layer) {
  const panel = panelOf(layer);
  const close = panel.querySelector(":scope [data-layer-close], :scope .modal-head [aria-label='Fermer'], :scope .modal-head [aria-label='Close']");
  if (layer.matches(".nyc-layer") && close) { close.click(); return; }
  for (const type of ["mousedown", "mouseup", "click"]) {
    if (!layer.isConnected) return;
    layer.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
}

let labelSeq = 0;
// Modals written without ARIA still announce as dialogs named by their heading; a bare "×" gets a name.
export function describeLayer(layer) {
  const panel = panelOf(layer);
  if (panel === layer && !layer.matches(PANEL_SELECTOR)) return;
  if (!panel.hasAttribute("role")) panel.setAttribute("role", "dialog");
  if (!panel.hasAttribute("aria-modal")) panel.setAttribute("aria-modal", "true");
  if (!panel.hasAttribute("aria-label") && !panel.hasAttribute("aria-labelledby")) {
    const heading = panel.querySelector("h1, h2, h3");
    if (heading) { if (!heading.id) heading.id = `ny-layer-title-${++labelSeq}`; panel.setAttribute("aria-labelledby", heading.id); }
  }
  for (const button of panel.querySelectorAll("button:not([aria-label])")) if (/^[×✕✖]$/.test(button.textContent.trim())) button.setAttribute("aria-label", tr("common.close"));
}

export function installOverlayLayers(win = window) {
  const doc = win.document;
  const restore = new Map();
  const seen = new WeakSet();
  const focusInto = (layer) => {
    const panel = panelOf(layer);
    if (panel.contains(doc.activeElement)) return;
    const target = panel.querySelector("[autofocus]") || panel.querySelector("[data-autofocus]") || focusables(panel).find((el) => el.matches("input:not([type=checkbox]):not([type=radio]), textarea, select")) || panel;
    if (target === panel && !panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
    target.focus?.({ preventScroll: true });
  };
  const sync = () => {
    for (const layer of openLayers(doc)) {
      if (seen.has(layer)) continue;
      seen.add(layer);
      describeLayer(layer);
      const previous = doc.activeElement;
      restore.set(layer, previous && previous !== doc.body ? previous : null);
      // Let the component's own autofocus run first; check again once a slow first render has settled.
      const settle = () => { if (layer.isConnected && topLayer(doc) === layer) focusInto(layer); };
      win.requestAnimationFrame(settle);
      win.setTimeout(settle, 160);
    }
    for (const [layer, previous] of restore) {
      if (layer.isConnected && shown(layer)) continue;
      restore.delete(layer);
      const top = topLayer(doc);
      if (top) { if (!panelOf(top).contains(doc.activeElement)) focusInto(top); }
      else if (previous?.isConnected && (doc.activeElement === doc.body || !doc.activeElement)) previous.focus?.({ preventScroll: true });
    }
  };
  const observer = new win.MutationObserver(sync);
  observer.observe(doc.body, { childList: true, subtree: true });
  sync();

  const onKey = (event) => {
    if (event.key === "Escape") {
      const layer = topLayer(doc);
      if (!layer || event.defaultPrevented || event.isComposing) return;
      // Give the component's own handler (possibly batched by React) a chance, then close what is still open.
      win.setTimeout(() => { if (layer.isConnected && shown(layer) && topLayer(doc) === layer) dismiss(layer); }, 0);
      return;
    }
    if (event.key !== "Tab") return;
    const layer = topLayer(doc);
    if (!layer) return;
    const panel = panelOf(layer);
    const items = focusables(panel);
    if (!items.length) { event.preventDefault(); panel.focus?.(); return; }
    const first = items[0], last = items[items.length - 1];
    const active = doc.activeElement;
    if (!panel.contains(active)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (event.shiftKey && (active === first || active === panel)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };
  win.addEventListener("keydown", onKey);
  return () => { observer.disconnect(); win.removeEventListener("keydown", onKey); };
}
