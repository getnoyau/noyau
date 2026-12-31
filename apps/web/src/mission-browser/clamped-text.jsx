// SPDX-License-Identifier: AGPL-3.0-only
// An agent's text cut to one line (full text in the tooltip); a tap shows the rest. The toggle only appears when something is hidden.
import React, { useLayoutEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import "./clamped-text.css";

export function ClampedText({ text, className = "" }) {
  const ref = useRef(null);
  const [isOpen, setIsOpen] = useState(() => String(text || "").includes("\n"));
  const [isCut, setIsCut] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || isOpen) return undefined;
    const measure = () => setIsCut(node.scrollWidth > node.clientWidth + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [text, isOpen]);
  return (
    <div className={`clamped-text${isOpen ? " is-open" : ""} ${className}`}>
      <p ref={ref} className={`clamped-text-body${isOpen ? "" : " is-clamped"}`} title={isCut && !isOpen ? text : undefined} onClick={isCut && !isOpen ? () => setIsOpen(true) : undefined} data-testid="clamped-text">{text}</p>
      {(isCut || isOpen) && <button type="button" className="clamped-text-toggle" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>{tr(isOpen ? "missionBrowser.showLess" : "missionBrowser.showMore")}</button>}
    </div>
  );
}
