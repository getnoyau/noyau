// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trCount } from "../../i18n.js";
import { AssigneeOptions, assigneeClass, assigneeName } from "../../assignees.jsx";
import { AppIcon } from "../../app-icon.jsx";
import { writeClipboard } from "../../copy-text.js";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { TodoCardMenu } from "../../todo-card-menu.jsx";
import { getTodoAssignee } from "../../app/comments.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { ROOT_FOLDER, localIsoDate, shiftIsoDate, statusOf } from "./todo-helpers.js";
import { TodoInlineText } from "./todo-inline-text.jsx";

export function TodoBoardCard({
  todo,
  currentColumn,
  columns,
  folders,
  hierarchicalFolders,
  openFolder,
  readOnly,
  busy,
  dragging,
  datePanel,
  setDatePanel,
  commentsOpen,
  onToggleComments,
  commentDraft,
  onCommentDraftChange,
  onAddComment,
  onRemoveComment,
  expanded,
  overflows,
  onToggleExpand,
  onNoteOverflow,
  onUpdate,
  onSwipeRemove,
  onRemove,
  onCyclePriority,
  onStartAgent,
  onOpenAgent,
  onMarkSeen,
  longPressRef,
  onBoardTouchStart,
  onBoardTouchEnd,
  onBoardLongPressStart,
  onBoardLongPressMove,
  onBoardLongPressEnd,
}) {
  const activeColumns = columns.filter((item) => item.enabled !== false);
  const columnIndex = columns.findIndex((item) => item.id === currentColumn);
  const column = columns[columnIndex] || columns[0];
  const activeIndex = activeColumns.findIndex((item) => item.id === currentColumn);
  const previousColumn = activeIndex > 0 ? activeColumns[activeIndex - 1] : null;
  const nextColumn = activeIndex >= 0 && activeIndex < activeColumns.length - 1 ? activeColumns[activeIndex + 1] : null;
  const nextCycleColumn = activeColumns.length > 0
    ? (activeColumns[(activeIndex + 1) % activeColumns.length] || activeColumns[0])
    : column;
  const isDone = column?.kind === "done";
  const isReview = column?.kind === "review";
  const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
  const commentsCount = todo.comments?.length || 0;
  const folderObj = folders.find((item) => item.id === (todo.folderId || ROOT_FOLDER));
  const reference = todoRef(todo.id);

  const doneColumn = activeColumns.find((item) => item.kind === "done") || columns.find((item) => item.kind === "done");
  const openColumn = activeColumns.find((item) => item.kind !== "done" && item.kind !== "review") || activeColumns[0];
  const leadingTarget = isDone ? openColumn : doneColumn;

  return (
    <SwipeRow
      className="todo-board-swipe"
      disabled={readOnly}
      leading={leadingTarget && {
        label: isDone ? tr("common.reopen") : tr("common.finish"),
        icon: isDone ? "refresh" : "check",
        tone: "success",
        onAction: () => onUpdate(todo, { status: leadingTarget.id }),
      }}
      trailing={{ label: tr("common.delete"), icon: "trash", tone: "danger", dismiss: true, onAction: () => onSwipeRemove(todo) }}
    >
      <div
        data-todo-id={todo.id}
        data-todo-ref={reference}
        className={`todo-board-card ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${expanded ? "expanded" : ""}${readOnly ? " is-readonly" : ""}${dragging === todo.id ? " dragging" : ""}`}
        draggable={!readOnly}
        onPointerDownCapture={readOnly ? undefined : (event) => onBoardLongPressStart(event, todo)}
        onPointerMoveCapture={readOnly ? undefined : onBoardLongPressMove}
        onPointerUpCapture={readOnly ? undefined : onBoardLongPressEnd}
        onPointerCancelCapture={readOnly ? undefined : onBoardLongPressEnd}
        onContextMenu={(event) => { if (longPressRef.current) event.preventDefault(); }}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", todo.id);
          event.dataTransfer.effectAllowed = "move";
        }}
      >
        <div
          className="todo-card-top"
          onClick={() => { if (overflows || expanded) onToggleExpand(todo.id); }}
        >
          {!readOnly && (
            <button
              type="button"
              className="todo-board-drag-handle"
              data-no-swipe=""
              aria-label={tr("common.move", todo.text)}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => onBoardTouchStart(event, todo)}
              onPointerUp={onBoardTouchEnd}
              onPointerCancel={onBoardTouchEnd}
            >⠿</button>
          )}
          <button
            type="button"
            className={`todo-tri-box status-${column?.kind || "custom"}`}
            onClick={(event) => { event.stopPropagation(); onUpdate(todo, { status: nextCycleColumn.id }); }}
            disabled={readOnly || busy === todo.id}
            title={tr("todos.clickSwitch", column?.name || tr("todos.column"), nextCycleColumn?.name || tr("common.next"))}
            aria-label={tr("todos.changeStatus3", column?.name || tr("todos.column"))}
          >
            {isDone && <span className="todo-tri-icon done-check">✓</span>}
            {isReview && <span className="todo-tri-icon review-bar" />}
            {!isDone && !isReview && column?.kind === "custom" && <span className="todo-tri-icon custom-dot">○</span>}
            {column?.kind === "doing" && <span className="todo-tri-icon custom-dot">◔</span>}
          </button>
          <div className="todo-card-text">
            <TodoInlineText
              text={todo.text}
              expanded={expanded}
              onOverflow={(value) => onNoteOverflow(todo.id, value)}
              onSave={(newText) => onUpdate(todo, { text: newText })}
              disabled={readOnly || busy === todo.id}
            />
          </div>
          {(overflows || expanded) && (
            <button
              type="button"
              className="todo-card-expand"
              onClick={(event) => { event.stopPropagation(); onToggleExpand(todo.id); }}
              title={expanded ? tr("todos.collapseText") : tr("todos.expandText")}
              aria-label={expanded ? tr("todos.collapseText") : tr("todos.expandText")}
            >{expanded ? "⌃" : "⌄"}</button>
          )}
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
              {previousColumn && (
                <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onUpdate(todo, { status: previousColumn.id }); }}>
                  {tr("todos.move2")}{" "}{previousColumn.name}
                </button>
              )}
              {nextColumn && (
                <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onUpdate(todo, { status: nextColumn.id }); }}>
                  {tr("todos.move2")}{" "}{nextColumn.name}
                </button>
              )}
              {(overflows || expanded) && (
                <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onToggleExpand(todo.id); }}>
                  {expanded ? tr("todos.collapseText") : tr("todos.expandText")}
                </button>
              )}
              <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((current) => (current === todo.id ? null : todo.id)); }}>
                {todo.dueDate ? tr("todos.editDueDate") : tr("todos.addDueDate")}
              </button>
              <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onToggleComments(todo.id); }}>
                {tr("todos.comments")}{commentsCount})
              </button>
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
                  aria-label={tr("common.changeAssignment")}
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
                <span>{tr("todos.column")}</span>
                <select
                  value={statusOf(todo)}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    onUpdate(todo, { status: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("todos.moveAnotherColumn")}
                >
                  {columns.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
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
                  aria-label={tr("todos.moveTaskAnotherProjectFolder")}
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

        <div className="todo-card-meta">
          <div className="todo-card-pills">
            <TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />
            {todo.priority === "high" && (
              <span className="todo-pill-badge prio-high" title={tr("todos.highPriorityClickChange")} onClick={() => { if (!readOnly) onCyclePriority(todo); }}>
                {tr("todos.high")}
              </span>
            )}
            {todo.priority === "low" && (
              <span className="todo-pill-badge prio-low" title={tr("todos.lowPriorityClickChange")} onClick={() => { if (!readOnly) onCyclePriority(todo); }}>
                {tr("todos.low")}
              </span>
            )}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("todos.assigned2", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            {todo.takenBy && (
              <span className="todo-pill-badge taken-pill" title={tr("todos.takenAgent", todo.takenBy)}>
                {`IA · ${todo.takenBy}`}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.unread > 0 && (
              <button
                type="button"
                className="todo-unread-pill"
                onClick={() => onMarkSeen(todo.id)}
                title={trCount(todo.unread, "todos.unread", "todos.unreadPlural")}
              >● {todo.unread}</button>
            )}
            {openFolder === "all" && folderObj && (
              <span className="todo-folder-pill" title={`Dossier : ${folderObj.name}`}>{tr(folderObj.name)}</span>
            )}
          </div>

          <div className="todo-card-badges">
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-pill ${overdue ? "overdue" : "has-date"} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((current) => (current === todo.id ? null : todo.id))}
                disabled={busy === todo.id}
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
          </div>
        </div>

        <TaskProposal
          todo={todo}
          readOnly={readOnly}
          onValidate={() => doneColumn && onUpdate(todo, { status: doneColumn.id })}
          onDismiss={() => onUpdate(todo, { proposal: null })}
        />

        {datePanel === todo.id && (
          <div className="todo-date-popover">
            <button type="button" onClick={async () => { await onUpdate(todo, { dueDate: localIsoDate() }); setDatePanel(null); }}>{tr("todos.todayAbbreviation")}</button>
            <button type="button" onClick={async () => { await onUpdate(todo, { dueDate: shiftIsoDate(1) }); setDatePanel(null); }}>{tr("todos.tomorrow")}</button>
            <button type="button" onClick={async () => { await onUpdate(todo, { dueDate: shiftIsoDate(7) }); setDatePanel(null); }}>+7 j</button>
            <input
              type="date"
              value={todo.dueDate || ""}
              onChange={async (event) => { await onUpdate(todo, { dueDate: event.target.value || null }); setDatePanel(null); }}
              disabled={busy === todo.id}
              aria-label={tr("todos.dueDate")}
            />
            <button
              type="button"
              className="clear"
              onClick={async () => { await onUpdate(todo, { dueDate: null }); setDatePanel(null); }}
              disabled={busy === todo.id || !todo.dueDate}
              title={tr("todos.clearDate")}
            >×</button>
          </div>
        )}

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
      </div>
    </SwipeRow>
  );
}
