// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, LOCALE } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { assigneeChoices, assigneeClass, assigneeInitials, assigneeName, profileAvatarUrl } from "../../assignees.jsx";
import { getTodoAssignee } from "../../app/comments.jsx";
import { writeClipboard } from "../../copy-text.js";
import { exactDateTime, relativeTime } from "../../git-utils.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { MenuSelect } from "../../shell/menu-select.jsx";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { Checkbox } from "../../ui/checkbox.jsx";
import { AvatarFace } from "../../user-avatar.jsx";
import { MenuButton, TodoCommentsButton, TodoMenu } from "./todo-card-parts.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { isTodoDone, localIsoDate, shiftIsoDate } from "./todo-helpers.js";
import { columnIdOf, updatedAt } from "./todo-table-model.js";

const AVATAR_PX = 56;
const TITLE_MAX_LENGTH = 300;

export const priorityOptions = () => [
  { value: "high", label: tr("todos.high") },
  { value: "medium", label: tr("todos.mediumFeminine") },
  { value: "low", label: tr("todos.low") },
];

export function StatusDot({ kind }) {
  return <i className={`todo-table-dot kind-${kind}`} aria-hidden="true" />;
}

function PriorityBars({ level }) {
  return <i className={`todo-table-bars level-${level}`} aria-hidden="true"><b /><b /><b /></i>;
}

export function AssigneeAvatar({ id }) {
  return (
    <span className={`todo-table-avatar ${assigneeClass(id)}`} aria-hidden="true">
      {id === "all" ? <AppIcon name="people" size={14} /> : <AvatarFace url={profileAvatarUrl({ id })} name={assigneeName(id)} size={AVATAR_PX} fallback={assigneeInitials(id)} />}
    </span>
  );
}

function dueLabel(value) {
  if (value === localIsoDate()) return tr("todos.todayAbbreviation");
  if (value === shiftIsoDate(1)) return tr("todos.tomorrow");
  const date = new Date(`${value}T12:00:00`);
  const isThisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(isThisYear ? {} : { year: "numeric" }) });
}

// Reads as text; a click turns it into a field. Enter or leaving saves, Escape puts the old title back.
function TitleCell({ todo, disabled, onSave }) {
  const [draft, setDraft] = useState(null);
  const trigger = useRef(null);
  const isEditing = draft !== null;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !isEditing && document.activeElement === document.body) trigger.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);
  const commit = () => {
    const text = (draft || "").trim();
    setDraft(null);
    if (text && text !== todo.text) onSave(text);
  };
  if (isEditing) {
    return (
      <input
        className="todo-table-title-input"
        value={draft}
        autoFocus
        maxLength={TITLE_MAX_LENGTH}
        aria-label={tr("todos.editTaskText")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) commit();
          else if (event.key === "Escape") setDraft(null);
        }}
      />
    );
  }
  return (
    <button ref={trigger} type="button" className="todo-table-title" disabled={disabled} title={todo.text} onClick={() => setDraft(todo.text || "")}>
      {todo.text || tr("todos.untitledTask")}
    </button>
  );
}

