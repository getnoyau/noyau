// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../../../app-icon.jsx";
import { tr } from "../../../i18n.js";
import { Button } from "../../../ui/button.jsx";
import { Field, TextInput } from "../../../ui/field.jsx";
import { IconButton } from "../../../ui/icon-button.jsx";
import { isTodoDone } from "../todo-helpers.js";
import { whenLabel } from "./calendar-time.js";

const GAP_PX = 8;
// A year being typed reads as 0002, 0020…
const MIN_DATE = "1970-01-01";
const FOCUSABLE = "button:not(:disabled), input:not(:disabled)";

// Beside the task when there is room, else under or above it, always inside the window.
function place(panel, anchor) {
  const { offsetWidth: width, offsetHeight: height } = panel;
  const maxLeft = window.innerWidth - width - GAP_PX;
  const maxTop = window.innerHeight - height - GAP_PX;
  let left = anchor.right + GAP_PX;
  let top = anchor.top;
  if (left > maxLeft) left = anchor.left - width - GAP_PX;
  if (left < GAP_PX) {
    left = anchor.left;
    top = anchor.bottom + GAP_PX > maxTop ? anchor.top - height - GAP_PX : anchor.bottom + GAP_PX;
  }
  panel.style.left = `${Math.max(GAP_PX, Math.min(left, maxLeft))}px`;
  panel.style.top = `${Math.max(GAP_PX, Math.min(top, maxTop))}px`;
}

export function EventPopover({ todo, projectName, color, isLocked, getAnchor, onUpdate, onMove, onDelete, onOpenTask, onClose }) {
  const panelRef = useRef(null);
  const [text, setText] = useState(todo.text);
  const isDone = isTodoDone(todo);

  useEffect(() => setText(todo.text), [todo.text]);

  useLayoutEffect(() => {
    const update = () => {
      const anchor = getAnchor();
      if (anchor && panelRef.current) place(panelRef.current, anchor.getBoundingClientRect());
    };
    update();
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    return () => { window.removeEventListener("resize", update); document.removeEventListener("scroll", update, true); };
  }, [getAnchor, todo.dueDate, todo.dueTime]);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
    const handlePointerDown = (event) => {
      if (!panelRef.current?.contains(event.target) && !getAnchor()?.contains(event.target)) onClose({ isOutside: true });
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one popover per task (keyed by its id)
  }, []);

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose({});
      return;
    }
    if (event.key !== "Tab") return;
    const items = [...panelRef.current.querySelectorAll(FOCUSABLE)];
    const isAtStart = document.activeElement === items[0] || document.activeElement === panelRef.current;
    if (event.shiftKey && isAtStart) { event.preventDefault(); items.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
  };

  const saveText = () => {
    const next = text.trim();
    if (!next) setText(todo.text);
    else if (next !== todo.text) onUpdate({ text: next });
  };

  return createPortal(
    <div ref={panelRef} className="nywk-popover" role="dialog" aria-label={todo.text} tabIndex={-1} onKeyDown={handleKeyDown}>
      <div className="nywk-popover-head">
        <i className="nywk-dot" style={{ "--nywk-color": color }} aria-hidden="true" />
        {isLocked ? <strong className="nywk-popover-title">{todo.text}</strong> : (
          <input className="nywk-popover-title" value={text} aria-label={tr("todos.calendarTaskName")} onChange={(event) => setText(event.target.value)} onBlur={saveText} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        )}
        <IconButton label={tr("common.close")} size="sm" onClick={() => onClose({})}><AppIcon name="close" size={14} /></IconButton>
      </div>
      <p className="nywk-popover-when">{whenLabel(todo)}</p>
      <p className="nywk-popover-project">{projectName}</p>
      {!isLocked && (
        <>
          <div className="nywk-popover-fields">
            <Field label={tr("todos.dueDate")}><TextInput type="date" size="sm" value={todo.dueDate} onChange={(event) => { if (event.target.value >= MIN_DATE) onMove({ dueDate: event.target.value }); }} /></Field>
            <Field label={tr("todos.calendarTime")}><TextInput type="time" size="sm" value={todo.dueTime || ""} onChange={(event) => onMove({ dueTime: event.target.value || null })} /></Field>
          </div>
          <div className="nywk-popover-actions">
            <Button size="sm" icon={<AppIcon name="check" size={14} />} onClick={() => onUpdate({ status: isDone ? "todo" : "done" })}>{isDone ? tr("todos.markDo") : tr("todos.markDone")}</Button>
            <Button size="sm" variant="danger" icon={<AppIcon name="trash" size={14} />} onClick={onDelete}>{tr("common.delete")}</Button>
          </div>
        </>
      )}
      {onOpenTask && <Button size="sm" variant="ghost" block onClick={onOpenTask}>{tr("todos.calendarOpenFolder")}</Button>}
    </div>,
    document.body,
  );
}
