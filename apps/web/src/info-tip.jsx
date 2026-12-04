// SPDX-License-Identifier: AGPL-3.0-only
// Detail behind a small "i": opens on hover or tap, closes on Escape, tap away or once its button scrolls off screen.
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./info-tip.css";

const GAP = 6, MARGIN = 12;

export function InfoTip({ children, label = tr("common.details") }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [place, setPlace] = useState(null);
  const root = useRef(null);
  const pop = useRef(null);
  const id = useId();
  const close = () => { setOpen(false); setPinned(false); };
  // Fixed position clamped to the viewport: the tip never leaves the screen, even beside a long title on a phone.
  useLayoutEffect(() => {
    if (!open || place || !root.current || !pop.current) return;
    const button = root.current.getBoundingClientRect();
    const box = pop.current.getBoundingClientRect();
    const left = Math.min(Math.max(MARGIN, button.left + button.width / 2 - box.width / 2), window.innerWidth - box.width - MARGIN);
    const below = button.bottom + GAP;
    const top = below + box.height > window.innerHeight - MARGIN && button.top - GAP - box.height > MARGIN ? button.top - GAP - box.height : below;
    setPlace({ left, top });
  }, [open, place]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (!root.current?.contains(event.target)) close(); };
    const key = (event) => { if (event.key === "Escape") { close(); root.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    // Follow the button while the page scrolls; close once it leaves the screen.
    const follow = () => { const box = root.current?.getBoundingClientRect(); if (!box || box.bottom < 0 || box.top > window.innerHeight) close(); else setPlace(null); };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); window.removeEventListener("scroll", follow, true); window.removeEventListener("resize", follow); };
  }, [open]);
  const hover = (on) => (event) => { if (event.pointerType === "mouse" && !pinned) { setPlace(null); setOpen(on); } };
  return <span className="ny-tip" ref={root} onPointerEnter={hover(true)} onPointerLeave={hover(false)}>
    <button type="button" className="ny-tip-btn" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={() => { if (pinned) close(); else { setPlace(null); setOpen(true); setPinned(true); } }}>
      <AppIcon name="info" size={15}/>
    </button>
    {open && <span ref={pop} id={id} role="tooltip" className="ny-tip-pop" style={place ? { left: place.left, top: place.top } : { visibility: "hidden", left: 0, top: 0 }}>{children}</span>}
  </span>;
}
