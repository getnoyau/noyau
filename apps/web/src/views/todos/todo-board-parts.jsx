// SPDX-License-Identifier: AGPL-3.0-only
// Small pieces of a board column and card: state icon, priority bars, assignee, due date.
import React from "react";
import { LOCALE, tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { assigneeInitials, assigneeName, hasAssigneeChoices, profileAvatarUrl, resolveAssignee } from "../../assignees.jsx";
import { AvatarFace } from "../../user-avatar.jsx";

const AVATAR_PX = 64;
const PRIORITY_LEVEL = { high: 3, medium: 2, low: 1 };
const PRIORITY_LABEL = { high: () => tr("todos.high"), medium: () => tr("todos.mediumFeminine"), low: () => tr("todos.low") };
const BARS = [{ x: 1.5, y: 8, height: 4 }, { x: 5.75, y: 5, height: 7 }, { x: 10, y: 2, height: 10 }];

// The further the work, the fuller the circle.
const STATE_SHAPE = {
  todo: null,
  doing: <path d="M7 7V3.6A3.4 3.4 0 0 1 10.4 7Z" fill="currentColor" />,
  review: <path d="M7 7V3.6A3.4 3.4 0 1 1 3.6 7Z" fill="currentColor" />,
  done: <path d="m4.6 7.1 1.7 1.7 3.2-3.5" className="task-state-check" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
};

export function ColumnStateIcon({ kind }) {
  return (
    <svg className={`task-state-icon state-${kind}`} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.7" fill={kind === "done" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeDasharray={kind === "custom" ? "2.2 1.8" : undefined} />
      {STATE_SHAPE[kind] || null}
    </svg>
  );
}

export function PriorityButton({ todo, readOnly, onCycle }) {
  const priority = PRIORITY_LEVEL[todo.priority] ? todo.priority : "medium";
  const label = `${tr("todos.priority")}: ${PRIORITY_LABEL[priority]()}`;
  return (
    <button type="button" className={`task-card-priority prio-${priority}`} disabled={readOnly} onClick={() => onCycle(todo)} aria-label={label} title={label}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        {BARS.map((bar, index) => <rect key={bar.x} {...bar} width="2.5" rx="1" fill="currentColor" opacity={index < PRIORITY_LEVEL[priority] ? 1 : 0.28} />)}
      </svg>
    </button>
  );
}

export function CardAssignee({ todo }) {
  if (!hasAssigneeChoices()) return null;
  const assignee = resolveAssignee(todo);
  const label = tr("todos.assigned2", assigneeName(assignee));
  return (
    <span className="task-card-avatar" role="img" aria-label={label} title={label}>
      {assignee === "all" ? <AppIcon name="people" size={13} /> : <AvatarFace url={profileAvatarUrl({ id: assignee })} name={assigneeName(assignee)} size={AVATAR_PX} fallback={assigneeInitials(assignee)} />}
    </span>
  );
}

/** "Nov 16", with the year only when it is another one. */
export function shortDate(isoDate, now = new Date()) {
  const date = new Date(`${isoDate}T00:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(LOCALE, { month: "short", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
