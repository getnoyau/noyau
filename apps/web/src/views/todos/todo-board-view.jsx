// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect } from "react";
import { tr, trCount, trPlural } from "../../i18n.js";
import { RollingNumber } from "../../ui/rolling-number.jsx";
import { BoardFlip } from "./board-flip.jsx";
import { boardLists, listsSignature } from "./board-preview.js";
import { countOpenTodos } from "./todo-helpers.js";
import { TodoBoardCard } from "./todo-board-card.jsx";
import { CollapsedColumn, TodoBoardColumn } from "./todo-board-column.jsx";
import { useBoardDrag } from "./use-board-drag.js";
import "./todo-board.css";

const HINT_ID = "task-board-hint";

export function TodoBoardView({
  folder,
  items,
  columns,
  folders,
  hierarchicalFolders,
  openFolder,
  boardUnread,
  selectedMobileColumn,
  mobileBoard,
  collapsedColumns,
  renamingColumn,
  setRenamingColumn,
  addingInColumn,
  setAddingInColumn,
  columnText,
  setColumnText,
  readOnlyFolder,
  busy,
  inColumn,
  visibleSlice,
  showMoreButton,
  todoReadOnly,
  onMarkSeen,
  onAddColumn,
  onSelectMobileColumn,
  onToggleColumn,
  onRenameColumn,
  onToggleColumnEnabled,
  onShiftColumn,
  onRemoveColumn,
  onAddWithStatus,
  onMove,
  cardProps,
}) {
  const board = useBoardDrag({ items, columns, inColumn, onMove });
  const { drag, landing, message } = board;
  const lists = boardLists({ items, columns, inColumn, drag });
  const keyboardOver = drag?.mode === "keyboard" ? drag.over : null;
  const isCollapsed = (column) => Boolean(collapsedColumns[column.id]) && keyboardOver !== column.id && !(mobileBoard && selectedMobileColumn === column.id);

  // One column at a time on a phone: show the one a keyboard move reaches.
  useEffect(() => { if (mobileBoard && keyboardOver) onSelectMobileColumn(keyboardOver); }, [mobileBoard, keyboardOver]);

  const renderCards = (column) => {
    const key = `${folder.id}:${column.id}`;
    const { entries } = lists.get(column.id);
    if (!entries.length) return addingInColumn === column.id ? null : <p className="task-column-empty">{tr("todos.noTasks")}</p>;
    return (
      <>
        {visibleSlice(key, entries).map(({ id, todo, state }) => (state === "slot"
          ? <div key="slot" className="task-drop-slot" style={{ height: drag.height }} />
          : (
            <TodoBoardCard
              key={id}
              todo={todo}
              state={state}
              isLanding={landing === id}
              status={column.id}
              columns={columns}
              folders={folders}
              hierarchicalFolders={hierarchicalFolders}
              openFolder={openFolder}
              readOnly={todoReadOnly(todo)}
              hintId={HINT_ID}
              board={board}
              {...cardProps(todo)}
            />
          )))}
        {showMoreButton(key, entries)}
      </>
    );
  };

  return (
    <div className="todo-board-wrap">
      <div className="todo-board-toolbar">
        <small>
          {columns.length} {trPlural(columns.length, "todos.zone", "todos.zones")} · {trCount(countOpenTodos(items), "todos.taskProgress", "todos.tasksProgress")}
          {boardUnread > 0 && <b className="todo-unread-inline"> · {trCount(boardUnread, "todos.unread", "todos.unreadPlural")}</b>}
        </small>
        {boardUnread > 0 && <button type="button" className="todo-mark-seen-btn" onClick={() => onMarkSeen(items.filter((todo) => todo.unread).map((todo) => todo.id))} title={tr("todos.markAllUpdatesRead")}>{tr("todos.allRead")}</button>}
        <button type="button" className="todo-add-column-btn" onClick={onAddColumn} disabled={busy === "column"} title={tr("todos.addColumn")} aria-label={tr("todos.addColumn")}>{tr("todos.zone2")}</button>
      </div>

      <nav className="todo-mobile-zones" aria-label={tr("todos.taskColumns")}>
        {columns.map((column) => (
          <button
            type="button"
            key={column.id}
            data-drop-status={column.id}
            aria-pressed={selectedMobileColumn === column.id}
            onClick={() => {
              onSelectMobileColumn(column.id);
              if (collapsedColumns[column.id]) onToggleColumn(column);
            }}
          >
            <span>{tr(column.name)}</span>
            <b><RollingNumber value={lists.get(column.id).count} /></b>
          </button>
        ))}
      </nav>

      <p id={HINT_ID} className="ny-sr-only">{tr("board.moveHint")}</p>
      <p className="ny-sr-only" role="status" aria-live="assertive">{message}</p>

      <BoardFlip key={folder.id} className="todo-board" signature={listsSignature(lists)} data-dragging={drag?.mode}>
        {columns.map((column, index) => {
          const shared = { column, count: lists.get(column.id).count, isOver: Boolean(drag) && drag.over === column.id, isMobileSelected: selectedMobileColumn === column.id };
          if (isCollapsed(column)) return <CollapsedColumn key={column.id} {...shared} onExpand={() => onToggleColumn(column)} />;
          return (
            <TodoBoardColumn
              key={column.id}
              {...shared}
              canAdd={column.kind !== "done" && !readOnlyFolder}
              isRenaming={renamingColumn === column.id}
              onRename={onRenameColumn}
              onStopRename={() => setRenamingColumn(null)}
              menu={{
                isFirst: index === 0,
                isLast: index === columns.length - 1,
                onRename: () => setRenamingColumn(column.id),
                onCollapse: () => onToggleColumn(column),
                onToggleEnabled: onToggleColumnEnabled,
                onShift: onShiftColumn,
                onRemove: onRemoveColumn,
              }}
              composer={{
                isOpen: addingInColumn === column.id,
                text: columnText,
                setText: setColumnText,
                onOpen: () => setAddingInColumn(column.id),
                onClose: () => setAddingInColumn(null),
                onSubmit: (event) => onAddWithStatus(event, column.id),
              }}
            >
              {renderCards(column)}
            </TodoBoardColumn>
          );
        })}
      </BoardFlip>
    </div>
  );
}
