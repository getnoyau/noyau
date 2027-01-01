// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";

const CLOSE_PX = 72;
const FLICK_PX_PER_MS = 0.5;
const START_PX = 8;

/** True when a downward pull is long or quick enough to close a bottom sheet. */
export const closesSheet = (distancePx, durationMs) => distancePx >= CLOSE_PX || (distancePx > START_PX * 2 && distancePx / Math.max(1, durationMs) >= FLICK_PX_PER_MS);

/** Pulling a phone sheet down from its top edge of scroll moves it with the finger, then closes it. */
export function useSheetSwipe(sheet, enabled, onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const node = sheet.current;
    if (!node || !enabled) return undefined;
    let start = null;
    let pulled = 0;
    const settle = () => { start = null; pulled = 0; node.style.transform = ""; };
    const down = (event) => {
      start = event.touches.length === 1 && node.scrollTop <= 0 ? { x: event.touches[0].clientX, y: event.touches[0].clientY, at: event.timeStamp } : null;
    };
    const move = (event) => {
      if (!start) return;
      if (event.touches.length !== 1) { settle(); return; }
      const dy = event.touches[0].clientY - start.y;
      if (!pulled) {
        if (dy < -START_PX || Math.abs(event.touches[0].clientX - start.x) > Math.max(START_PX, Math.abs(dy))) { start = null; return; }
        if (dy < START_PX) return;
      }
      if (event.cancelable) event.preventDefault();
      pulled = Math.max(1, dy);
      node.style.transform = `translateY(${pulled}px)`;
    };
    const up = (event) => {
      if (!start) return;
      const shouldClose = pulled > 0 && closesSheet(pulled, event.timeStamp - start.at);
      if (shouldClose) { start = null; close.current(); } else settle();
    };
    node.addEventListener("touchstart", down, { passive: true });
    node.addEventListener("touchmove", move, { passive: false });
    node.addEventListener("touchend", up);
    node.addEventListener("touchcancel", settle);
    return () => {
      node.removeEventListener("touchstart", down);
      node.removeEventListener("touchmove", move);
      node.removeEventListener("touchend", up);
      node.removeEventListener("touchcancel", settle);
    };
  }, [sheet, enabled]);
}
