// SPDX-License-Identifier: AGPL-3.0-only
import React, { memo } from "react";
import { tr } from "../../../i18n.js";
import { AppIcon } from "../../../app-icon.jsx";
import { AvatarFace } from "../../../user-avatar.jsx";
import { assigneeClass, assigneeInitials, assigneeName, profileAvatarUrl, resolveAssignee } from "../../../assignees.jsx";
import { PROGRESS_LABELS, spanLabel } from "./timeline-format.js";

const AVATAR_PX = 64;

export function TimelineAvatar({ todo }) {
  const id = resolveAssignee(todo);
  return (
    <span className={`nytl-avatar ${assigneeClass(id)}`} title={assigneeName(id)} aria-hidden="true">
      {id === "all" ? <AppIcon name="people" size={12} /> : <AvatarFace url={profileAvatarUrl({ id })} name={assigneeName(id)} size={AVATAR_PX} fallback={assigneeInitials(id).slice(0, 1)} />}
    </span>
  );
}

// placement: "inside" the bar when the label fits, else "after" it, or "before" near the end of the timeline.
export const TimelineRow = memo(function TimelineRow({ todo, start, end, progress, placement, isReadOnly, isOpen, hintId, handlers }) {
  const span = { start, end };
  const label = (
    <span className="nytl-label">
      <TimelineAvatar todo={todo} />
      {progress === "done" && <AppIcon name="check" size={14} />}
      <span className="nytl-title">{todo.text}</span>
    </span>
  );
  return (
    <li className="nytl-row" data-timeline-row data-progress={progress} data-placement={placement} style={{ "--nytl-s": span.start, "--nytl-e": span.end + 1 }}>
      <button
        type="button"
        className="nytl-bar"
        data-todo-id={todo.id}
        data-read-only={isReadOnly || undefined}
        aria-label={`${todo.text}, ${spanLabel(span)}, ${PROGRESS_LABELS[progress]}`}
        aria-describedby={isReadOnly ? undefined : hintId}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onPointerDown={(event) => handlers.onPointerDown(event, todo, span)}
        onPointerEnter={(event) => handlers.onHover(event, todo, span)}
        onPointerLeave={handlers.onLeave}
        onFocus={(event) => handlers.onFocus(event, todo, span)}
        onBlur={handlers.onBlur}
        onKeyDown={(event) => handlers.onKeyDown(event, todo, span)}
        onClick={(event) => handlers.onClick(event, todo)}
        title={isReadOnly ? tr("common.readOnly") : undefined}
      >
        <span className="nytl-fill" data-timeline-fill>{placement === "inside" && label}</span>
        {placement !== "inside" && label}
      </button>
    </li>
  );
});
