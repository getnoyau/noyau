// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef } from "react";
import "./resize-handle.css";

// Vertical drag handle shared by the side panels (left navigation, conversation workbench).
// grow: the direction (left or right) in which dragging the handle widens the panel.
export function ResizeHandle({ width, min, max, onResize, onReset, onCollapse, collapseBelow, grow = "left", label, className = "" }) {
  const drag = useRef(null);
  const sign = grow === "right" ? 1 : -1;
  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, width };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => {
    if (!drag.current) return;
    const next = drag.current.width + (event.clientX - drag.current.x) * sign;
    if (onCollapse && collapseBelow && next < collapseBelow) {
      // Folded away: it comes back at the width it had before this drag.
      const start = drag.current.width;
      drag.current = null;
      onResize(start);
      onCollapse();
      return;
    }
    onResize(next);
  };
  const onPointerUp = () => { drag.current = null; };
  const onKeyDown = (event) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      onResize(width + (event.key === "ArrowRight" ? step : -step) * sign);
    }
    if (event.key === "Home") { event.preventDefault(); onResize(min); }
    if (event.key === "End") { event.preventDefault(); onResize(max); }
    if (event.key === "Enter" && onReset) { event.preventDefault(); onReset(); }
  };
  return <div className={`ny-resize-handle grow-${grow}${className ? ` ${className}` : ""}`} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKeyDown} onDoubleClick={onReset} />;
}
