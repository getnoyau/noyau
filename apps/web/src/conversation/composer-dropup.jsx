// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../use-dismiss.js";
import { subscribeKeyboard } from "../mobile/viewport.js";
import "./composer-dropup.css";

const ITEMS = "[role^=menuitem]:not(:disabled)";
// A menu never takes more than this share of the screen height; it scrolls inside.
const MAX_SCREEN_SHARE = 0.6;

// Menu that opens upward from a composer pill, outside the composer (which clips its overflow), never off screen.
export function DropUp({ anchor, open, onClose, label, className = "", width = 300, children }) {
  const menu = useRef(null);
  const [place, setPlace] = useState(null);
  const wasOpen = useRef(false);
  useDismiss(open, onClose, anchor, menu);
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return undefined; }
    const measure = () => {
      const box = anchor.current?.getBoundingClientRect();
      if (!box) return;
      const shown = Math.min(width, window.innerWidth - 16);
      // iOS shrinks only visualViewport for the keyboard: the room above the pill starts at its top, not at 0.
      const { offsetTop = 0, height = window.innerHeight } = window.visualViewport || {};
      setPlace({ left: Math.max(8, Math.min(box.left, window.innerWidth - shown - 8)), bottom: window.innerHeight - box.top + 6, width: shown, maxHeight: Math.max(160, Math.min(box.top - offsetTop - 16, Math.round(height * MAX_SCREEN_SHARE))) });
    };
    measure();
    window.addEventListener("resize", measure);
    const unsubscribe = subscribeKeyboard(measure);
    return () => { window.removeEventListener("resize", measure); unsubscribe(); };
  }, [open, width, anchor]);
  const placed = Boolean(place);
  useEffect(() => {
    if (!placed) return;
    (menu.current?.querySelector(`${ITEMS}[aria-checked=true]`) || menu.current?.querySelector(ITEMS))?.focus();
  }, [placed]);
  // Focus goes back to the pill, never lost on <body>.
  useEffect(() => {
    if (wasOpen.current && !open && (!document.activeElement || document.activeElement === document.body)) anchor.current?.querySelector("button")?.focus();
    wasOpen.current = open;
  }, [open, anchor]);
  if (!open) return null;
  const move = (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...menu.current.querySelectorAll(ITEMS)];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  };
  return createPortal(
    <div ref={menu} role="menu" aria-label={label} className={`ny-dropup ${className}`.trim()} onKeyDown={move}
      style={place ? { left: place.left, bottom: place.bottom, width: place.width, maxHeight: place.maxHeight } : { visibility: "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}

// Small rising bars: how much the model thinks, at a glance.
export function LevelGauge({ index, count }) {
  const bars = Math.max(1, Math.min(count, 5));
  const filled = count <= 1 ? bars : Math.round(((index + 1) / count) * bars);
  return <span className="ny-level-gauge" aria-hidden="true">
    {Array.from({ length: bars }, (_, bar) => <i key={bar} className={bar < filled ? "on" : ""} style={{ height: `${40 + (60 * bar) / Math.max(1, bars - 1)}%` }} />)}
  </span>;
}
