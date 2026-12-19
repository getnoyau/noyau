// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trCount } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { writeClipboard } from "../../copy-text.js";
import { TaskKeyPill, TaskLinkPills, TaskProposal } from "../../task-links.jsx";
import { todoRef } from "../../todo-refs.js";
import { SwipeRow } from "../../mobile/swipe-row.jsx";
import { TodoCommentsPanel } from "./todo-comments-panel.jsx";
import { ROOT_FOLDER, localIsoDate, shiftIsoDate } from "./todo-helpers.js";
import { TodoInlineText } from "./todo-inline-text.jsx";
import { MenuButton, TodoMenu } from "./todo-card-parts.jsx";
import { CardAssignee, PriorityButton, shortDate } from "./todo-board-parts.jsx";
import { TaskAgentLine } from "./task-agent-line.jsx";
import { TaskGitStrip, useTaskGit } from "./task-git.jsx";
import "./task-board.css";

const WEEK_DAYS = 7;

function DatePanel({ todo, busy, onUpdate, onClose }) {
  const pick = async (dueDate) => { await onUpdate(todo, { dueDate }); onClose(); };
  return (
    <div className="task-card-dates" data-no-drag="">
      <button type="button" onClick={() => pick(localIsoDate())}>{tr("todos.todayAbbreviation")}</button>
      <button type="button" onClick={() => pick(shiftIsoDate(1))}>{tr("todos.tomorrow")}</button>
      <button type="button" onClick={() => pick(shiftIsoDate(WEEK_DAYS))}>{tr("todos.plus7Days")}</button>
      <input type="date" value={todo.dueDate || ""} onChange={(event) => pick(event.target.value || null)} disabled={busy === todo.id} aria-label={tr("todos.dueDate")} />
      {todo.dueDate && <button type="button" className="is-icon" onClick={() => pick(null)} disabled={busy === todo.id} title={tr("todos.clearDate")} aria-label={tr("todos.clearDate")}><AppIcon name="close" size={13} /></button>}
    </div>
  );
}

