// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../use-dismiss.js";

const EDGE = 8;

// Button of the calm sidebar with its menu. The menu is drawn in <body>: the sidebar's backdrop blur traps fixed children.
// children: a function that receives close().
export function QuietMenu({ trigger, label, title = label, className = "", menuClassName = "", width = 248, tour, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const button = useRef(null);
  const menu = useRef(null);
  // Focus goes back to the button, unless the person moved it out of the menu.
  const close = () => { if (menu.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true }); setIsOpen(false); };
  useDismiss(isOpen, close, button, menu);
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const update = () => {
      const box = button.current?.getBoundingClientRect();
      if (box) setPlace({ top: box.bottom + 4, left: Math.max(EDGE, Math.min(box.left, window.innerWidth - width - EDGE)), width });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [isOpen, width]);
  const items = () => [...(menu.current?.querySelectorAll("button") || [])];
  useEffect(() => { if (isOpen && place) (menu.current?.querySelector("[aria-current], [aria-checked=true]") || items()[0])?.focus({ preventScroll: true }); }, [isOpen, Boolean(place)]);
  const onKeyDown = (event) => {
    // The menu is drawn at the end of the page: Tab goes on from the button.
    if (event.key === "Tab") { close(); return; }
    const list = items();
    const at = list.indexOf(document.activeElement);
    const next = { ArrowDown: (at + 1) % list.length, ArrowUp: (at - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined || !list.length) return;
    event.preventDefault();
    list[next].focus();
  };
  const onButtonKeyDown = (event) => { if (event.key === "ArrowDown" && !isOpen) { event.preventDefault(); setIsOpen(true); } };
  return <>
    <button type="button" ref={button} data-tour={tour} className={className} aria-haspopup="menu" aria-expanded={isOpen} aria-label={label} title={title} onClick={() => setIsOpen((value) => !value)} onKeyDown={onButtonKeyDown}>{trigger}</button>
    {isOpen && place && createPortal(<div ref={menu} role="menu" aria-label={title} className={`nycl-menu ${menuClassName}`} style={place} onKeyDown={onKeyDown}>{children(close)}</div>, document.body)}
  </>;
}
