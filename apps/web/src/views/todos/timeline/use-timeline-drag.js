// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { shiftSpan } from "./timeline-dates.js";

const MOUSE_THRESHOLD_PX = 4;
const TOUCH_TOLERANCE_PX = 8;
const LONG_PRESS_MS = 350;
const MOUSE_EDGE_PX = 8;
const TOUCH_EDGE_PX = 18;
// Below this width a bar only moves: its ends would cover it.
const MIN_RESIZABLE_PX = 24;
const MIN_RESIZABLE_TOUCH_PX = 64;
const AUTOSCROLL_ZONE_PX = 48;
const AUTOSCROLL_MAX_PX = 14;

function edgeAt(clientX, fill, isTouch) {
  const { left, right, width } = fill.getBoundingClientRect();
  const zone = isTouch ? TOUCH_EDGE_PX : MOUSE_EDGE_PX;
  if (width < (isTouch ? MIN_RESIZABLE_TOUCH_PX : MIN_RESIZABLE_PX) || clientX > right) return "move";
  if (clientX - left <= zone) return "start";
  return right - clientX <= zone ? "end" : "move";
}

function autoscrollSpeed(x, width) {
  if (x < AUTOSCROLL_ZONE_PX) return -Math.min(1, (AUTOSCROLL_ZONE_PX - x) / AUTOSCROLL_ZONE_PX) * AUTOSCROLL_MAX_PX;
  if (x > width - AUTOSCROLL_ZONE_PX) return Math.min(1, (x - width + AUTOSCROLL_ZONE_PX) / AUTOSCROLL_ZONE_PX) * AUTOSCROLL_MAX_PX;
  return 0;
}

// Pointer drag of a bar: mouse after 4 px, finger after a long press. The bar follows the pointer through two CSS variables
// on its row (one read then one write per frame); React only hears about whole days (onPreview) and the drop (onCommit).
export function useTimelineDrag({ scrollerRef, dayWidth, range, onPreview, onCommit, onCancel }) {
  const latest = useRef(null);
  latest.current = { dayWidth, range, onPreview, onCommit, onCancel };
  const session = useRef(null);
  const suppressClick = useRef(false);
  const [draggingId, setDraggingId] = useState(null);

  const stop = useCallback((isCommit) => {
    const drag = session.current;
    if (!drag) return;
    session.current = null;
    clearTimeout(drag.timer);
    cancelAnimationFrame(drag.frame);
    drag.listeners.abort();
    if (!drag.isLifted) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    delete drag.row.dataset.dragging;
    const span = isCommit ? drag.snapped : drag.span;
    drag.row.style.setProperty("--nytl-s", span.start);
    drag.row.style.setProperty("--nytl-e", span.end + 1);
    setDraggingId(null);
    const isChanged = span.start !== drag.span.start || span.end !== drag.span.end;
    if (isCommit && isChanged) latest.current.onCommit(drag.todo, span);
    else latest.current.onCancel();
  }, []);

  useEffect(() => () => stop(false), [stop]);

  const tick = useCallback(() => {
    const drag = session.current;
    if (!drag?.isLifted) return;
    const scroller = scrollerRef.current;
    const speed = autoscrollSpeed(drag.x - drag.viewLeft, drag.viewWidth);
    const scrollLeft = Math.max(0, Math.min(drag.maxScroll, scroller.scrollLeft + speed));
    const days = (drag.x - drag.originX + scrollLeft - drag.originScroll) / latest.current.dayWidth;
    const free = shiftSpan(drag.span, drag.edge, days, latest.current.range);
    if (speed) scroller.scrollLeft = scrollLeft;
    drag.row.style.setProperty("--nytl-s", free.start);
    drag.row.style.setProperty("--nytl-e", free.end + 1);
    const snapped = shiftSpan(drag.span, drag.edge, Math.round(days), latest.current.range);
    const pointerDay = latest.current.range.from + (drag.x - drag.viewLeft + scrollLeft) / latest.current.dayWidth;
    const isNewDay = !drag.snapped || snapped.start !== drag.snapped.start || snapped.end !== drag.snapped.end;
    drag.snapped = snapped;
    latest.current.onPreview(drag.todo, snapped, pointerDay, isNewDay);
    drag.frame = requestAnimationFrame(tick);
  }, [scrollerRef]);

  const start = useCallback((event, todo, span) => {
    if (event.button !== 0 || session.current) return;
    const isTouch = event.pointerType !== "mouse";
    const row = event.currentTarget.closest("[data-timeline-row]");
    const scroller = scrollerRef.current;
    const view = scroller.getBoundingClientRect();
    const listeners = new AbortController();
    const drag = {
      todo, span, row, listeners, snapped: null, isLifted: false, frame: 0, timer: 0,
      edge: edgeAt(event.clientX, event.currentTarget.querySelector("[data-timeline-fill]"), isTouch),
      x: event.clientX, originX: event.clientX, originY: event.clientY, originScroll: scroller.scrollLeft,
      viewLeft: view.left, viewWidth: view.width, maxScroll: scroller.scrollWidth - scroller.clientWidth,
    };
    session.current = drag;
    const lift = () => {
      drag.isLifted = true;
      row.dataset.dragging = drag.edge;
      setDraggingId(todo.id);
      if (isTouch) navigator.vibrate?.(8);
      drag.frame = requestAnimationFrame(tick);
    };
    if (isTouch) drag.timer = setTimeout(lift, LONG_PRESS_MS);
    const on = (type, handler, options = {}) => window.addEventListener(type, handler, { ...options, signal: listeners.signal });
    on("pointermove", (move) => {
      if (move.pointerId !== event.pointerId) return;
      drag.x = move.clientX;
      if (drag.isLifted) return;
      const distance = Math.hypot(move.clientX - drag.originX, move.clientY - drag.originY);
      if (isTouch) { if (distance > TOUCH_TOLERANCE_PX) stop(false); } else if (distance > MOUSE_THRESHOLD_PX) lift();
    });
    on("pointerup", (up) => { if (up.pointerId === event.pointerId) stop(true); });
    on("pointercancel", (cancel) => { if (cancel.pointerId === event.pointerId) stop(false); });
    on("keydown", (key) => { if (key.key === "Escape" && drag.isLifted) { key.preventDefault(); key.stopPropagation(); stop(false); } }, { capture: true });
    // Once lifted, the finger moves the bar and no longer scrolls; the long press opens no system menu either.
    on("touchmove", (touch) => { if (drag.isLifted && touch.cancelable) touch.preventDefault(); }, { passive: false });
    on("contextmenu", (menu) => { if (isTouch) menu.preventDefault(); });
  }, [scrollerRef, stop, tick]);

  // The click that ends a drag must not open the details.
  const isDragClick = useCallback(() => suppressClick.current, []);
  return { start, draggingId, isDragClick };
}