/** `state`: see boardLists(). `status` is the column that shows the card. */
export function TodoBoardCard({
  todo,
  state,
  isLanding,
  status,
  columns,
  folders,
  hierarchicalFolders,
  openFolder,
  readOnly,
  hintId,
  board,
  busy,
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
}) {
  const activeColumns = columns.filter((item) => item.enabled !== false);
  const column = columns.find((item) => item.id === status) || columns[0];
  const activeIndex = activeColumns.findIndex((item) => item.id === status);
  const neighbours = activeIndex < 0 ? [] : [activeColumns[activeIndex - 1], activeColumns[activeIndex + 1]].filter(Boolean);
  const isDone = column?.kind === "done";
  const isOverdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
  const folder = openFolder === "all" ? folders.find((item) => item.id === (todo.folderId || ROOT_FOLDER)) : null;
  const git = useTaskGit(todo);
  const isWorking = !isDone && session?.agentStatus?.state === "working";
  const hasAgent = Boolean(todo.sessionId || todo.sessionName || todo.takenBy);
  const commentCount = todo.comments?.length || 0;
  const doneColumn = activeColumns.find((item) => item.kind === "done") || columns.find((item) => item.kind === "done");
  const openColumn = activeColumns.find((item) => item.kind !== "done" && item.kind !== "review") || activeColumns[0];
  const finishTarget = isDone ? openColumn : doneColumn;
  const finishLabel = isDone ? tr("common.reopen") : tr("common.finish");
  const finish = () => onUpdate(todo, { status: finishTarget.id });
  const isPointerSource = state === "source" || state === "gone";
  const className = ["todo-board-card", isDone && "completed", readOnly && "is-readonly", isWorking && "agent-working", isPointerSource && "dragging", state === "lifted" && "is-lifted", isLanding && "is-landing"].filter(Boolean).join(" ");

  const onKeyDown = (event) => {
    if (event.target !== event.currentTarget) {
      // Enter and Escape leave the title: focus goes back to its card.
      if (event.target.matches(".todo-text-input") && (event.key === "Enter" || event.key === "Escape")) event.currentTarget.focus();
      return;
    }
    if (!readOnly && event.key === "Enter" && state === "card") {
      event.preventDefault();
      event.currentTarget.querySelector(".todo-text-input")?.focus();
      return;
    }
    if (!readOnly || event.key.startsWith("Arrow")) board.onKeyDown(event, todo, status);
  };

  return (
    <SwipeRow
      className={`todo-board-swipe${state === "gone" ? " is-gone" : ""}`}
      data-flip={isPointerSource || isLanding ? undefined : todo.id}
      disabled={readOnly}
      leading={finishTarget && { label: finishLabel, icon: isDone ? "refresh" : "check", tone: "success", onAction: finish }}
      trailing={{ label: tr("common.delete"), icon: "trash", tone: "danger", dismiss: true, onAction: () => onSwipeRemove(todo) }}
    >
      <div
        data-todo-id={todo.id}
        data-todo-ref={todoRef(todo.id)}
        className={className}
        tabIndex={0}
        role="group"
        aria-label={todo.text}
        aria-describedby={readOnly ? undefined : hintId}
        onPointerDownCapture={readOnly ? undefined : (event) => board.onPointerDown(event, todo, status)}
        onContextMenu={board.onContextMenu}
        onKeyDown={onKeyDown}
      >
        <div className="task-card-head">
          <PriorityButton todo={todo} readOnly={readOnly} onCycle={onCyclePriority} />
          <TaskKeyPill todo={todo} fallback={todoRef(todo.id)} onCopy={writeClipboard} />
          {!readOnly && (
            <span className="task-card-actions">
              {finishTarget && <button type="button" className="task-card-finish" onClick={finish} disabled={busy === todo.id} title={finishLabel} aria-label={finishLabel}><AppIcon name={isDone ? "refresh" : "check"} size={14} /></button>}
              <TodoMenu todo={todo} isDone={isDone} columns={columns} hierarchicalFolders={hierarchicalFolders} busy={busy} setDatePanel={setDatePanel} onToggleComments={onToggleComments} onStartAgent={onStartAgent} onUpdate={onUpdate} onRemove={onRemove}>
                {neighbours.map((item) => <MenuButton key={item.id} onClick={() => onUpdate(todo, { status: item.id })}>{tr("todos.move2")} {tr(item.name)}</MenuButton>)}
                {(overflows || expanded) && <MenuButton onClick={() => onToggleExpand(todo.id)}>{expanded ? tr("todos.collapseText") : tr("todos.expandText")}</MenuButton>}
              </TodoMenu>
            </span>
          )}
          <CardAssignee todo={todo} />
        </div>

        <div className="todo-card-text">
          <TodoInlineText text={todo.text} expanded={expanded} onOverflow={(value) => onNoteOverflow(todo.id, value)} onSave={(text) => onUpdate(todo, { text })} disabled={readOnly} />
        </div>

        <TaskGitStrip todo={todo} git={git} detail={gitDetail} />

        <div className="task-card-tags">
          <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} withAgent={false} withGit={false} />
          {folder && <span className="todo-pill-badge task-card-folder" title={`${tr("common.folder")}: ${folder.name}`}><span>{tr(folder.name)}</span></span>}
        </div>

        {hasAgent && <TaskAgentLine todo={todo} session={session} onOpenAgent={onOpenAgent} />}

        <div className="task-card-facts">
          {todo.dueDate && (
            <button type="button" className={isOverdue ? "is-overdue" : ""} disabled={readOnly || busy === todo.id} aria-expanded={datePanel === todo.id} onClick={() => setDatePanel((current) => (current === todo.id ? null : todo.id))} title={tr("todos.dueDate2", todo.dueDate)}>
              <AppIcon name="calendar" size={13} /><span>{shortDate(todo.dueDate)}</span>
            </button>
          )}
          {commentCount > 0 && (
            <button type="button" aria-expanded={commentsOpen} onClick={() => { onToggleComments(todo.id); if (todo.unread) onMarkSeen(todo.id); }} title={`${tr("todos.comments")}${commentCount})`}>
              <AppIcon name="chat" size={13} /><span>{commentCount}</span>
            </button>
          )}
          {todo.unread > 0 && (
            <button type="button" className="is-unread" onClick={() => onMarkSeen(todo.id)} title={trCount(todo.unread, "todos.unread", "todos.unreadPlural")} aria-label={trCount(todo.unread, "todos.unread", "todos.unreadPlural")}>
              <i aria-hidden="true" /><span>{todo.unread}</span>
            </button>
          )}
        </div>

        <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => doneColumn && onUpdate(todo, { status: doneColumn.id })} onDismiss={() => onUpdate(todo, { proposal: null })} />

        {datePanel === todo.id && <DatePanel todo={todo} busy={busy} onUpdate={onUpdate} onClose={() => setDatePanel(null)} />}

        {commentsOpen && (
          <div className="task-card-comments" data-no-drag="">
            <TodoCommentsPanel todo={todo} draft={commentDraft} onDraftChange={onCommentDraftChange} onAddComment={onAddComment} onRemoveComment={onRemoveComment} busy={busy} />
          </div>
        )}
      </div>
    </SwipeRow>
  );
}
