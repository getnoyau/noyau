// SPDX-License-Identifier: AGPL-3.0-only
import React, { useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./folded-text.css";

const MIN_LINES = 14;
const MIN_CHARS = 1200;

// Les longs collages (journaux, specs) sont repliés : le fil reste lisible, un clic les déplie.
export function FoldedText({ text, children }) {
  const body = useRef(null);
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);
  const lines = String(text || "").split("\n").length;
  const long = lines > MIN_LINES || String(text || "").length > MIN_CHARS;
  useLayoutEffect(() => {
    const node = body.current;
    if (!node || !long) { setOverflow(false); return; }
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 24);
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [text, long]);
  if (!long) return children;
  const folded = !open;
  return <div className={`ny-folded${folded ? " folded" : ""}${overflow ? " overflow" : ""}`}>
    <div className="ny-folded-body" ref={body}>{children}</div>
    {(overflow || open) && <button type="button" className="ny-folded-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <AppIcon name="arrowUp" size={12}/>
      {open ? tr("common.collapse") : tr("folded.showAllLines", lines)}
    </button>}
  </div>;
}
