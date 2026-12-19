// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { MOVE_DURATION_MS, MOVE_EASING, prefersReducedMotion } from "./use-table-motion.js";

const LIFT_DISTANCE_PX = 4;
const GHOST_OFFSET_PX = 12;
const TARGETS = "[data-drop-status], [data-drop-folder]";
const placeAt = (x, y, scale = 1) => `translate3d(${x}px, ${y}px, 0) scale(${scale})`;

const targetOf = (node) => ({ status: node.dataset.dropStatus, folderId: node.dataset.dropFolder });
// A subfolder tab ends with its count: "Design (3)".
const labelOf = (node) => node.dataset.dropLabel || node.textContent.trim().replace(/\s*\(\d+\)$/, "");
const dropTargets = () => [...document.querySelectorAll(TARGETS)].filter((node) => node.offsetWidth > 0);

// Carries rows from their grip onto a status tab or a subfolder tab.
// Pointer: drag the grip. Keyboard: Space lifts, arrows choose the tab, Space drops, Escape cancels.
export function useTableDrag({ rowsFor, onDrop, announce }) {
  // carry: { todos, via: "pointer" | "keyboard" }
  const [carry, setCarry] = useState(null);
  const ghostRef = useRef(null);
  const press = useRef(null);
  const over = useRef(null);

  function markOver(node) {
    if (over.current === node) return;
    over.current?.removeAttribute("data-drop-over");
    node?.setAttribute("data-drop-over", "");
    over.current = node;
  }

  function finish() {
    markOver(null);
    press.current = null;
    setCarry(null);
  }

  // The ghost lands in the tab, or goes back to its row when dropped anywhere else.
  function settle(node, then) {
    const ghost = ghostRef.current;
    const state = press.current;
    if (!ghost || !state || prefersReducedMotion()) { then(); return; }
    const box = node?.getBoundingClientRect();
    const end = box ? placeAt(box.left + box.width / 2 - ghost.offsetWidth / 4, box.top, 0.5) : placeAt(state.startX + GHOST_OFFSET_PX, state.startY);
    const motion = ghost.animate([{ transform: placeAt(state.x, state.y) }, { transform: end, opacity: node ? 0 : 1 }], { duration: MOVE_DURATION_MS, easing: MOVE_EASING, fill: "forwards" });
    motion.onfinish = then;
    motion.oncancel = then;
  }

  function drop() {
    const node = over.current;
    const todos = press.current?.todos || carry?.todos || [];
    if (press.current) press.current.isSettling = true;
    settle(node, () => {
      finish();
      if (node) onDrop(todos, targetOf(node), labelOf(node));
    });
  }

  function cancel() {
    markOver(null);
    drop();
    announce("");
  }

  function handlePointerDown(event, todo) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (press.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { pointerId: event.pointerId, todos: rowsFor(todo), startX: event.clientX, startY: event.clientY, x: 0, y: 0, isLifted: false };
  }

  function handlePointerMove(event) {
    const state = press.current;
    if (!state || state.pointerId !== event.pointerId || state.isSettling) return;
    if (!state.isLifted) {
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < LIFT_DISTANCE_PX) return;
      state.isLifted = true;
      setCarry({ todos: state.todos, via: "pointer" });
    }
    state.x = event.clientX + GHOST_OFFSET_PX;
    state.y = event.clientY + GHOST_OFFSET_PX;
    if (ghostRef.current) ghostRef.current.style.transform = placeAt(state.x, state.y);
    markOver(document.elementFromPoint(event.clientX, event.clientY)?.closest(TARGETS) || null);
  }

  function handlePointerEnd(event) {
    const state = press.current;
    if (!state || state.pointerId !== event.pointerId || state.isSettling) return;
    if (!state.isLifted) { press.current = null; return; }
    if (event.type === "pointercancel") cancel();
    else drop();
  }

  function handleKeyDown(event, todo) {
    const isLift = event.key === " " || event.key === "Enter";
    if (!carry) {
      if (!isLift) return;
      event.preventDefault();
      const todos = rowsFor(todo);
      setCarry({ todos, via: "keyboard" });
      announce("lifted", todos.length);
      return;
    }
    if (carry.via !== "keyboard") return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const targets = dropTargets();
      if (!targets.length) return;
      const index = targets.indexOf(over.current);
      const next = targets[index < 0 ? (step > 0 ? 0 : targets.length - 1) : (index + step + targets.length) % targets.length];
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
      markOver(next);
      announce("over", labelOf(next));
    } else if (isLift) {
      event.preventDefault();
      drop();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  }

  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  const isPointerCarry = carry?.via === "pointer";
  // The first frame of the ghost is placed here: the move that lifted it ran before it existed.
  useEffect(() => {
    if (!isPointerCarry) return undefined;
    if (ghostRef.current && press.current) ghostRef.current.style.transform = placeAt(press.current.x, press.current.y);
    const onKey = (event) => { if (event.key === "Escape" && !press.current?.isSettling) cancelRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isPointerCarry]);
  useEffect(() => () => over.current?.removeAttribute("data-drop-over"), []);

  return {
    carry,
    ghostRef,
    gripProps: (todo) => ({
      onPointerDown: (event) => handlePointerDown(event, todo),
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerEnd,
      onPointerCancel: handlePointerEnd,
      onKeyDown: (event) => handleKeyDown(event, todo),
      onBlur: () => { if (carry?.via === "keyboard") cancel(); },
    }),
  };
}
