// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../../i18n.js";

// Every card measures in one batch: writes, then reads, then writes, so 1,000 cards cost one layout instead of 1,000.
const todoFieldQueue = new Map();

function flushTodoFields() {
  const jobs = [...todoFieldQueue];
  todoFieldQueue.clear();
  for (const [node] of jobs) node.style.height = "auto";
  const sizes = jobs.map(([node]) => [node.scrollHeight, parseFloat(getComputedStyle(node).lineHeight) || 18]);
  jobs.forEach(([node, job], index) => {
    const [full, line] = sizes[index];
    const clamped = Math.round(line * 3) + 8;
    node.style.height = `${job.open ? full : Math.min(full, clamped)}px`;
    job.report(full > clamped + 1);
  });
}

function measureTodoField(node, open, report) {
  if (!todoFieldQueue.size) queueMicrotask(flushTodoFields);
  todoFieldQueue.set(node, { open, report });
  return () => { todoFieldQueue.delete(node); };
}

// Opens the field with the caret under the pointer, or at the end of the text.
function focusAtPoint(node, { clientX, clientY }) {
  if (!node) return;
  node.focus();
  const caret = document.caretPositionFromPoint?.(clientX, clientY);
  const offset = caret?.offsetNode === node ? caret.offset : node.value.length;
  node.setSelectionRange(offset, offset);
}

export function TodoInlineText({ text, onSave, disabled, expanded = false, onOverflow = null, placeholder = tr("todos.untitledTask") }) {
  const [val, setVal] = useState(text || "");
  const [editing, setEditing] = useState(false);
  const field = useRef(null);

  useEffect(() => {
    if (!editing) setVal(text || "");
  }, [text, editing]);

  const overflowRef = useRef(onOverflow);
  overflowRef.current = onOverflow;

  // The field grows with its content when open and clamps to three lines at rest.
  useEffect(() => {
    const node = field.current;
    if (!node) return undefined;
    return measureTodoField(node, editing || expanded, (value) => overflowRef.current?.(value));
  }, [val, editing, expanded]);

  const commit = () => {
    const trimmed = val.trim();
    setEditing(false);
    if (trimmed && trimmed !== text) onSave(trimmed);
    else setVal(text || "");
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.target.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setVal(text || "");
      setEditing(false);
      event.target.blur();
    }
  };

  // The preview carries the clean three-line ellipsis of board cards; a textarea cannot clamp with one.
  return (
    <>
      <textarea
        ref={field}
        rows={1}
        className={`todo-text-input ${editing || expanded ? "open" : ""}`}
        value={val}
        disabled={disabled}
        placeholder={placeholder}
        title={tr("todos.clickEditText")}
        aria-label={tr("todos.editTaskText")}
        maxLength={300}
        onFocus={() => setEditing(true)}
        onChange={(event) => setVal(event.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      />
      {/* The preview sits over the resting field: a press or a drag lands on plain text (no iOS loupe), a click opens the field. */}
      <span
        className="todo-text-preview"
        aria-hidden="true"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); if (!disabled) focusAtPoint(field.current, event); }}
      >
        {val || placeholder}
      </span>
    </>
  );
}
