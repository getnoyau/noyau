// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { AssigneeOptions, assigneeClass, assigneeName } from "../../assignees.jsx";
import { AppIcon } from "../../app-icon.jsx";
import { writeClipboard } from "../../copy-text.js";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { TodoCardMenu } from "../../todo-card-menu.jsx";
import { getTodoAssignee } from "../../app/comments.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { ROOT_FOLDER, completedLabel, localIsoDate, statusOf, todoDueLabel } from "./todo-helpers.js";
import { TodoInlineText } from "./todo-inline-text.jsx";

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
              title={currentColumn ? `${currentColumn.name} (cliquer pour changer de zone)` : tr("todos.changeStatus")}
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
            {todo.priority === "high" && <span className="todo-pill-badge prio-high" title={tr("todos.highPriorityClickChange")} onClick={() => { if (!readOnly) onCyclePriority(todo); }}>{tr("todos.high")}</span>}
            {todo.priority === "low" && <span className="todo-pill-badge prio-low" title={tr("todos.lowPriorityClickChange")} onClick={() => { if (!readOnly) onCyclePriority(todo); }}>{tr("todos.low")}</span>}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("todos.assigned2", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-trigger dated ${overdue ? "overdue" : ""} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((current) => (current === todo.id ? null : todo.id))}
                disabled={readOnly || busy === todo.id}
                title={tr("todos.dueDate2", todo.dueDate)}
              >
                <AppIcon name="calendar" size={13} />
                <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
              </button>
            )}
            {commentsCount > 0 && (
              <button
                type="button"
                className={`todo-comments-trigger ${commentsOpen ? "active" : ""}`}
                onClick={() => {
                  onToggleComments(todo.id);
                  if (todo.unread) onMarkSeen(todo.id);
                }}
                title={`Commentaires (${commentsCount})`}
              >
                <AppIcon name="chat" size={13} />
                <span>{commentsCount}</span>
              </button>
            )}
            {todo.unread > 0 && <button type="button" className="todo-unread-pill" onClick={() => onMarkSeen(todo.id)} title={tr("common.markRead")}>● {todo.unread}</button>}
            {!readOnly && (
              <button
                type="button"
                className="todo-card-delete"
                onClick={(event) => { event.stopPropagation(); onRemove(todo); }}
                title={tr("todos.deleteTask")}
                aria-label={tr("todos.deleteTask")}
              >
                <AppIcon name="trash" size={15} />
              </button>
            )}
            {!readOnly && (
              <TodoCardMenu>
                {todo.projectId && !isDone && (
                  <button type="button" onClick={() => onStartAgent(todo)} disabled={busy === `agent:${todo.id}`}>
                    {todo.sessionId && !todo.sessionArchived ? tr("todos.startAnotherAgent") : tr("todos.startAgent")}
                  </button>
                )}
                <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((current) => (current === todo.id ? null : todo.id)); }}>
                  {todo.dueDate ? tr("todos.editDueDate") : tr("todos.addDueDate")}
                </button>
                <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onToggleComments(todo.id); }}>
                  {tr("todos.comments")}{commentsCount})
                </button>
                <label className="todo-card-menu-move">
                  <span>{tr("todos.column")}</span>
                  <select
                    value={status}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      onUpdate(todo, { status: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("todos.taskColumn")}
                  >
                    {columns.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("todos.assigned")}</span>
                  <select
                    value={getTodoAssignee(todo)}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      onUpdate(todo, { assignee: nextVal, shared: nextVal === "all" || nextVal === "both" });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("common.taskAssignment")}
                  >
                    <AssigneeOptions />
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("todos.priority")}</span>
                  <select
                    value={todo.priority || "medium"}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      onUpdate(todo, { priority: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("todos.taskPriority")}
                  >
                    <option value="high">{tr("todos.high")}</option>
                    <option value="medium">{tr("todos.mediumFeminine")}</option>
                    <option value="low">{tr("todos.low")}</option>
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("todos.move")}</span>
                  <select
                    value={todo.folderId || ROOT_FOLDER}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      onUpdate(todo, { folderId: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("common.folder")}
                  >
                    {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="danger"
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    onRemove(todo);
                  }}
                  disabled={busy === `del:${todo.id}`}
                >
                  {tr("todos.deleteTask")}
                </button>
              </TodoCardMenu>
            )}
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
