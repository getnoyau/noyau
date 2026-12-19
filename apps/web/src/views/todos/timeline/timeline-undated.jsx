// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../../i18n.js";
import { AppIcon } from "../../../app-icon.jsx";
import { Button } from "../../../ui/button.jsx";
import { IconButton } from "../../../ui/icon-button.jsx";
import { TODO_RENDER_STEP } from "../todo-helpers.js";
import { TimelineAvatar } from "./timeline-row.jsx";

const DRAG_THRESHOLD_PX = 4;

// Open tasks without dates, aside: drag one onto the timeline (mouse), or press + to start it today.
// dayAt(x, y): day under the pointer, null outside the timeline.
export function TimelineUndated({ todos, isReadOnly, dayAt, onDropPreview, onSchedule }) {
  const [limit, setLimit] = useState(TODO_RENDER_STEP);
  const [ghost, setGhost] = useState(null);
  const ghostRef = useRef(null);
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);

  function startDrag(event, todo) {
    if (event.button !== 0 || event.pointerType !== "mouse" || event.target.closest("button")) return;
    event.preventDefault();
    const origin = { x: event.clientX, y: event.clientY };
    const listeners = new AbortController();
    let isLifted = false;
    let day = null;
    const stop = () => { listeners.abort(); cleanup.current = null; setGhost(null); onDropPreview(null); };
    cleanup.current = stop;
    const on = (type, handler) => window.addEventListener(type, handler, { signal: listeners.signal });
    on("pointermove", (move) => {
      if (!isLifted) {
        if (Math.hypot(move.clientX - origin.x, move.clientY - origin.y) <= DRAG_THRESHOLD_PX) return;
        isLifted = true;
        setGhost({ todo, x: move.clientX, y: move.clientY });
      }
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${move.clientX}px, ${move.clientY}px)`;
      const next = dayAt(move.clientX, move.clientY);
      if (next !== day) { day = next; onDropPreview(next); }
    });
    on("pointerup", () => { const target = day; stop(); if (target !== null) onSchedule(todo, target); });
    on("pointercancel", stop);
    on("keydown", (key) => { if (key.key === "Escape") stop(); });
  }

  return (
    <aside className="nytl-undated" aria-label={tr("todos.timelineNoDates")}>
      <h3 className="nytl-caption">{tr("todos.timelineNoDates")} <span className="nytl-count" key={todos.length}>{todos.length}</span></h3>
      {!isReadOnly && <p className="nytl-undated-hint"><span>{tr("todos.timelineNoDatesHint")}</span><span>{tr("todos.timelineNoDatesTouchHint")}</span></p>}
      <ul>
        {todos.slice(0, limit).map((todo) => (
          <li key={todo.id} className="nytl-undated-item" data-ghosted={ghost?.todo.id === todo.id || undefined} onPointerDown={isReadOnly ? undefined : (event) => startDrag(event, todo)}>
            <TimelineAvatar todo={todo} />
            <span className="nytl-title" title={todo.text}>{todo.text}</span>
            {!isReadOnly && <IconButton size="sm" label={tr("todos.timelineSchedule", todo.text)} onClick={() => onSchedule(todo)}><AppIcon name="plus" size={14} /></IconButton>}
          </li>
        ))}
      </ul>
      {todos.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + TODO_RENDER_STEP)}>{tr("todos.showMore", Math.min(TODO_RENDER_STEP, todos.length - limit))}</Button>}
      {/* On <body>: the timeline is a size container, which would anchor a fixed ghost to itself. */}
      {ghost && createPortal(<div ref={ghostRef} className="nytl-ghost" aria-hidden="true" style={{ transform: `translate(${ghost.x}px, ${ghost.y}px)` }}><TimelineAvatar todo={ghost.todo} /><span className="nytl-title">{ghost.todo.text}</span></div>, document.body)}
    </aside>
  );
}
