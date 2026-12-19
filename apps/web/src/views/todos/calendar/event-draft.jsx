// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../../../i18n.js";
import { longDayLabel, parseTime, timeLabel } from "./calendar-time.js";

// New task typed in place: Enter or leaving the field creates it, Escape or an empty name drops it.
export function EventDraft({ draft, color, style, onCreate, onCancel }) {
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  const isClosed = useRef(false);

  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);

  const close = (isSaved) => {
    if (isClosed.current) return;
    isClosed.current = true;
    const name = text.trim();
    if (isSaved && name) onCreate({ ...draft, text: name });
    else onCancel();
  };

  return (
    <form className={`nywk-event nywk-draft ${draft.dueTime ? "nywk-timed" : "nywk-all-day-event"}`} style={{ ...style, "--nywk-color": color }} onSubmit={(event) => { event.preventDefault(); close(true); }}>
      <input
        ref={inputRef}
        className="nywk-draft-input"
        value={text}
        placeholder={tr("todos.calendarNewTask")}
        aria-label={tr("todos.calendarNewTaskOn", longDayLabel(draft.dueDate))}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => close(true)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(false); } }}
      />
      {draft.dueTime && <span className="nywk-event-time">{timeLabel(parseTime(draft.dueTime))}</span>}
    </form>
  );
}
