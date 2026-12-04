// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";

const STEP = 1.5;
const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

// Zoom resizes the image (not a CSS transform) so the scroll area reaches every edge; pinch and double tap on touch screens.
export function ZoomableImage({ src, alt, hidden, onLoad, onError }) {
  const scroller = useRef(null);
  const [natural, setNatural] = useState(null);
  const [box, setBox] = useState(null);
  const [scale, setScale] = useState(1);
  const anchor = useRef(null);
  const pinch = useRef(null);
  const lastTap = useRef(0);
  const touchToggle = useRef(0);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return undefined;
    const measure = () => setBox({ w: node.clientWidth, h: node.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const pad = 32;
  const fit = natural && box ? Math.min(1, Math.max(0.01, (box.w - pad) / natural.w), Math.max(0.01, (box.h - pad) / natural.h)) : 1;
  // Up to twice the real pixels, whatever the screen.
  const maxScale = Math.max(4, 2 / fit);
  const clamp = (value) => Math.min(maxScale, Math.max(1, value));

  const zoomTo = (next, point) => {
    const node = scroller.current;
    const target = clamp(next);
    if (!node || target === scale) return;
    const px = point ? point.x : node.clientWidth / 2;
    const py = point ? point.y : node.clientHeight / 2;
    anchor.current = { x: node.scrollLeft + px, y: node.scrollTop + py, px, py, ratio: target / scale };
    setScale(target);
  };

  // Keeps the point under the fingers (or the centre) in place while the size changes.
  useLayoutEffect(() => {
    const node = scroller.current;
    const a = anchor.current;
    if (!node || !a) return;
    anchor.current = null;
    node.scrollLeft = a.x * a.ratio - a.px;
    node.scrollTop = a.y * a.ratio - a.py;
  }, [scale]);

  // Trackpad pinch and Ctrl + wheel on desktop; React wheel listeners are passive and cannot stop the page zoom.
  useEffect(() => {
    const node = scroller.current;
    if (!node) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      zoomTo(scale * Math.exp(-event.deltaY / 200), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  });

  const local = (x, y) => {
    const rect = scroller.current.getBoundingClientRect();
    return { x: x - rect.left, y: y - rect.top };
  };
  const onTouchStart = (event) => {
    if (event.touches.length === 2) {
      const [a, b] = event.touches;
      pinch.current = { dist: distance(a, b), scale };
    }
  };
  const onTouchMove = (event) => {
    if (event.touches.length !== 2 || !pinch.current) return;
    const [a, b] = event.touches;
    zoomTo(pinch.current.scale * (distance(a, b) / pinch.current.dist), local((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
  };
  const onTouchEnd = (event) => {
    if (pinch.current) { if (event.touches.length < 2) pinch.current = null; lastTap.current = 0; return; }
    if (event.changedTouches.length !== 1 || event.touches.length) return;
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      touchToggle.current = now;
      const touch = event.changedTouches[0];
      zoomTo(scale > 1 ? 1 : Math.min(maxScale, Math.max(2.5, 1 / fit)), local(touch.clientX, touch.clientY));
    } else lastTap.current = now;
  };

  const size = natural ? { width: Math.round(natural.w * fit * scale), height: Math.round(natural.h * fit * scale) } : undefined;
  const percent = Math.round(fit * scale * 100);
  return (
    <div className={`zoomable-image${hidden ? " is-hidden" : ""}`}>
      <div
        ref={scroller}
        className="zoomable-image-scroll"
        data-zoomed={scale > 1 ? "" : undefined}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => { pinch.current = null; }}
        onDoubleClick={(event) => Date.now() - touchToggle.current > 600 && zoomTo(scale > 1 ? 1 : Math.max(2.5, 1 / fit), local(event.clientX, event.clientY))}
      >
        <img
          src={src}
          alt={alt}
          className="project-file-preview-image"
          draggable={false}
          style={size}
          onLoad={(event) => { setNatural({ w: event.target.naturalWidth, h: event.target.naturalHeight }); onLoad?.(event); }}
          onError={onError}
        />
      </div>
      <div className="project-file-preview-image-toolbar">
        <button type="button" onClick={() => zoomTo(scale / STEP)} disabled={scale <= 1} title={tr("common.zoomOut")} aria-label={tr("common.zoomOut")}>－</button>
        <span aria-live="polite">{percent}%</span>
        <button type="button" onClick={() => zoomTo(scale * STEP)} disabled={scale >= maxScale} title={tr("common.zoom2")} aria-label={tr("common.zoom2")}>＋</button>
        <button type="button" onClick={() => zoomTo(1)} disabled={scale === 1} title={tr("common.fitScreen")}>{tr("zoomable.fit")}</button>
      </div>
    </div>
  );
}
