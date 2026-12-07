// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { writeClipboard } from "../../copy-text.js";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { completedLabel, localIsoDate, statusOf, todoDueLabel } from "./todo-helpers.js";
import { TodoInlineText } from "./todo-inline-text.jsx";
import { TodoCommentsButton, TodoDateButton, TodoDeleteButton, TodoMenu, TodoPills } from "./todo-card-parts.jsx";

export function TodoListRow({
  todo,
  items,
  columns,
  hierarchicalFolders,
  readOnly,
  busy,
  dragging,
  rowRefs,
  datePanel,
  setDatePanel,
  commentsOpen,
  onToggleComments,
  commentDraft,
  onCommentDraftChange,
  onAddComment,
  onRemoveComment,
  onUpdate,
  onSwipeRemove,
  onRemove,
  onCyclePriority,
  onStartAgent,
  onOpenAgent,
  onMarkSeen,
  onStartDrag,
  onDragOver,
  onEndDrag,
}) {
  const status = statusOf(todo);
  const isDone = status === "done";
  const isReview = status === "review";
  const currentColumn = columns.find((item) => item.id === status);
  const isCustom = !isDone && !isReview && status !== "todo";
  const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
  const commentsCount = todo.comments?.length || 0;

  function cycleStatus() {
    const activeColumns = columns.filter((item) => item.enabled !== false);
    if (!activeColumns.length) return;
    const index = activeColumns.findIndex((item) => item.id === status);
    const nextColumn = index >= 0 ? activeColumns[(index + 1) % activeColumns.length] : activeColumns[0];
    onUpdate(todo, { status: nextColumn.id });
  }

  return (
    <>
      <SwipeRow
        className="todo-swipe"
        disabled={readOnly}
        leading={{
          label: isDone ? tr("common.reopen") : tr("common.finish"),
          icon: isDone ? "refresh" : "check",
          tone: "success",
          onAction: () => onUpdate(todo, { status: isDone ? "todo" : "done" }),
        }}
        trailing={{ label: tr("common.delete"), icon: "trash", tone: "danger", dismiss: true, onAction: () => onSwipeRemove(todo) }}
      >
        <article
          data-todo-id={todo.id}
          data-todo-ref={todoRef(todo.id)}
          className={`todo-item ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${dragging === todo.id ? "dragging" : ""}${readOnly ? " is-readonly" : ""}`}
          ref={(node) => { if (node) rowRefs.current.set(todo.id, node); else rowRefs.current.delete(todo.id); }}
        >
          {!readOnly && (
            <button
              className="todo-drag"
              data-no-swipe=""
              onPointerDown={(event) => onStartDrag(event, todo, items)}
              onPointerMove={onDragOver}
              onPointerUp={onEndDrag}
              onPointerCancel={onEndDrag}
              aria-label={tr("common.move", todo.text)}
            >⠿</button>
          )}
          <div className="todo-item-main">
            <button
              type="button"
              className={`todo-tri-box status-${status}`}
              onClick={cycleStatus}
              disabled={readOnly || busy === todo.id}
              title={currentColumn ? tr("todos.changeStatus3", currentColumn.name) : tr("todos.changeStatus")}
              aria-label={tr("todos.changeStatus2", todo.text)}
            >
              {isDone && <span className="todo-tri-icon done-check">✓</span>}
              {isReview && <span className="todo-tri-icon review-bar" />}
              {isCustom && <span className="todo-tri-icon custom-dot">○</span>}
            </button>
            <div className="todo-text-group">
              <TodoInlineText
                text={todo.text}
                onSave={(newText) => onUpdate(todo, { text: newText })}
                disabled={readOnly || busy === todo.id}
              />
              <small className={overdue ? "overdue" : isReview ? "status-review-label" : isCustom ? "status-custom-label" : ""}>
                {isDone ? completedLabel(todo.completedAt) || tr("todos.doneFeminine") : isReview ? tr("todos.checkTest") : isCustom ? ` ${currentColumn?.name || tr("todos.column")}` : todoDueLabel(todo.dueDate)}
              </small>
            </div>
          </div>
          <div className="todo-actions">
            <TaskKeyPill todo={todo} fallback={todoRef(todo.id)} onCopy={writeClipboard} />
            <TodoPills todo={todo} readOnly={readOnly} onCyclePriority={onCyclePriority} />
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.dueDate && <TodoDateButton todo={todo} className={`todo-date-trigger dated ${overdue ? "overdue" : ""}`} active={datePanel === todo.id} disabled={readOnly || busy === todo.id} setDatePanel={setDatePanel} />}
            <TodoCommentsButton todo={todo} open={commentsOpen} onToggleComments={onToggleComments} onMarkSeen={onMarkSeen} />
            {todo.unread > 0 && <button type="button" className="todo-unread-pill" onClick={() => onMarkSeen(todo.id)} title={tr("common.markRead")}>● {todo.unread}</button>}
            {!readOnly && <TodoDeleteButton todo={todo} onRemove={onRemove} />}
            {!readOnly && <TodoMenu todo={todo} isDone={isDone} columns={columns} hierarchicalFolders={hierarchicalFolders} busy={busy} setDatePanel={setDatePanel} onToggleComments={onToggleComments} onStartAgent={onStartAgent} onUpdate={onUpdate} onRemove={onRemove} />}
          </div>
          <TaskProposal
            todo={todo}
            readOnly={readOnly}
            onValidate={() => onUpdate(todo, { status: "done" })}
            onDismiss={() => onUpdate(todo, { proposal: null })}
          />
          {datePanel === todo.id && (
            <div className="todo-inline-panel todo-date-panel">
              <span>{tr("todos.dueDate")}</span>
              <input
                type="date"
                value={todo.dueDate || ""}
                onChange={async (event) => { await onUpdate(todo, { dueDate: event.target.value || null }); setDatePanel(null); }}
                disabled={busy === todo.id}
              />
              <button
                onClick={async () => { await onUpdate(todo, { dueDate: null }); setDatePanel(null); }}
                disabled={busy === todo.id || !todo.dueDate}
              >
                {tr("common.clear")}
              </button>
            </div>
          )}
        </article>
      </SwipeRow>
      {commentsOpen && (
        <TodoCommentsPanel
          todo={todo}
          draft={commentDraft}
          onDraftChange={onCommentDraftChange}
          onAddComment={onAddComment}
          onRemoveComment={onRemoveComment}
          busy={busy}
        />
      )}
    </>
  );
}
