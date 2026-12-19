// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { todoDropChange } from "../../../../../packages/shared/todo-drop.js";
import { api } from "../../app/api.js";
import { ROOT_FOLDER, isTodoDone } from "./todo-helpers.js";

const DRAG_HYSTERESIS_PX = 18;

// Pointer drag-and-drop to reorder the list. The board has its own: use-board-drag.js.
export function useTodosDrag({ todos, update, run }) {
  const [dragging, setDragging] = useState("");
  const dragRef = useRef(null);
  const rowRefs = useRef(new Map());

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

  return { dragging, rowRefs, startDrag, dragOver, endDrag };
}
