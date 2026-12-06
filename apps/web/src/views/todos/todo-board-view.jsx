// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trCount, trPlural } from "../../i18n.js";
import { countOpenTodos } from "./todo-helpers.js";
import { TodoBoardCard } from "./todo-board-card.jsx";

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
  onBoardDragOver,
  onBoardDrop,
  cardProps,
}) {
  return (
    <div className="todo-board-wrap">
      <div className="todo-board-toolbar">
        <small>
          {columns.length} {trPlural(columns.length, "todos.zone", "todos.zones")} · {trCount(countOpenTodos(items), "todos.taskProgress", "todos.tasksProgress")}
          {boardUnread > 0 && <b className="todo-unread-inline"> · {trCount(boardUnread, "todos.unread", "todos.unreadPlural")}</b>}
        </small>
        {boardUnread > 0 && (
          <button
            type="button"
            className="todo-mark-seen-btn"
            onClick={() => onMarkSeen(items.filter((todo) => todo.unread).map((todo) => todo.id))}
            title={tr("todos.markAllUpdatesRead")}
          >
            {tr("todos.allRead")}
          </button>
        )}
        <button type="button" className="todo-add-column-btn" onClick={onAddColumn} disabled={busy === "column"} title={tr("todos.addColumn")} aria-label={tr("todos.addColumn")}>
          {tr("todos.zone2")}
        </button>
      </div>

      <nav className="todo-mobile-zones" aria-label={tr("todos.taskColumns")}>
        {columns.map((column) => (
          <button
            type="button"
            key={column.id}
            data-drop-status={column.id}
            onDragOver={onBoardDragOver}
            onDrop={(event) => onBoardDrop(event, column.id)}
            aria-pressed={selectedMobileColumn === column.id}
            onClick={() => {
              onSelectMobileColumn(column.id);
              if (collapsedColumns[column.id]) onToggleColumn(column);
            }}
          >
            <span>{tr(column.name)}</span>
            <b>{inColumn(items, column.id).length}</b>
          </button>
        ))}
      </nav>

      <div className="todo-board">
        {columns.map((column, index) => {
          const columnItems = inColumn(items, column.id);
          const isRenaming = renamingColumn === column.id;
          const isCollapsed = !!collapsedColumns[column.id] && !(mobileBoard && selectedMobileColumn === column.id);
          const isColumnDisabled = column.enabled === false;

          if (isCollapsed) {
            return (
              <button
                key={column.id}
                data-mobile-selected={selectedMobileColumn === column.id}
                data-drop-status={column.id}
                className={`todo-board-column collapsed column-${column.kind} ${isColumnDisabled ? "disabled-zone" : ""}`}
                onClick={() => onToggleColumn(column)}
                onDragOver={onBoardDragOver}
                onDrop={(event) => onBoardDrop(event, column.id)}
                title={tr("todos.expand", column.name, isColumnDisabled ? tr("todos.disabled") : "")}
              >
                <span className="todo-column-count">{columnItems.length}</span>
                <span className="todo-collapsed-title">{tr(column.name)}</span>
                {isColumnDisabled && <span className="todo-column-disabled-badge">{tr("todos.off")}</span>}
                <span className="todo-collapsed-chevron">›</span>
              </button>
            );
          }

          return (
            <div
              className={`todo-board-column column-${column.kind} ${column.kind === "done" ? "muted" : ""} ${isColumnDisabled ? "disabled-zone" : ""}`}
              data-mobile-selected={selectedMobileColumn === column.id}
              data-drop-status={column.id}
              key={column.id}
              onDragOver={onBoardDragOver}
              onDrop={(event) => onBoardDrop(event, column.id)}
            >
              <header className="todo-column-header">
                <div className="todo-column-title">
                  <button className="todo-column-fold" onClick={() => onToggleColumn(column)} title={`Replier ${tr(column.name)}`} aria-label={`Replier ${tr(column.name)}`}>⌄</button>
                  {isRenaming ? (
                    <input
                      autoFocus
                      className="todo-column-rename"
                      defaultValue={tr(column.name)}
                      onBlur={(event) => onRenameColumn(column, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.target.blur();
                        if (event.key === "Escape") setRenamingColumn(null);
                      }}
                      aria-label={tr("todos.renameColumn")}
                    />
                  ) : (
                    <h3 onDoubleClick={() => setRenamingColumn(column.id)} title={tr("todos.doubleClickRename")}>{tr(column.name)}</h3>
                  )}
                  {isColumnDisabled && <span className="todo-column-disabled-badge">{tr("todos.disabledFeminine")}</span>}
                  <span className="todo-column-count">{columnItems.length}</span>
                </div>
                <div className="todo-column-tools">
                  {column.kind !== "done" && !readOnlyFolder && (
                    <button
                      type="button"
                      className="todo-column-add-btn"
                      onClick={() => setAddingInColumn((current) => (current === column.id ? null : column.id))}
                      title={tr("todos.addTask", column.name)}
                      aria-label={tr("todos.add", column.name)}
                    >+</button>
                  )}
                  <details className="todo-column-menu">
                    <summary title={tr("todos.columnOptions")} aria-label={tr("todos.columnOptions")}>⋯</summary>
                    <div className="todo-column-menu-panel">
                      <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setRenamingColumn(column.id); }}>{tr("common.rename")}</button>
                      {column.id !== "todo" && column.id !== "done" && (
                        <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onToggleColumnEnabled(column); }}>
                          {isColumnDisabled ? tr("todos.enableColumn") : tr("todos.disableColumn")}
                        </button>
                      )}
                      <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onShiftColumn(column, -1); }} disabled={index === 0}>{tr("todos.moveLeft")}</button>
                      <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onShiftColumn(column, 1); }} disabled={index === columns.length - 1}>{tr("todos.moveRight")}</button>
                      {column.kind === "custom" && (
                        <button className="danger" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onRemoveColumn(column); }}>
                          {tr("todos.deleteColumn")}
                        </button>
                      )}
                    </div>
                  </details>
                </div>
              </header>

              {addingInColumn === column.id && (
                <form className="todo-board-quick-add" onSubmit={(event) => onAddWithStatus(event, column.id)}>
                  <input
                    autoFocus
                    value={columnText}
                    onChange={(event) => setColumnText(event.target.value)}
                    placeholder={tr("todos.newTask", column.name)}
                    onKeyDown={(event) => { if (event.key === "Escape") setAddingInColumn(null); }}
                  />
                  <div className="quick-add-actions">
                    <button type="submit" className="primary" disabled={!columnText.trim()}>{tr("common.add")}</button>
                    <button type="button" className="ghost" onClick={() => setAddingInColumn(null)}>{tr("common.cancel")}</button>
                  </div>
                </form>
              )}

              <div className="todo-column-cards">
                {visibleSlice(`${folder.id}:${column.id}`, columnItems).map((todo) => (
                  <TodoBoardCard
                    key={todo.id}
                    todo={todo}
                    currentColumn={column.id}
                    columns={columns}
                    folders={folders}
                    hierarchicalFolders={hierarchicalFolders}
                    openFolder={openFolder}
                    readOnly={todoReadOnly(todo)}
                    {...cardProps(todo)}
                  />
                ))}
                {showMoreButton(`${folder.id}:${column.id}`, columnItems)}
                {!columnItems.length && addingInColumn !== column.id && <p className="todo-column-empty">{tr("todos.noTasks")}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
