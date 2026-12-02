// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";

// Drag to reorder a vertical list: pointer on desktop, press-and-hold (or the grip at once) by finger, Space/arrows by keyboard.
// Rows carry data-sort-key; a finger drag never reorders the DOM (iOS drops touches whose target moves), rows slide by transform.
const HOLD_MS = 320;
const HOLD_SLOP = 8;
const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch {} };
export const moveTo = (list, item, index) => {
  const rest = list.filter((entry) => entry !== item);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, item);
  return rest;
};
const scroller = (node) => {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el;
  }
  return document.scrollingElement;
};

export function useSortable({ order, label, onCommit, grip, actions = "button, select, input" }) {
  // drag: { key, preview, via: "pointer" | "keyboard", y, grabY, left, width, height, slots }
  const [drag, setDrag] = useState(null);
  const [announce, setAnnounce] = useState("");
  const listRef = useRef(null);
  const press = useRef(null);
  const dragRef = useRef(null);
  const fingerRef = useRef(null);
  dragRef.current = drag;
  const visible = drag?.via === "keyboard" ? drag.preview : order;
  const position = (list, key) => tr("{0} en position {1} sur {2}", label(key), list.indexOf(key) + 1, list.length);
  const commit = (preview) => { if (preview.join("|") !== order.join("|")) onCommit(preview); };
  const rows = () => [...(listRef.current?.querySelectorAll("[data-sort-key]") || [])];
  // A tap on a row's own controls (eye, remove) keeps its click; the grip itself always lifts. actions=null: the whole row lifts on hold.
  const onAction = (event) => Boolean(actions && event.target.closest?.(actions)) && !event.target.closest?.(grip);

  function lift(key, point, row) {
    const box = row.getBoundingClientRect();
    const top = listRef.current.getBoundingClientRect().top;
    const slots = rows().map((item) => item.getBoundingClientRect().top - top);
    setDrag({ key, preview: order, via: "pointer", y: point.y, grabY: point.y - box.top, left: box.left, width: box.width, height: box.height, slots });
    setAnnounce(tr("{0} soulevé. {1}", label(key), position(order, key)));
    buzz(12);
  }

  // Target slot = the slot, measured at lift, nearest to the ghost's middle.
  function track(y) {
    const current = dragRef.current;
    if (!current || current.via !== "pointer" || !listRef.current) return;
    const middle = y - current.grabY + current.height / 2 - listRef.current.getBoundingClientRect().top;
    const index = current.slots.reduce((best, top, slot) => Math.abs(top + current.height / 2 - middle) < Math.abs(current.slots[best] + current.height / 2 - middle) ? slot : best, 0);
    const preview = moveTo(current.preview, current.key, index);
    if (preview.join("|") !== current.preview.join("|")) { buzz(6); setAnnounce(position(preview, current.key)); }
    setDrag({ ...current, preview, y });
  }

  function drop(cancelled = false) {
    const current = dragRef.current;
    if (!current) return;
    setDrag(null);
    if (cancelled) { setAnnounce(tr("Déplacement de {0} annulé.", label(current.key))); return; }
    setAnnounce(tr("{0} déposé. {1}", label(current.key), position(current.preview, current.key)));
    commit(current.preview);
  }

  const live = useRef({});
  live.current = { track, drop };
  // Listeners stay put for the list's life: iOS decides at touchstart which listeners may block scrolling.
  useEffect(() => {
    const track = (y) => live.current.track(y);
    const drop = (cancelled) => live.current.drop(cancelled);
    const move = (event) => {
      const held = press.current;
      if (held && event.pointerId === held.pointerId && !dragRef.current) {
        if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > HOLD_SLOP) { clearTimeout(held.timer); press.current = null; }
        return;
      }
      if (dragRef.current?.via === "pointer") { event.preventDefault(); track(event.clientY); }
    };
    const up = (event) => {
      if (fingerRef.current) return;
      if (press.current) { clearTimeout(press.current.timer); press.current = null; }
      if (dragRef.current?.via === "pointer") drop(event.type === "pointercancel");
    };
    // Fingers use touch events: iOS sends pointercancel during a long press, which would drop the row at once.
    const finger = (event) => [...event.changedTouches].find((touch) => touch.identifier === fingerRef.current?.id);
    const touchMove = (event) => {
      const touch = finger(event);
      if (!touch) { if (dragRef.current?.via === "pointer") event.preventDefault(); return; }
      const held = press.current;
      if (held && !dragRef.current) {
        if (Math.hypot(touch.clientX - held.x, touch.clientY - held.y) > HOLD_SLOP) { clearTimeout(held.timer); held.row?.classList.remove("is-pressing"); press.current = null; fingerRef.current = null; }
        return;
      }
      if (dragRef.current?.via === "pointer") { event.preventDefault(); track(touch.clientY); }
    };
    const touchEnd = (event) => {
      if (!finger(event)) return;
      fingerRef.current = null;
      if (press.current) { clearTimeout(press.current.timer); press.current.row?.classList.remove("is-pressing"); press.current = null; }
      // iOS may cancel a long touch on its own: keep the spot reached rather than undoing the move.
      if (dragRef.current?.via === "pointer") drop(false);
    };
    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    document.addEventListener("touchmove", touchMove, { passive: false });
    document.addEventListener("touchend", touchEnd);
    document.addEventListener("touchcancel", touchEnd);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      document.removeEventListener("touchmove", touchMove);
      document.removeEventListener("touchend", touchEnd);
      document.removeEventListener("touchcancel", touchEnd);
    };
  }, []);

  // A finger on the grip never scrolls nor starts iOS's own long-press (selection, callout) that cancels the touch.
  useEffect(() => {
    const list = listRef.current;
    const hold = (event) => { if (event.target.closest?.(grip)) event.preventDefault(); };
    list?.addEventListener("touchstart", hold, { passive: false });
    return () => list?.removeEventListener("touchstart", hold);
  }, [grip]);

  // Keeps the dragged row reachable when the list is taller than its scroller.
  useEffect(() => {
    if (drag?.via !== "pointer") return undefined;
    let frame = 0;
    const step = () => {
      const current = dragRef.current;
      if (!current) return;
      const edge = 56;
      const speed = current.y < edge ? -(edge - current.y) / 4 : current.y > innerHeight - edge ? (current.y - innerHeight + edge) / 4 : 0;
      if (speed) { scroller(listRef.current)?.scrollBy(0, speed); live.current.track(current.y); }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [drag?.via, drag?.key]);

  function pointerDown(event, key) {
    if (event.button !== 0 || dragRef.current || onAction(event)) return;
    if (event.pointerType === "mouse" && !event.target.closest?.(grip)) return;
    const row = event.currentTarget;
    const point = { x: event.clientX, y: event.clientY };
    if (event.pointerType === "mouse" || event.pointerType === "pen") { event.preventDefault(); lift(key, point, row); return; }
    if (event.pointerType === "touch") return;
    press.current = { pointerId: event.pointerId, ...point, timer: setTimeout(() => { press.current = null; lift(key, point, row); }, HOLD_MS) };
  }

  function touchStart(event, key) {
    if (dragRef.current || fingerRef.current || event.touches.length > 1 || onAction(event)) return;
    const touch = event.changedTouches[0];
    const row = event.currentTarget;
    const point = { x: touch.clientX, y: touch.clientY };
    fingerRef.current = { id: touch.identifier };
    if (event.target.closest?.(grip)) { lift(key, point, row); return; }
    // The row tints during the hold so the finger knows the press is being counted.
    row.classList.add("is-pressing");
    press.current = { ...point, row, timer: setTimeout(() => { press.current = null; row.classList.remove("is-pressing"); if (fingerRef.current) lift(key, point, row); }, HOLD_MS) };
  }

  function gripKey(event, key) {
    const current = dragRef.current;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (current?.via === "keyboard") drop();
      else { setDrag({ key, preview: order, via: "keyboard" }); setAnnounce(tr("{0} soulevé. {1}. Flèches pour déplacer, Espace pour déposer, Échap pour annuler.", label(key), position(order, key))); }
      return;
    }
    if (current?.via !== "keyboard") return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); drop(true); return; }
    const delta = { ArrowUp: -1, ArrowDown: 1, Home: -Infinity, End: Infinity }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const from = current.preview.indexOf(key);
    const preview = moveTo(current.preview, key, Number.isFinite(delta) ? from + delta : delta < 0 ? 0 : current.preview.length);
    setDrag({ ...current, preview });
    setAnnounce(position(preview, key));
  }

  // The grip keeps focus while the row moves in the list (React reorders the same element).
  const keyboardKey = drag?.via === "keyboard" ? drag.key : null;
  useEffect(() => { if (keyboardKey) listRef.current?.querySelector(`[data-sort-key="${CSS.escape(keyboardKey)}"] ${grip}`)?.focus(); }, [keyboardKey, drag?.preview, grip]);

  const slide = (key) => {
    if (drag?.via !== "pointer") return undefined;
    const shift = drag.slots[drag.preview.indexOf(key)] - drag.slots[order.indexOf(key)];
    return shift ? { transform: `translateY(${shift}px)` } : undefined;
  };

  return {
    drag, dragRef, announce, listRef, visible,
    // Spread on each row (it must also carry data-sort-key).
    rowProps: (key) => ({ "data-sort-key": key, style: slide(key), onPointerDown: (event) => pointerDown(event, key), onTouchStart: (event) => touchStart(event, key) }),
    rowState: (key) => (drag?.key === key ? (drag.via === "pointer" ? " is-placeholder" : " is-lifted") : ""),
    // Spread on the grip button.
    gripProps: (key, ghost = false) => ({
      tabIndex: ghost ? -1 : 0,
      "aria-pressed": drag?.key === key && drag.via === "keyboard",
      onKeyDown: ghost ? undefined : (event) => gripKey(event, key),
      onContextMenu: (event) => event.preventDefault(),
    }),
    ghostStyle: drag?.via === "pointer" ? { top: drag.y - drag.grabY, left: drag.left, width: drag.width, height: drag.height } : null,
    drop,
  };
}
