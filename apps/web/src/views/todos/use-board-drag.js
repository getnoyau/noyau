// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { todoDropChange } from "../../../../../packages/shared/todo-drop.js";
import { tr } from "../../i18n.js";
import { hapticTick } from "../../mobile/haptics.js";
import { prefersReducedMotion } from "./board-flip.jsx";
import { createGhost, dropTargetAt, landGhost, placeGhost, scrollNearEdges, verticalScroller } from "./board-ghost.js";
import { landingPosition } from "./board-preview.js";

const MOUSE_SLOP_PX = 5;
const LONG_PRESS_DELAY_MS = 450;
const LONG_PRESS_SLOP_PX = 8;
const FOLLOW_FOCUS_DELAY_MS = 210;
// Controls keep their own gesture; a title only while it is being edited.
const NO_DRAG = "button, a, input, select, summary, .todo-text-input:focus, [data-no-drag]";

const cardOf = (board, id) => board?.querySelector(`.todo-board-card[data-todo-id="${CSS.escape(id)}"]`);
const blockTouch = (event) => { if (event.cancelable) event.preventDefault(); };

// Moves board cards between columns and subfolders: mouse drag, long press on touch, Space and arrows on the keyboard.
export function useBoardDrag({ items, columns, inColumn, onMove }) {
  const [drag, setDragState] = useState(null);
  const [landing, setLanding] = useState("");
  const [message, setMessage] = useState("");
  const [returned, setReturned] = useState(null);
  const dragRef = useRef(null);
  const pressRef = useRef(null);
  const latest = useRef(null);
  latest.current = { items, columns, inColumn, onMove };

  const setDrag = (next) => { dragRef.current = next; setDragState(next); };
  const place = (current, status) => {
    const { position, total } = landingPosition({ items: latest.current.items, inColumn: latest.current.inColumn, drag: current, status });
    return tr("common.position", tr(latest.current.columns.find((column) => column.id === status)?.name || ""), position, total);
  };
  const textOf = (id) => latest.current.items.find((todo) => todo.id === id)?.text || "";
  const commit = (current, target) => {
    const todo = latest.current.items.find((item) => item.id === current.id);
    const changes = target.status === current.from ? null : todoDropChange(todo, target);
    setMessage(!changes ? tr("common.moveCancelled", textOf(current.id)) : tr("common.dropped", todo.text, target.status ? place(current, target.status) : ""));
    if (changes) undoIfRefused(current, latest.current.onMove(todo, changes));
    return Boolean(changes);
  };

  // A refused save puts the card back: say so, and give a keyboard user their card again.
  async function undoIfRefused(current, saving) {
    if (await saving !== false) return;
    setMessage(tr("common.moveCancelled", textOf(current.id)));
    if (current.mode === "keyboard") setReturned({ id: current.id });
  }

  // Pointer -------------------------------------------------------------

  function retarget(press) {
    const node = dropTargetAt(press.x, press.y, press.board);
    if (node === press.target) return;
    press.target?.removeAttribute("data-drop-over");
    press.target = node;
    node?.setAttribute("data-drop-over", "");
    const over = node?.dataset.dropStatus || null;
    if (over !== dragRef.current.over) { setDrag({ ...dragRef.current, over }); hapticTick(); }
  }

  function followPointer() {
    const press = pressRef.current;
    if (!press?.ghost) return;
    if (!press.card.isConnected) { release(false); return; }
    // A pill or a subfolder under the pointer must not slide away.
    const canScroll = !press.target || press.board.contains(press.target);
    const hasScrolled = canScroll && scrollNearEdges(press);
    if (press.hasMoved || hasScrolled) { press.hasMoved = false; placeGhost(press); retarget(press); }
    press.frame = requestAnimationFrame(followPointer);
  }

  function lift(press) {
    const rect = press.card.getBoundingClientRect();
    press.ghost = createGhost(press.card);
    press.offsetX = press.startX - rect.left;
    press.offsetY = press.startY - rect.top;
    press.board = press.card.closest(".todo-board");
    press.scroller = verticalScroller(press.board);
    press.hasMoved = true;
    placeGhost(press);
    getSelection()?.removeAllRanges();
    setDrag({ id: press.todo.id, from: press.status, over: press.status, at: new Date().toISOString(), mode: "pointer", height: rect.height });
    press.frame = requestAnimationFrame(followPointer);
  }

  function release(isDrop) {
    const press = pressRef.current;
    if (!press) return;
    pressRef.current = null;
    clearTimeout(press.timer);
    cancelAnimationFrame(press.frame);
    press.stop();
    press.card.closest(".ny-swipe")?.removeAttribute("data-holding");
    if (!press.ghost) return;
    if (isDrop) retarget(press);
    press.target?.removeAttribute("data-drop-over");
    const { dropFolder, dropStatus } = press.target?.dataset || {};
    const current = dragRef.current;
    let hasMoved = false;
    flushSync(() => {
      setDrag(null);
      if (!prefersReducedMotion()) setLanding(current.id);
      if (isDrop && press.target) hasMoved = commit(current, { folderId: dropFolder, status: dropStatus });
      else setMessage(tr("common.moveCancelled", textOf(current.id)));
    });
    landGhost(press.ghost, dropFolder && hasMoved ? null : cardOf(press.board, current.id), press.target).then(() => setLanding((id) => (id === current.id ? "" : id)));
  }

  function listen(press) {
    const onMove = (event) => {
      if (event.pointerId !== press.pointerId) return;
      if (press.isMouse && !event.buttons) { release(false); return; }
      press.x = event.clientX;
      press.y = event.clientY;
      press.hasMoved = true;
      if (press.ghost) return;
      const distance = Math.hypot(press.x - press.startX, press.y - press.startY);
      if (press.isMouse ? distance > MOUSE_SLOP_PX : distance > LONG_PRESS_SLOP_PX) { if (press.isMouse) lift(press); else release(false); }
    };
    const onUp = (event) => {
      if (event.pointerId !== press.pointerId) return;
      press.x = event.clientX;
      press.y = event.clientY;
      if (press.ghost) swallowClick();
      release(true);
    };
    const onCancel = (event) => { if (event.pointerId === press.pointerId) release(false); };
    const onKey = (event) => { if (event.key === "Escape" && press.ghost) { event.preventDefault(); event.stopPropagation(); release(false); } };
    const onBlur = () => release(false);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    press.stop = () => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("touchmove", blockTouch, true);
      // touchend follows pointerup: let it be blocked once more.
      setTimeout(() => document.removeEventListener("touchend", blockTouch, true), 0);
    };
  }

  function onPointerDown(event, todo, status) {
    const isMouse = event.pointerType !== "touch";
    if (!event.isPrimary || (isMouse && event.button !== 0) || event.target.closest(NO_DRAG)) return;
    release(false);
    if (dragRef.current) cancelKeyboard();
    const press = { todo, status, card: event.currentTarget, pointerId: event.pointerId, isMouse, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, target: null };
    pressRef.current = press;
    listen(press);
    if (isMouse) return;
    press.timer = setTimeout(() => {
      press.card.closest(".ny-swipe")?.setAttribute("data-holding", "");
      // Non-passive listeners keep the page from scrolling and the title from taking focus while a card is carried.
      document.addEventListener("touchmove", blockTouch, { capture: true, passive: false });
      document.addEventListener("touchend", blockTouch, { capture: true, passive: false });
      try { press.card.setPointerCapture(press.pointerId); } catch { /* finger already lifted */ }
      lift(press);
      hapticTick(true);
    }, LONG_PRESS_DELAY_MS);
  }

  const onContextMenu = (event) => { if (pressRef.current && !pressRef.current.isMouse) event.preventDefault(); };

  // Keyboard ------------------------------------------------------------

  function cancelKeyboard() {
    const current = dragRef.current;
    if (current?.mode !== "keyboard") return;
    setDrag(null);
    setMessage(tr("common.moveCancelled", textOf(current.id)));
  }

  // Ending the move draws the card in its final column: focus follows it there.
  function settleKeyboard(id, finish) {
    flushSync(finish);
    cardOf(document, id)?.focus({ preventScroll: true });
  }

  function moveLifted(step) {
    const current = dragRef.current;
    const open = latest.current.columns.filter((column) => column.enabled !== false || column.id === current.from);
    const next = open[open.findIndex((column) => column.id === current.over) + step];
    if (!next) return;
    const moved = { ...current, over: next.id };
    setDrag(moved);
    setMessage(place(moved, next.id));
  }

  function onKeyDown(event, todo, status) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = dragRef.current?.mode === "keyboard" ? dragRef.current : null;
    const sideways = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const act = (action) => { event.preventDefault(); event.stopPropagation(); action?.(); };
    if (current) {
      if (sideways) act(() => moveLifted(sideways));
      else if (event.key === " " || event.key === "Enter") act(() => settleKeyboard(current.id, () => { setDrag(null); commit(current, { status: current.over }); }));
      else if (event.key === "Escape") act(() => settleKeyboard(current.id, cancelKeyboard));
      else if (event.key === "ArrowUp" || event.key === "ArrowDown") act();
      return;
    }
    if (event.key === " ") {
      act(() => {
        const next = { id: todo.id, from: status, over: status, at: new Date().toISOString(), mode: "keyboard" };
        setDrag(next);
        setMessage(tr("common.liftedArrowsMoveSpaceDrop", todo.text, place(next, status)));
      });
    } else if (sideways) act(() => focusBeside(event.currentTarget, sideways));
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") act(() => focusInColumn(event.currentTarget, event.key === "ArrowDown" ? 1 : -1));
  }

  // Focus was lost with the card drawn in the other column; leave it alone if it has moved on since.
  useLayoutEffect(() => {
    if (returned && document.activeElement === document.body) cardOf(document, returned.id)?.focus({ preventScroll: true });
  }, [returned]);

  // The card is drawn again in each column it crosses: focus goes with it.
  const keyboardId = drag?.mode === "keyboard" ? drag.id : null;
  useLayoutEffect(() => {
    if (!keyboardId) return undefined;
    const card = cardOf(document, keyboardId);
    card?.focus({ preventScroll: true });
    const timer = setTimeout(() => cardOf(document, keyboardId)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" }), FOLLOW_FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [keyboardId, drag?.over]);

  useEffect(() => {
    if (!keyboardId) return undefined;
    const onFocusIn = (event) => { if (!event.target.closest?.(`[data-todo-id="${CSS.escape(keyboardId)}"]`)) cancelKeyboard(); };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [keyboardId]);

  useEffect(() => () => {
    const press = pressRef.current;
    if (!press) return;
    pressRef.current = null;
    clearTimeout(press.timer);
    cancelAnimationFrame(press.frame);
    press.stop();
    press.ghost?.layer.remove();
  }, []);

  return { drag, landing, message, onPointerDown, onContextMenu, onKeyDown };
}

// The click that ends a drag must not open what lies under the pointer.
function swallowClick() {
  const swallow = (event) => { event.preventDefault(); event.stopPropagation(); };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

const cardsIn = (column) => [...column.querySelectorAll(".todo-board-card")];

function focusInColumn(card, step) {
  const cards = cardsIn(card.closest(".todo-board-column"));
  cards[cards.indexOf(card) + step]?.focus();
}

// Nearest card, by height, in the next column that has one.
function focusBeside(card, step) {
  const columns = [...card.closest(".todo-board").querySelectorAll(":scope > .todo-board-column")];
  const { top } = card.getBoundingClientRect();
  const distance = (node) => Math.abs(node.getBoundingClientRect().top - top);
  for (let index = columns.indexOf(card.closest(".todo-board-column")) + step; columns[index]; index += step) {
    const cards = cardsIn(columns[index]).filter((node) => node.offsetWidth);
    if (cards.length) { cards.reduce((best, node) => (distance(node) < distance(best) ? node : best)).focus(); return; }
  }
}
