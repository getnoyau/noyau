// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trCount } from "../../i18n.js";
import { writeClipboard } from "../../copy-text.js";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { ROOT_FOLDER, localIsoDate, shiftIsoDate } from "./todo-helpers.js";
import { TodoInlineText } from "./todo-inline-text.jsx";
import { MenuButton, TodoCommentsButton, TodoDateButton, TodoDeleteButton, TodoMenu, TodoPills } from "./todo-card-parts.jsx";
import { TaskAgentLine } from "./task-agent-line.jsx";
import { TaskGitStrip, useTaskGit } from "./task-git.jsx";
import "./task-board.css";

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
  session,
  gitDetail,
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
  const git = useTaskGit(todo);
  const working = !isDone && session?.agentStatus?.state === "working";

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
        className={`todo-board-card ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${expanded ? "expanded" : ""}${readOnly ? " is-readonly" : ""}${dragging === todo.id ? " dragging" : ""}${working ? " agent-working" : ""}`}
        data-priority={todo.priority || "medium"}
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
        {(todo.sessionId || todo.sessionName || todo.takenBy) && (
          <TaskAgentLine todo={todo} session={session} onOpenAgent={onOpenAgent} corner={<TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />} />
        )}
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
          {!readOnly && <TodoDeleteButton todo={todo} onRemove={onRemove} />}
          {!readOnly && (
            <TodoMenu todo={todo} isDone={isDone} columns={columns} hierarchicalFolders={hierarchicalFolders} busy={busy} setDatePanel={setDatePanel} onToggleComments={onToggleComments} onStartAgent={onStartAgent} onUpdate={onUpdate} onRemove={onRemove}>
              {previousColumn && <MenuButton onClick={() => onUpdate(todo, { status: previousColumn.id })}>{tr("todos.move2")} {previousColumn.name}</MenuButton>}
              {nextColumn && <MenuButton onClick={() => onUpdate(todo, { status: nextColumn.id })}>{tr("todos.move2")} {nextColumn.name}</MenuButton>}
              {(overflows || expanded) && <MenuButton onClick={() => onToggleExpand(todo.id)}>{expanded ? tr("todos.collapseText") : tr("todos.expandText")}</MenuButton>}
            </TodoMenu>
          )}
        </div>

        <TaskGitStrip todo={todo} git={git} detail={gitDetail} />

        <div className="todo-card-meta">
          <div className="todo-card-pills">
            {!(todo.sessionId || todo.sessionName || todo.takenBy) && <TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />}
            <TodoPills todo={todo} readOnly={readOnly} onCyclePriority={onCyclePriority} />
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} withAgent={false} withGit={false} />
            {todo.unread > 0 && (
              <button
                type="button"
                className="todo-unread-pill"
                onClick={() => onMarkSeen(todo.id)}
                title={trCount(todo.unread, "todos.unread", "todos.unreadPlural")}
              >● {todo.unread}</button>
            )}
            {openFolder === "all" && folderObj && (
              <span className="todo-folder-pill" title={`${tr("common.folder")}: ${folderObj.name}`}>{tr(folderObj.name)}</span>
            )}
          </div>

          <div className="todo-card-badges">
            {todo.dueDate && <TodoDateButton todo={todo} className={`todo-date-pill ${overdue ? "overdue" : "has-date"}`} active={datePanel === todo.id} disabled={busy === todo.id} setDatePanel={setDatePanel} />}
            <TodoCommentsButton todo={todo} open={commentsOpen} onToggleComments={onToggleComments} onMarkSeen={onMarkSeen} />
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
            <button type="button" onClick={async () => { await onUpdate(todo, { dueDate: shiftIsoDate(7) }); setDatePanel(null); }}>{tr("todos.plus7Days")}</button>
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
