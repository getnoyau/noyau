// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../use-dismiss.js";

const EDGE = 8;

// Button of the calm sidebar with its menu. The menu is drawn in <body>: the sidebar's backdrop blur traps fixed children.
// children: a function that receives close(). isPanel: a form (dialog keys) instead of a menu, beside the sidebar so that it stays in sight; `keep` is what can be used without closing it.
export function QuietMenu({ trigger, label, title = label, className = "", menuClassName = "", width = 248, tour, tip, isPanel = false, keep, onClose, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const button = useRef(null);
  const menu = useRef(null);
  // Focus goes back to the button, unless the person moved it out of the menu.
  const close = () => { if (menu.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true }); setIsOpen(false); onClose?.(); };
  useDismiss(isOpen, close, isPanel && keep ? keep : button, menu);
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const update = () => {
      const box = button.current?.getBoundingClientRect();
      const side = isPanel && button.current.closest(".ny-sidebar")?.getBoundingClientRect();
      if (side) {
        const { top } = (keep?.current || button.current).getBoundingClientRect();
        setPlace({ top, left: side.right + width + EDGE * 2 <= window.innerWidth ? side.right + EDGE : Math.max(EDGE, side.left - width - EDGE), width, maxHeight: `${Math.round(window.innerHeight - top - EDGE)}px` });
      } else if (box) setPlace({ top: box.bottom + 4, left: Math.max(EDGE, Math.min(box.left, window.innerWidth - width - EDGE)), width, maxHeight: `min(calc(70vh / var(--ny-zoom, 1)), ${Math.round(window.innerHeight - box.bottom - 4 - EDGE)}px)` });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [isOpen, width, isPanel, keep]);
  const items = () => [...(menu.current?.querySelectorAll("button") || [])];
  useEffect(() => { if (isOpen && place) (menu.current?.querySelector("[aria-current], [aria-checked=true]") || menu.current?.querySelector("[data-menu-first]") || items()[0])?.focus({ preventScroll: true }); }, [isOpen, Boolean(place), isPanel]);
  const onPanelKeyDown = (event) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const list = items().filter((item) => item.tabIndex >= 0);
    const edge = event.shiftKey ? list[0] : list.at(-1);
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? list.at(-1) : list[0])?.focus(); }
  };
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
    <button type="button" ref={button} data-tour={tour} className={className} aria-haspopup={isPanel ? "dialog" : "menu"} aria-expanded={isOpen} aria-label={label} title={tip ? undefined : title} data-tip={tip} onClick={() => { if (isOpen) close(); else setIsOpen(true); }} onKeyDown={onButtonKeyDown}>{trigger}</button>
    {isOpen && place && createPortal(<div ref={menu} role={isPanel ? "dialog" : "menu"} aria-label={title} className={`nycl-menu ${menuClassName}`} style={place} onKeyDown={isPanel ? onPanelKeyDown : onKeyDown}>{children(close)}</div>, document.body)}
  </>;
}
