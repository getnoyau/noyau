// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { snapMinutes, toTime } from "./calendar-time.js";

const DRAG_THRESHOLD_PX = 4;
const HOLD_MS = 320;
const HOLD_SLOP_PX = 8;
const SCROLL_EDGE_PX = 40;
const SCROLL_STEP_PX = 9;
const vibrate = () => { try { navigator.vibrate?.(12); } catch { /* not supported */ } };

// Drag of a task over the week: at once with a mouse, after a press by finger. The ghost moves by transform only;
// React renders again only when the target slot changes.
export function useCalendarDrag({ scrollerRef, gridRef, allDayRef, days, hourHeight, onDrop }) {
  const [drag, setDrag] = useState(null);
  const ghostRef = useRef(null);
  const session = useRef(null);
  const suppressClick = useRef(false);
  const latest = useRef({});
  latest.current = { days, hourHeight, onDrop };

  const slotAt = ({ x, y, grabY }) => {
    const grid = gridRef.current.getBoundingClientRect();
    const { days: shown, hourHeight: height } = latest.current;
    const index = Math.max(0, Math.min(shown.length - 1, Math.floor(((x - grid.left) / grid.width) * shown.length)));
    const isAllDay = y < allDayRef.current.getBoundingClientRect().bottom;
    return { dueDate: shown[index], dueTime: isAllDay ? null : toTime(snapMinutes(((y - grabY - grid.top) / height) * 60)) };
  };

  const frame = () => {
    const current = session.current;
    if (!current?.isLifted || !gridRef.current) return;
    const scroller = scrollerRef.current;
    const box = scroller.getBoundingClientRect();
    const gridTop = allDayRef.current.getBoundingClientRect().bottom;
    // A task coming down from the all-day row crosses the top edge: it scrolls only once it has been past it.
    if (current.y >= gridTop + SCROLL_EDGE_PX) current.isPastTopEdge = true;
    if (current.isPastTopEdge && current.y > gridTop && current.y < gridTop + SCROLL_EDGE_PX) scroller.scrollTop -= SCROLL_STEP_PX;
    else if (current.y > box.bottom - SCROLL_EDGE_PX) scroller.scrollTop += SCROLL_STEP_PX;
    const slot = slotAt(current);
    if (ghostRef.current) ghostRef.current.style.transform = `translate3d(${current.x - current.grabX}px, ${current.y - current.grabY}px, 0)`;
    if (slot.dueDate !== current.slot.dueDate || slot.dueTime !== current.slot.dueTime) {
      current.slot = slot;
      setDrag((state) => state && { ...state, slot });
    }
    current.frameId = requestAnimationFrame(frame);
  };

  const finish = useCallback((isDropped) => {
    const current = session.current;
    if (!current) return;
    session.current = null;
    clearTimeout(current.holdTimer);
    cancelAnimationFrame(current.frameId);
    current.stopListening();
    if (!current.isLifted) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const from = ghostRef.current?.getBoundingClientRect() || null;
    setDrag(null);
    latest.current.onDrop(current.todo, isDropped ? current.slot : null, from);
  }, []);

  // Once lifted, the finger moves the task, not the page. Listening from the start: iOS ignores a listener added mid-touch.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const handleTouchMove = (event) => { if (session.current?.isLifted && event.cancelable) event.preventDefault(); };
    scroller.addEventListener("touchmove", handleTouchMove, { passive: false });
    return () => scroller.removeEventListener("touchmove", handleTouchMove);
  }, [scrollerRef]);

  useEffect(() => () => {
    const current = session.current;
    if (!current) return;
    session.current = null;
    clearTimeout(current.holdTimer);
    cancelAnimationFrame(current.frameId);
    current.stopListening();
  }, []);

  const lift = () => {
    const current = session.current;
    if (!current || current.isLifted) return;
    current.isLifted = true;
    const { todo, box } = current;
    current.slot = { dueDate: todo.dueDate, dueTime: todo.dueTime || null };
    setDrag({ todo, slot: current.slot, width: box.width, height: box.height, left: current.x - current.grabX, top: current.y - current.grabY });
    if (current.isTouch) vibrate();
    current.frameId = requestAnimationFrame(frame);
  };

  const startDrag = (event, todo) => {
    if (event.button !== 0 || session.current) return;
    const isTouch = event.pointerType !== "mouse";
    const box = event.currentTarget.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const { pointerId } = event;

    const handleMove = (move) => {
      const current = session.current;
      if (!current || move.pointerId !== pointerId) return;
      const distance = Math.hypot(move.clientX - start.x, move.clientY - start.y);
      current.x = move.clientX;
      current.y = move.clientY;
      if (current.isLifted) return;
      // A finger that moves before the hold is scrolling.
      if (isTouch) { if (distance > HOLD_SLOP_PX) finish(false); }
      else if (distance > DRAG_THRESHOLD_PX) lift();
    };
    const handleUp = (up) => { if (up.pointerId === pointerId) finish(true); };
    const handleCancel = (cancelled) => { if (cancelled.pointerId === pointerId) finish(false); };
    const handleKey = (key) => {
      if (key.key !== "Escape" || !session.current?.isLifted) return;
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    };
    // The long press opens no browser menu.
    const handleMenu = (menu) => { if (isTouch) menu.preventDefault(); };
    const listeners = [["pointermove", handleMove], ["pointerup", handleUp], ["pointercancel", handleCancel], ["keydown", handleKey, true], ["contextmenu", handleMenu]];
    for (const [type, handler, options] of listeners) window.addEventListener(type, handler, options);

    session.current = {
      todo, box, isTouch, isLifted: false, ...start,
      grabX: start.x - box.left,
      grabY: start.y - box.top,
      holdTimer: isTouch ? setTimeout(lift, HOLD_MS) : 0,
      stopListening: () => { for (const [type, handler, options] of listeners) window.removeEventListener(type, handler, options); },
    };
  };

  return { drag, ghostRef, startDrag, wasDragged: () => suppressClick.current };
}
