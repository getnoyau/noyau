// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trCount } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { totalTodoUnread } from "../../../../../packages/shared/todo-unread.js";
import { ProjectImage } from "../../app/project-icons.jsx";
import { ROOT_FOLDER, countOpenTodos, localIsoDate, statusOf } from "./todo-helpers.js";

export function TodoFolderGrid({
  sections,
  projects,
  openCount,
  reviewCount,
  doneCount,
  globalUnread,
  busy,
  error,
  onSelectFolder,
  onCreateSubFolder,
  onDeleteFolder,
}) {
  return (
    <section className="todo-folder-grid">
      <button className="panel todo-folder-card all-tasks" onClick={() => onSelectFolder("all")}>
        <span className="todo-folder-name">
          {" "}<span className="todo-folder-label">{tr("common.allTasks")}</span>
          {globalUnread > 0 && <b className="todo-unread-badge" title={trCount(globalUnread, "common.unreadChange", "common.unreadChanges")}>{globalUnread}</b>}
        </span>
        <span className="todo-folder-meta">
          {openCount}{" "}{tr("common.do2")}
          {reviewCount > 0 ? tr("todos.check", reviewCount) : ""}
          {doneCount > 0 ? trCount(doneCount, "todos.done", "todos.donePlural") : ""}
        </span>
      </button>
      {sections.map(({ folder, subFolders, items }) => {
        const folderTodos = items.filter((todo) => statusOf(todo) === "todo");
        const folderReviews = items.filter((todo) => todo.status === "review");
        const folderDone = items.filter((todo) => todo.status === "done" || todo.completed);
        const late = folderTodos.filter((todo) => todo.dueDate && todo.dueDate < localIsoDate()).length;
        const folderUnread = totalTodoUnread(items);
        const projectLogoUrl = folder.projectId ? projects.find((project) => project.id === folder.projectId)?.logoUrl : null;
        return (
          <div className="panel todo-folder-card" key={folder.id} onClick={() => onSelectFolder(folder.id)}>
            {folder.id !== ROOT_FOLDER && folder.ownerProfileId === undefined && (
              <button
                type="button"
                className="todo-folder-delete"
                onClick={(event) => { event.stopPropagation(); onDeleteFolder({ ...folder, count: items.length }); }}
                disabled={busy === folder.id}
                title={tr("todos.deleteList2", folder.name)}
                aria-label={tr("todos.deleteList3", folder.name)}
              >
                <AppIcon name="trash" size={16} />
              </button>
            )}
            <span className="todo-folder-name">
              {projectLogoUrl && <ProjectImage src={projectLogoUrl} alt="" className="todo-card-project-logo" />}
              <button type="button" className="todo-folder-label todo-folder-open-btn" onClick={(event) => { event.stopPropagation(); onSelectFolder(folder.id); }}>
                {folder.name || tr("common.folder")}
              </button>
              {folderUnread > 0 && <b className="todo-unread-badge" title={trCount(folderUnread, "common.unreadChange", "common.unreadChanges")}>{folderUnread}</b>}
            </span>
            <span className="todo-folder-meta">
              {folderTodos.length ? tr("todos.do", folderTodos.length) : tr("todos.0Do")}
              {folderReviews.length ? tr("todos.check", folderReviews.length) : ""}
              {folderDone.length ? trCount(folderDone.length, "todos.done", "todos.donePlural") : ""}
              {late ? ` · ${tr("todos.overdueCount", late)}` : ""}
            </span>
            {(folder.projectId || folder.ownerProfileId || folder.sharing) && (
              <span className="todo-folder-badges">
                {folder.projectId && <b className="todo-folder-tag">{tr("todos.project2")}</b>}
                {!folder.ownerProfileId && folder.sharing && <b className="shared-chip own" title={tr("todos.sharedOtherUsers")}>⇄ {tr("common.sharedFeminine")}</b>}
                {folder.ownerProfileId && <b className="shared-chip">⇄ {folder.ownerName}</b>}
              </span>
            )}
            {folder.projectId && (
              <div className="todo-folder-subpills" onClick={(event) => { if (event.target.closest("button")) event.stopPropagation(); }}>
                {subFolders.map((sub) => {
                  const count = countOpenTodos(items.filter((todo) => todo.folderId === sub.id));
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="todo-folder-subpill"
                      onClick={() => onSelectFolder(folder.id, sub.id)}
                      title={tr("todos.openSubfolder", sub.name)}
                    >
                      {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="todo-folder-subpill add"
                  onClick={() => onCreateSubFolder(folder)}
                  title={tr("todos.addSubfolder", folder.name)}
                >
                  {tr("todos.subfolder")}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {!sections.length && !error && <p className="finance-empty">{tr("todos.noTasksObsidianListEmpty")}</p>}
    </section>
  );
}
