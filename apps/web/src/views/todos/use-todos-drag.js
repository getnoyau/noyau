// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { todoDropChange } from "../../../../../packages/shared/todo-drop.js";
import { hapticTick } from "../../mobile/haptics.js";
import { api } from "../../app/api.js";
import { ROOT_FOLDER, isTodoDone, statusOf } from "./todo-helpers.js";

const DRAG_HYSTERESIS_PX = 18;
const LONG_PRESS_DELAY_MS = 450;
const LONG_PRESS_MOVE_PX = 8;

// Pointer drag-and-drop for list reordering, desktop board drops, touch handles and mobile long-press pickup.
export function useTodosDrag({ todos, update, run }) {
  const [dragging, setDragging] = useState("");
  const dragRef = useRef(null);
  const rowRefs = useRef(new Map());
  const longPressRef = useRef(null);

  // Local reorder with hysteresis to avoid jitter; persisted on release.
  function startDrag(event, todo, items) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startIndex = items.findIndex((item) => item.id === todo.id);
    dragRef.current = {
      pointerId: event.pointerId,
      id: todo.id,
      folderId: todo.folderId || ROOT_FOLDER,
      items,
      startIndex,
      targetIndex: startIndex,
      startY: event.clientY,
      lastHysteresisY: event.clientY,
    };
    setDragging(todo.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag) return;
    if (Math.abs(event.clientY - drag.lastHysteresisY) < DRAG_HYSTERESIS_PX) return;
    let nextIndex = drag.targetIndex;
    for (let index = 0; index < drag.items.length; index += 1) {
      const node = rowRefs.current.get(drag.items[index].id);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
        nextIndex = index;
        break;
      }
    }
    if (nextIndex !== drag.targetIndex) {
      drag.targetIndex = nextIndex;
      drag.lastHysteresisY = event.clientY;
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging("");
    event.currentTarget.releasePointerCapture?.(drag.pointerId);
    if (event.type === "pointercancel") return;
    const dropTarget = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const sourceTodo = todos.find((item) => item.id === drag.id);
    if (sourceTodo && dropTarget) {
      const changes = todoDropChange(sourceTodo, { folderId: dropTarget.dataset.dropFolder, status: dropTarget.dataset.dropStatus });
      if (changes) update(sourceTodo, changes);
      return;
    }
    if (drag.targetIndex === drag.startIndex) return;

    const source = drag.items[drag.startIndex];
    const isDone = isTodoDone(source);
    const target = drag.items[drag.targetIndex];
    let beforeId = drag.targetIndex > drag.startIndex ? drag.items[drag.targetIndex + 1]?.id || null : target?.id || null;

    if (!beforeId && !isDone) {
      const activeDone = todos.filter((todo) => (todo.folderId || ROOT_FOLDER) === (drag.folderId || ROOT_FOLDER) && isTodoDone(todo));
      if (activeDone.length > 0) beforeId = activeDone[0].id;
    }

    await run(drag.id, () => api(`/api/todos/${encodeURIComponent(drag.id)}/move`, { method: "POST", body: JSON.stringify({ beforeId }) }));
  }

  function handleBoardDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function handleBoardDrop(event, targetStatus) {
    event.preventDefault();
    const todoId = event.dataTransfer.getData("text/plain");
    if (!todoId) return;
    const targetTodo = todos.find((todo) => todo.id === todoId);
    if (!targetTodo) return;
    if (statusOf(targetTodo) !== targetStatus) update(targetTodo, { status: targetStatus });
  }

  function handleFolderDrop(event, folderId) {
    event.preventDefault();
    event.stopPropagation();
    const todo = todos.find((item) => item.id === event.dataTransfer.getData("text/plain"));
    const changes = todoDropChange(todo, { folderId });
    if (changes) update(todo, changes);
  }

  function boardTouchStart(event, todo) {
    if (event.pointerType === "mouse") return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true };
    setDragging(todo.id);
  }

  function boardTouchEnd(event) {
    const drag = dragRef.current;
    if (!drag?.board) return;
    dragRef.current = null;
    setDragging("");
    try { event.currentTarget.releasePointerCapture?.(drag.pointerId); } catch { /* pointer already gone */ }
    if (event.type === "pointercancel") return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const todo = todos.find((item) => item.id === drag.id);
    if (!todo || !target) return;
    const changes = todoDropChange(todo, { folderId: target.dataset.dropFolder, status: target.dataset.dropStatus });
    if (changes) update(todo, changes);
  }

  // Phone cards have no visible handle: holding a card still for a moment picks it up, then it drops on a zone or subfolder.
  function cancelLongPress() {
    const press = longPressRef.current;
    if (!press) return;
    clearTimeout(press.timer);
    press.card.closest(".ny-swipe")?.removeAttribute("data-holding");
    document.removeEventListener("touchmove", press.block, { capture: true });
    document.removeEventListener("touchend", press.block, { capture: true });
    longPressRef.current = null;
  }

  function boardLongPressStart(event, todo) {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button, select, a, input, summary, .todo-text-input:focus")) return;
    cancelLongPress();
    const card = event.currentTarget;
    const press = { x: event.clientX, y: event.clientY, card, held: false, block: (touch) => { if (touch.cancelable) touch.preventDefault(); } };
    press.timer = setTimeout(() => {
      press.held = true;
      card.closest(".ny-swipe")?.setAttribute("data-holding", "");
      // Non-passive listeners keep the page from scrolling and the title from taking focus while a card is carried.
      document.addEventListener("touchmove", press.block, { capture: true, passive: false });
      document.addEventListener("touchend", press.block, { capture: true, passive: false });
      try { card.setPointerCapture(event.pointerId); } catch { /* finger already lifted */ }
      dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true };
      setDragging(todo.id);
      hapticTick(true);
    }, LONG_PRESS_DELAY_MS);
    longPressRef.current = press;
  }

  function boardLongPressMove(event) {
    const press = longPressRef.current;
    if (press && !press.held && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_MOVE_PX) {
      cancelLongPress();
    }
  }

  function boardLongPressEnd(event) {
    const held = longPressRef.current?.held;
    cancelLongPress();
    if (held) boardTouchEnd(event);
  }

  useEffect(() => cancelLongPress, []);

  return {
    dragging,
    rowRefs,
    longPressRef,
    startDrag,
    dragOver,
    endDrag,
    handleBoardDragOver,
    handleBoardDrop,
    handleFolderDrop,
    boardTouchStart,
    boardTouchEnd,
    boardLongPressStart,
    boardLongPressMove,
    boardLongPressEnd,
  };
}
