// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef } from "react";
import { AppIcon } from "../app-icon.jsx";
import { hapticTick } from "./haptics.js";
import { lockDirection, startsOnBackEdge, swipeDecision, swipeOffset, swipeThreshold } from "./swipe-gesture.js";
import "./swipe-row.css";

// Poignées de déplacement et zones marquées gardent leur propre geste ; un champ aussi, mais seulement en cours d'édition
// (le texte d'une tâche est un champ toujours affiché : on doit pouvoir glisser dessus).
const NO_SWIPE = "[data-no-swipe]";
const FIELD = "input, textarea, select, [contenteditable='true'], [contenteditable='']";
const keepsGesture = (target) => !!target?.closest?.(NO_SWIPE) || (!!target?.closest?.(FIELD) && target.closest(FIELD) === document.activeElement);
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Reveal({ side, action }) {
  return <span className={`ny-swipe-action ny-swipe-${side} ny-swipe-tone-${action.tone || "accent"}`} aria-hidden="true">
    {action.icon && <AppIcon name={action.icon} size={18} />}
    <span>{action.label}</span>
  </span>;
}

// Ligne glissable au doigt. leading = action révélée en glissant vers la droite, trailing = vers la gauche :
// { label, icon, tone: success|danger|warning|info|accent, onAction, dismiss }. dismiss : la ligne sort avant l'action.
// Le geste s'ajoute aux contrôles existants : chaque action doit rester accessible dans le menu de la ligne.
export function SwipeRow({ as: Tag = "div", className = "", leading = null, trailing = null, disabled = false, children, ...rest }) {
  const root = useRef(null);
  const content = useRef(null);
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const enabled = !disabled && (leading || trailing);

  const place = (offset, { animate = false } = {}) => {
    const node = content.current; const host = root.current;
    if (!node || !host) return;
    node.style.transition = animate && !reducedMotion() ? "" : "none";
    node.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : "";
    host.dataset.swipe = offset > 0 ? "leading" : offset < 0 ? "trailing" : "";
    host.style.setProperty("--ny-swipe-offset", `${Math.abs(offset)}px`);
  };

  const finish = (event, cancelled = false) => {
    const state = gesture.current; gesture.current = null;
    if (!state || state.axis !== "x") return;
    root.current?.removeAttribute("data-swiping");
    root.current?.removeAttribute("data-armed");
    const dx = event.clientX - state.x;
    const last = state.samples[0];
    const velocity = last ? (event.clientX - last.x) / Math.max(1, event.timeStamp - last.t) : 0;
    const side = cancelled ? null : swipeDecision(dx, velocity, { width: state.width, leading: !!leading, trailing: !!trailing });
    const action = side === "leading" ? leading : side === "trailing" ? trailing : null;
    if (!action) { place(0, { animate: true }); return; }
    if (!state.armed) hapticTick(true);
    if (action.dismiss) {
      place((side === "leading" ? 1 : -1) * state.width, { animate: true });
      setTimeout(() => { action.onAction?.(); place(0); }, reducedMotion() ? 0 : 180);
    } else {
      place(0, { animate: true });
      action.onAction?.();
    }
  };

  const handlers = enabled ? {
    // Phase de capture : un enfant qui arrête la propagation (texte éditable d'une tâche) ne bloque pas le geste.
    onPointerDownCapture: (event) => {
      if (event.pointerType !== "touch" || !event.isPrimary || startsOnBackEdge(event.clientX)) return;
      if (keepsGesture(event.target)) return;
      gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, armed: false, width: root.current?.getBoundingClientRect().width || 360, samples: [] };
    },
    onPointerMoveCapture: (event) => {
      const state = gesture.current;
      if (!state || event.pointerId !== state.id) return;
      // A child picked up by a long press (task card being carried) owns the gesture.
      if (root.current?.hasAttribute("data-holding")) { if (state.axis === "x") place(0); gesture.current = null; return; }
      const dx = event.clientX - state.x; const dy = event.clientY - state.y;
      if (!state.axis) {
        state.axis = lockDirection(dx, dy);
        if (state.axis === "y") { gesture.current = null; return; }
        if (state.axis === "x") { root.current?.setAttribute("data-swiping", ""); try { root.current?.setPointerCapture(event.pointerId); } catch { /* déjà relâché */ } }
      }
      if (state.axis !== "x") return;
      state.samples = [{ x: event.clientX, t: event.timeStamp }, ...state.samples].slice(0, 2);
      const allowed = dx > 0 ? !!leading : !!trailing;
      const armed = allowed && Math.abs(dx) >= swipeThreshold(state.width);
      if (armed !== state.armed) { state.armed = armed; if (armed) hapticTick(); root.current?.toggleAttribute("data-armed", armed); }
      place(swipeOffset(dx, { width: state.width, leading: !!leading, trailing: !!trailing }));
    },
    onPointerUpCapture: (event) => {
      if (gesture.current?.axis === "x") suppressClick.current = true;
      finish(event);
    },
    onPointerCancelCapture: (event) => finish(event, true),
    onClickCapture: (event) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault(); event.stopPropagation();
    },
  } : {};

  return <Tag ref={root} className={`ny-swipe ${className}`.trim()} {...rest} {...handlers}>
    {enabled && leading && <Reveal side="leading" action={leading} />}
    {enabled && trailing && <Reveal side="trailing" action={trailing} />}
    <div ref={content} className="ny-swipe-content">{children}</div>
  </Tag>;
}
