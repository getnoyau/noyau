// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../../i18n.js";
import { isTodoDone } from "../todo-helpers.js";
import { longDayLabel, parseTime, timeLabel, timeParts } from "./calendar-time.js";

export function EventBody({ todo, dueTime = todo.dueTime }) {
  const time = dueTime && timeParts(parseTime(dueTime));
  return (
    <>
      <span className="nywk-event-title">{todo.text}</span>
      {time && <span className="nywk-event-time">{time.clock}{time.period && <span className="nywk-period">{time.period}</span>}</span>}
    </>
  );
}

// One task: a block on the hour grid, or a line in the all-day row.
export function CalendarEvent({ todo, color, style, isLocked, isCascade, isOpen, isDragSource, onPointerDown, onOpen, onKeyDown }) {
  const when = todo.dueTime ? tr("todos.calendarDayAtTime", longDayLabel(todo.dueDate), timeLabel(parseTime(todo.dueTime))) : longDayLabel(todo.dueDate);
  const classes = ["nywk-event", todo.dueTime ? "nywk-timed" : "nywk-all-day-event", isTodoDone(todo) && "nywk-done", isCascade && "nywk-cascade", isOpen && "nywk-open", isDragSource && "nywk-source", isLocked && "nywk-locked"].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={classes}
      data-calendar-task={todo.id}
      style={{ ...style, "--nywk-color": color }}
      title={todo.text}
      aria-label={`${todo.text}, ${when}`}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      aria-describedby={isLocked ? undefined : "nywk-move-help"}
      onPointerDown={isLocked ? undefined : (event) => onPointerDown(event, todo)}
      onClick={(event) => onOpen(event, todo)}
      onKeyDown={isLocked ? undefined : (event) => onKeyDown(event, todo)}
    >
      <EventBody todo={todo} />
    </button>
  );
}
