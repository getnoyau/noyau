// SPDX-License-Identifier: AGPL-3.0-only
// Horizontal strips that scroll: a fade on each side that hides more content, and optional arrows to reach it without a trackpad.
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import "./scroll-edges.css";

const NONE = { start: false, end: false };
const SAME = (a, b) => a.start === b.start && a.end === b.end;

// Marks the strip with data-more-start / data-more-end (read by .ny-scroll-fade).
// Returns a callback ref for the strip, the flags and the strip itself; a callback ref follows a strip that mounts later.
export function useScrollEdges() {
  const [el, setEl] = useState(null);
  const [edges, setEdges] = useState(NONE);
  useEffect(() => {
    if (!el) { setEdges((prev) => (SAME(prev, NONE) ? prev : NONE)); return undefined; }
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const offset = Math.abs(el.scrollLeft); // negative in right-to-left layouts
      const next = { start: max > 1 && offset > 1, end: max > 1 && offset < max - 1 };
      el.toggleAttribute("data-more-start", next.start);
      el.toggleAttribute("data-more-end", next.end);
      setEdges((prev) => (SAME(prev, next) ? prev : next));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    resize?.observe(el);
    const mutation = typeof MutationObserver === "function" ? new MutationObserver(update) : null;
    mutation?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { el.removeEventListener("scroll", update); resize?.disconnect(); mutation?.disconnect(); };
  }, [el]);
  return [setEl, edges, el];
}

// Arrow buttons for the strip's ends; render them next to the strip inside a flex row.
export function ScrollArrows({ target: el, edges }) {
  const step = (direction) => {
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: direction * rtl * Math.max(120, el.clientWidth * 0.7), behavior: "smooth" });
  };
  return <>
    {edges.start && <button type="button" className="ny-scroll-arrow start" tabIndex={-1} aria-label={tr("common.scrollBack")} onClick={() => step(-1)}><AppIcon name="chevron" size={14} /></button>}
    {edges.end && <button type="button" className="ny-scroll-arrow end" tabIndex={-1} aria-label={tr("common.scrollForward")} onClick={() => step(1)}><AppIcon name="chevron" size={14} /></button>}
  </>;
}
