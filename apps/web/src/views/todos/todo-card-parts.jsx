// SPDX-License-Identifier: AGPL-3.0-only
// Pieces shared by the board card and the list row of a task.
import React from "react";
import { tr } from "../../i18n.js";
import { AssigneeOptions, assigneeClass, assigneeName } from "../../assignees.jsx";
import { AppIcon } from "../../app-icon.jsx";
import { TodoCardMenu } from "../../todo-card-menu.jsx";
import { getTodoAssignee } from "../../app/comments.jsx";
import { ROOT_FOLDER, statusOf } from "./todo-helpers.js";
import "../../tasks/pill-badge.css";

const closeMenu = (event) => (event.currentTarget || event.target).closest("details")?.removeAttribute("open");
const toggleDate = (todo, setDatePanel) => setDatePanel((current) => (current === todo.id ? null : todo.id));

export function MenuButton({ onClick, children, ...rest }) {
  return <button type="button" {...rest} onClick={(event) => { closeMenu(event); onClick(); }}>{children}</button>;
}

function MenuSelect({ label, ariaLabel, value, disabled, onPick, children }) {
  return (
    <label className="todo-card-menu-move">
      <span>{label}</span>
      <select value={value} disabled={disabled} aria-label={ariaLabel} onChange={(event) => { const next = event.target.value; closeMenu(event); onPick(next); }}>{children}</select>
    </label>
  );
}

// `children` are view-specific entries placed after "start agent".
export function TodoMenu({ todo, isDone, columns, hierarchicalFolders, busy, setDatePanel, onToggleComments, onStartAgent, onUpdate, onRemove, children }) {
  const pending = busy === todo.id;
  return (
    <TodoCardMenu>
      {todo.projectId && !isDone && (
        <button type="button" onClick={() => onStartAgent(todo)} disabled={busy === `agent:${todo.id}`}>
          {todo.sessionId && !todo.sessionArchived ? tr("todos.startAnotherAgent") : tr("todos.startAgent")}
        </button>
      )}
      {children}
      <MenuButton onClick={() => toggleDate(todo, setDatePanel)}>{todo.dueDate ? tr("todos.editDueDate") : tr("todos.addDueDate")}</MenuButton>
      <MenuButton onClick={() => onToggleComments(todo.id)}>{tr("todos.comments")}{todo.comments?.length || 0})</MenuButton>
      <MenuSelect label={tr("todos.assigned")} ariaLabel={tr("common.changeAssignment")} value={getTodoAssignee(todo)} disabled={pending} onPick={(value) => onUpdate(todo, { assignee: value, shared: value === "all" || value === "both" })}>
        <AssigneeOptions />
      </MenuSelect>
      <MenuSelect label={tr("todos.priority")} ariaLabel={tr("todos.taskPriority")} value={todo.priority || "medium"} disabled={pending} onPick={(value) => onUpdate(todo, { priority: value })}>
        <option value="high">{tr("todos.high")}</option>
        <option value="medium">{tr("todos.mediumFeminine")}</option>
        <option value="low">{tr("todos.low")}</option>
      </MenuSelect>
      <MenuSelect label={tr("todos.column")} ariaLabel={tr("todos.moveAnotherColumn")} value={statusOf(todo)} disabled={pending} onPick={(value) => onUpdate(todo, { status: value })}>
        {columns.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </MenuSelect>
      <MenuSelect label={tr("todos.move")} ariaLabel={tr("todos.moveTaskAnotherProjectFolder")} value={todo.folderId || ROOT_FOLDER} disabled={pending} onPick={(value) => onUpdate(todo, { folderId: value })}>
        {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
      </MenuSelect>
      <MenuButton className="danger" onClick={() => onRemove(todo)} disabled={busy === `del:${todo.id}`}>{tr("todos.deleteTask")}</MenuButton>
    </TodoCardMenu>
  );
}

export function TodoPills({ todo, readOnly, onCyclePriority }) {
  const assignee = getTodoAssignee(todo);
  const cycle = () => { if (!readOnly) onCyclePriority(todo); };
  return (
    <>
      {todo.priority === "high" && <span className="todo-pill-badge prio-high" title={tr("todos.highPriorityClickChange")} onClick={cycle}>{tr("todos.high")}</span>}
      {todo.priority === "low" && <span className="todo-pill-badge prio-low" title={tr("todos.lowPriorityClickChange")} onClick={cycle}>{tr("todos.low")}</span>}
      {todo.assignee && todo.assignee !== "all" && <span className={`todo-pill-badge assignee-pill ${assigneeClass(assignee)}`} title={tr("todos.assigned2", assigneeName(assignee))}>{assigneeName(assignee)}</span>}
    </>
  );
}

export function TodoDateButton({ todo, className, active, disabled, setDatePanel }) {
  return (
    <button type="button" className={`${className}${active ? " active" : ""}`} onClick={() => toggleDate(todo, setDatePanel)} disabled={disabled} title={tr("todos.dueDate2", todo.dueDate)}>
      <AppIcon name="calendar" size={13} />
      <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
    </button>
  );
}

export function TodoCommentsButton({ todo, open, onToggleComments, onMarkSeen }) {
  const count = todo.comments?.length || 0;
  if (!count) return null;
  return (
    <button type="button" className={`todo-comments-trigger ${open ? "active" : ""}`} onClick={() => { onToggleComments(todo.id); if (todo.unread) onMarkSeen(todo.id); }} title={`${tr("todos.comments")}${count})`}>
      <AppIcon name="chat" size={13} />
      <span>{count}</span>
    </button>
  );
}

export function TodoDeleteButton({ todo, onRemove }) {
  return (
    <button type="button" className="todo-card-delete" onClick={(event) => { event.stopPropagation(); onRemove(todo); }} title={tr("todos.deleteTask")} aria-label={tr("todos.deleteTask")}>
      <AppIcon name="trash" size={15} />
    </button>
  );
}
