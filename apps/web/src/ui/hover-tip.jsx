// SPDX-License-Identifier: AGPL-3.0-only
// One styled tooltip for every element with data-tip (and an optional data-tip-kbd): mouse hover or keyboard focus.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./hover-tip.css";

const DELAY_MS = 120;
const WARM_MS = 800;
const GAP = 8;
const MARGIN = 8;

export function HoverTipHost() {
  const [tip, setTip] = useState(null);
  const bubble = useRef(null);
  const [place, setPlace] = useState(null);
  useEffect(() => {
    let timer = null;
    let lastHidden = 0;
    let current = null;
    const hide = () => {
      clearTimeout(timer);
      if (current) lastHidden = Date.now();
      current = null;
      setTip(null);
    };
    const show = (target, delay) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!target.isConnected) return;
        current = target;
        setPlace(null);
        setTip({ target, text: target.dataset.tip, kbd: target.dataset.tipKbd || "" });
      }, delay);
    };
    const over = (event) => {
      if (event.pointerType && event.pointerType !== "mouse") return;
      const target = event.target.closest?.("[data-tip]");
      if (target === current) return;
      if (!target) { hide(); return; }
      // Moving from one tipped control to the next shows the next at once.
      show(target, current || Date.now() - lastHidden < WARM_MS ? 0 : DELAY_MS);
    };
    const focus = (event) => {
      const target = event.target.closest?.("[data-tip]");
      if (target && target.matches(":focus-visible")) show(target, 0);
    };
    document.addEventListener("pointerover", over, true);
    document.addEventListener("focusin", focus, true);
    document.addEventListener("focusout", hide, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("focusin", focus, true);
      document.removeEventListener("focusout", hide, true);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);
  // Below the control, centered; above when there is no room; always inside the window.
  useLayoutEffect(() => {
    if (!tip || place || !bubble.current) return;
    const anchor = tip.target.getBoundingClientRect();
    const box = bubble.current.getBoundingClientRect();
    const left = Math.min(Math.max(MARGIN, anchor.left + anchor.width / 2 - box.width / 2), window.innerWidth - box.width - MARGIN);
    const below = anchor.bottom + GAP;
    const above = below + box.height > window.innerHeight - MARGIN;
    const top = above ? Math.max(MARGIN, anchor.top - GAP - box.height) : below;
    // The arrow points at the control's center even when the bubble is pushed back inside the window.
    const arrow = Math.min(Math.max(10, anchor.left + anchor.width / 2 - left), box.width - 10);
    setPlace({ left, top, above, arrow });
  }, [tip, place]);
  if (!tip?.text) return null;
  return createPortal(
    <div ref={bubble} className={`ny-hovertip${place?.above ? " is-above" : ""}`} role="tooltip" style={place ? { left: place.left, top: place.top, "--ny-hovertip-arrow": `${place.arrow}px` } : { left: -9999, top: 0, visibility: "hidden" }}>
      <span>{tip.text}</span>{tip.kbd && <kbd>{tip.kbd}</kbd>}
    </div>,
    document.body,
  );
}