function DueCell({ todo, isOpen, disabled, onOpen, onClose, onSave }) {
  const [draft, setDraft] = useState(todo.dueDate || "");
  useEffect(() => { if (isOpen) setDraft(todo.dueDate || ""); }, [isOpen, todo.dueDate]);
  const isOverdue = todo.dueDate && todo.dueDate < localIsoDate() && !isTodoDone(todo);
  if (isOpen) {
    const commit = () => { onClose(); if ((todo.dueDate || "") !== draft) onSave(draft || null); };
    return (
      <input
        type="date"
        className="todo-table-date-input"
        value={draft}
        autoFocus
        aria-label={tr("todos.dueDate")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") commit(); else if (event.key === "Escape") onClose(); }}
      />
    );
  }
  return (
    <button
      type="button"
      className={`todo-table-value todo-table-due${isOverdue ? " is-overdue" : ""}${todo.dueDate ? "" : " is-empty"}`}
      disabled={disabled}
      onClick={onOpen}
      title={todo.dueDate ? tr("todos.editDueDate") : tr("todos.addDueDate")}
      aria-label={todo.dueDate ? tr("todos.dueDate2", dueLabel(todo.dueDate)) : tr("todos.addDueDate")}
    >
      <AppIcon name="calendar" size={14} />
      {todo.dueDate && <span>{dueLabel(todo.dueDate)}</span>}
    </button>
  );
}

export function TodoTableRow({
  todo, columns, hierarchicalFolders, folderName, readOnly, selected, carried, onToggleSelected, gripProps,
  busy, datePanel, setDatePanel, commentsOpen, onToggleComments, commentDraft, onCommentDraftChange, onAddComment, onRemoveComment,
  onUpdate, onSwipeRemove, onRemove, onStartAgent, onOpenAgent, onMarkSeen,
}) {
  const isDone = isTodoDone(todo);
  const columnId = columnIdOf(todo, columns);
  const column = columns.find((item) => item.id === columnId);
  const statusOptions = columns.filter((item) => item.enabled !== false || item.id === columnId).map((item) => ({ value: item.id, label: item.name }));
  const priority = todo.priority || "medium";
  const assignee = getTodoAssignee(todo);
  const choices = assigneeChoices();
  const isLocked = readOnly || busy === todo.id || busy === "bulk";
  const reference = todoRef(todo.id);

  return (
    <>
      <SwipeRow
        className="todo-swipe todo-table-swipe"
        data-row-id={todo.id}
        disabled={readOnly}
        leading={{
          label: isDone ? tr("common.reopen") : tr("common.finish"),
          icon: isDone ? "refresh" : "check",
          tone: "success",
          onAction: () => onUpdate(todo, { status: isDone ? "todo" : "done" }),
        }}
        trailing={{ label: tr("common.delete"), icon: "trash", tone: "danger", dismiss: true, onAction: () => onSwipeRemove(todo) }}
      >
        <div
          role="row"
          aria-selected={selected}
          data-todo-id={todo.id}
          data-todo-ref={reference}
          className={`todo-table-row${isDone ? " completed" : ""}${selected ? " is-selected" : ""}${carried ? " is-carried" : ""}`}
        >
          <div role="cell" className="todo-table-check">
            {!readOnly && (
              <button type="button" className="todo-table-grip" data-no-swipe="" aria-label={tr("todos.carryTask", todo.text)} title={tr("todos.carryHint")} {...gripProps(todo)}>
                <AppIcon name="grip" size={14} />
              </button>
            )}
            <Checkbox label={tr("todos.selectTask", todo.text)} checked={selected} disabled={readOnly} onChange={(event) => onToggleSelected(todo.id, event.nativeEvent.shiftKey)} />
          </div>
          <div role="cell" className="todo-table-task">
            {choices.length > 0 && (
              <MenuSelect
                className="todo-table-assignee"
                label={tr("common.changeAssignment")}
                value={assignee}
                options={choices}
                disabled={isLocked}
                trigger={<AssigneeAvatar id={assignee} />}
                onChange={(value) => onUpdate(todo, { assignee: value, shared: value === "all" })}
              />
            )}
            <div className="todo-table-text">
              <TitleCell todo={todo} disabled={isLocked} onSave={(text) => onUpdate(todo, { text })} />
              <div className="todo-table-meta">
                <TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />
                {folderName && <span className="todo-table-folder">{folderName}</span>}
                <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
                <TodoCommentsButton todo={todo} open={commentsOpen} onToggleComments={onToggleComments} onMarkSeen={onMarkSeen} />
                {todo.unread > 0 && <button type="button" className="todo-unread-pill" onClick={() => onMarkSeen(todo.id)} title={tr("common.markRead")}>{tr("todos.unread", todo.unread)}</button>}
              </div>
            </div>
          </div>
          <div className="todo-table-facts">
            <div role="cell" className="todo-table-status">
              <MenuSelect
                className="todo-table-pick"
                label={tr("todos.changeStatus")}
                value={columnId}
                options={statusOptions}
                disabled={isLocked}
                trigger={<><StatusDot kind={column?.kind || "custom"} /><span>{column?.name}</span></>}
                onChange={(status) => onUpdate(todo, { status })}
              />
            </div>
            <div role="cell" className="todo-table-priority">
              <MenuSelect
                className="todo-table-pick"
                label={tr("todos.taskPriority")}
                value={priority}
                options={priorityOptions()}
                disabled={isLocked}
                trigger={<><PriorityBars level={priority} /><span>{priorityOptions().find((option) => option.value === priority)?.label}</span></>}
                onChange={(value) => onUpdate(todo, { priority: value })}
              />
            </div>
            <div role="cell" className="todo-table-date">
              <DueCell todo={todo} isOpen={datePanel === todo.id} disabled={isLocked} onOpen={() => setDatePanel(todo.id)} onClose={() => setDatePanel(null)} onSave={(dueDate) => onUpdate(todo, { dueDate })} />
            </div>
            <div role="cell" className="todo-table-updated">
              <time dateTime={updatedAt(todo) || undefined} title={exactDateTime(updatedAt(todo))}>{relativeTime(updatedAt(todo))}</time>
            </div>
          </div>
          <div role="cell" className="todo-table-menu">
            {!readOnly && (
              <TodoMenu todo={todo} isDone={isDone} columns={columns} hierarchicalFolders={hierarchicalFolders} busy={busy} setDatePanel={setDatePanel} onToggleComments={onToggleComments} onStartAgent={onStartAgent} onUpdate={onUpdate} onRemove={onRemove}>
                {todo.dueDate && <MenuButton onClick={() => onUpdate(todo, { dueDate: null })}>{tr("todos.removeDueDate")}</MenuButton>}
              </TodoMenu>
            )}
          </div>
          <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => onUpdate(todo, { status: "done" })} onDismiss={() => onUpdate(todo, { proposal: null })} />
        </div>
      </SwipeRow>
      {commentsOpen && (
        <TodoCommentsPanel todo={todo} draft={commentDraft} onDraftChange={onCommentDraftChange} onAddComment={onAddComment} onRemoveComment={onRemoveComment} busy={busy} />
      )}
    </>
  );
}
