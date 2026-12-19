// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../../i18n.js";
import { AppIcon } from "../../../app-icon.jsx";
import { Button } from "../../../ui/button.jsx";
import { Field, TextInput } from "../../../ui/field.jsx";
import { IconButton } from "../../../ui/icon-button.jsx";
import { Select } from "../../../ui/select.jsx";
import { statusOf } from "../todo-helpers.js";

const GAP_PX = 8;

// Details anchored to a bar: title, dates and column, saved as they change. On a phone, CSS docks it to the bottom.
export function TimelinePopover({ todo, anchor, columns, isReadOnly, onUpdate, onRemoveDates, onOpenTask, onClose }) {
  const ref = useRef(null);
  const [title, setTitle] = useState(todo.text);
  const [position, setPosition] = useState(null);

  const place = useCallback(() => {
    const bar = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = ref.current;
    const below = bar.bottom + GAP_PX;
    const top = below + height > window.innerHeight - GAP_PX ? Math.max(GAP_PX, bar.top - height - GAP_PX) : below;
    const left = Math.min(Math.max(GAP_PX, bar.left), window.innerWidth - width - GAP_PX);
    setPosition({ top, left });
  }, [anchor]);
  useLayoutEffect(place, [place]);

  useEffect(() => {
    ref.current.focus({ preventScroll: true });
    // The column list is portaled to <body>: it belongs to this panel.
    const onOutside = (event) => { if (!ref.current?.contains(event.target) && !event.target.closest?.('[role="listbox"]')) onClose(); };
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("wheel", onOutside, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("wheel", onOutside);
      window.removeEventListener("resize", place);
    };
  }, [onClose, place]);

  const saveTitle = () => {
    const next = title.trim();
    if (next && next !== todo.text) onUpdate({ text: next });
    else setTitle(todo.text);
  };
  // One date pushed past the other takes it along, so the pair is always valid.
  const saveDate = (field, value) => {
    const changes = { [field]: value || null };
    if (value && field === "startDate" && todo.dueDate && value > todo.dueDate) changes.dueDate = value;
    if (value && field === "dueDate" && todo.startDate && value < todo.startDate) changes.startDate = value;
    onUpdate(changes);
  };

  return createPortal(
    <div
      ref={ref}
      className="nytl-popover"
      role="dialog"
      aria-label={tr("todos.timelineEditTask", todo.text)}
      tabIndex={-1}
      style={position ? { "--nytl-top": `${position.top}px`, "--nytl-left": `${position.left}px` } : { visibility: "hidden" }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose({ restoreFocus: true }); } }}
    >
      <div className="nytl-popover-head">
        <TextInput
          value={title}
          readOnly={isReadOnly}
          maxLength={300}
          aria-label={tr("new.titleLabel")}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={saveTitle}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        />
        <IconButton label={tr("common.close")} onClick={() => onClose({ restoreFocus: true })}><AppIcon name="close" size={16} /></IconButton>
      </div>
      <div className="nytl-popover-dates">
        <Field label={tr("todos.startDate")}><TextInput type="date" value={todo.startDate || ""} disabled={isReadOnly} onChange={(event) => saveDate("startDate", event.target.value)} /></Field>
        <Field label={tr("todos.dueDate")}><TextInput type="date" value={todo.dueDate || ""} disabled={isReadOnly} onChange={(event) => saveDate("dueDate", event.target.value)} /></Field>
      </div>
      <Select
        label={tr("todos.column")}
        value={statusOf(todo)}
        disabled={isReadOnly}
        options={columns.map((column) => ({ value: column.id, label: column.name }))}
        onChange={(status) => onUpdate({ status })}
      />
      <div className="nytl-popover-actions">
        <Button variant="ghost" disabled={isReadOnly} onClick={onRemoveDates}>{tr("todos.timelineRemoveDates")}</Button>
        <Button onClick={onOpenTask}>{tr("todos.timelineOpenTask")}</Button>
      </div>
    </div>,
    document.body,
  );
}
