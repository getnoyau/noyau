// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { totalTodoUnread, countedTodoUnread } from "../../../../../packages/shared/todo-unread.js";
import { countOpenTodos } from "./todo-helpers.js";

export function TodoSubfolderBar({
  active,
  subFolderFilter,
  readOnlyFolder,
  busy,
  onSelectSubFolder,
  onMarkSeen,
  onBoardDragOver,
  onFolderDrop,
  onRenameFolder,
  onDeleteFolder,
  onCreateSubFolder,
}) {
  const allItems = active.rawItems || active.items;
  const unreadTotal = totalTodoUnread(allItems);
  return (
    <div className="todo-subfolder-bar" role="group" aria-label={tr("todos.subfolders")}>
      <button type="button" className={`todo-subfolder-tab ${subFolderFilter === "all" ? "active" : ""}`} aria-pressed={subFolderFilter === "all"} onClick={() => onSelectSubFolder("all")}>
        {" "}{tr("common.allEverything")}<span className="todo-subfolder-all-name">{active.folder.name}</span> ({countOpenTodos(allItems)})
      </button>
      <div className={`todo-subfolder-tab-group ${subFolderFilter === "__unread__" ? "active" : ""}`}>
        <button type="button" className="todo-subfolder-tab" aria-pressed={subFolderFilter === "__unread__"} onClick={() => onSelectSubFolder("__unread__")}>
          {tr("common.unread")} ({unreadTotal})
        </button>
        <button
          type="button"
          className="todo-subfolder-read-btn"
          disabled={!unreadTotal}
          aria-label={tr("common.markAllRead")}
          title={tr("common.markAllRead")}
          onClick={() => onMarkSeen(allItems.filter((todo) => countedTodoUnread(todo) > 0).map((todo) => todo.id))}
        >
          <AppIcon name="task" size={15} />
        </button>
      </div>
      <button
        type="button"
        className={`todo-subfolder-tab ${subFolderFilter === active.folder.id ? "active" : ""}`}
        data-drop-folder={active.folder.id}
        onDragOver={onBoardDragOver}
        onDrop={(event) => onFolderDrop(event, active.folder.id)}
        onClick={() => onSelectSubFolder(active.folder.id)}
      >
        {tr("todos.noSubfolder")}
      </button>
      {active.subFolders.map((sub) => {
        const count = countOpenTodos(allItems.filter((todo) => todo.folderId === sub.id));
        return (
          <div key={sub.id} className={`todo-subfolder-tab-group ${subFolderFilter === sub.id ? "active" : ""}`}>
            <button
              type="button"
              className="todo-subfolder-tab"
              data-drop-folder={sub.id}
              onDragOver={onBoardDragOver}
              onDrop={(event) => onFolderDrop(event, sub.id)}
              aria-pressed={subFolderFilter === sub.id}
              onClick={() => onSelectSubFolder(sub.id)}
            >
              {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
            </button>
            {!readOnlyFolder && (
              <>
                <button type="button" className="todo-subfolder-edit-btn" onClick={(event) => { event.stopPropagation(); onRenameFolder(sub); }} title={`${tr("common.rename")} ${sub.name}`} aria-label={`${tr("common.rename")} ${sub.name}`}>✎</button>
                <button type="button" className="todo-subfolder-del-btn" onClick={(event) => { event.stopPropagation(); onDeleteFolder({ ...sub, count }); }} title={`${tr("common.delete")} ${sub.name}`} aria-label={`${tr("common.delete")} ${sub.name}`}>×</button>
              </>
            )}
          </div>
        );
      })}
      {!readOnlyFolder && (
        <button type="button" className="todo-subfolder-add-btn" onClick={() => onCreateSubFolder(active.folder)} disabled={busy === "folder"} title={`Créer un sous-dossier dans ${active.folder.name}`}>
          {tr("todos.subfolder4")}
        </button>
      )}
    </div>
  );
}
