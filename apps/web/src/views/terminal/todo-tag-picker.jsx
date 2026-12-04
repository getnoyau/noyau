// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../../i18n.js";
import { todoRef } from "../../todo-refs.js";
import { Modal } from "../../ui/modal.jsx";
import { api } from "../../app/api.js";
import { formatCommentDate } from "../../app/comments.jsx";

// Task picker for the conversation: project tasks first, open before done, most recently active first.
export function TodoTagPicker({ onPick, onClose, projectId = null, projectName = null }) {
  const [todos, setTodos] = useState([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [scope, setScope] = useState(projectId ? "project" : "all");

  useEffect(() => {
    api("/api/todos")
      .then((result) => {
        const folderIds = new Set((result.folders || []).filter((folder) => projectId && folder.projectId === projectId).map((folder) => folder.id));
        const ranked = [...(result.todos || [])]
          .map((todo) => ({ ...todo, inProject: folderIds.has(todo.folderId) }))
          .sort((a, b) => {
            if (a.inProject !== b.inProject) return a.inProject ? -1 : 1;
            const done = (todo) => (todo.status === "done" ? 1 : 0);
            if (done(a) !== done(b)) return done(a) - done(b);
            return String(b.activityAt || "").localeCompare(String(a.activityAt || ""));
          });
        setTodos(ranked);
      })
      .catch((reason) => setError(reason.message));
  }, [projectId]);

  const needle = query.trim().toLowerCase().replace(/^\*/, "");
  const matches = todos
    .filter((todo) => scope !== "project" || todo.inProject)
    .filter((todo) => !needle || todo.text.toLowerCase().includes(needle) || todoRef(todo.id).toLowerCase().includes(needle))
    .slice(0, 40);

  return (
    <Modal onClose={onClose} size="md" phone="full" className="todo-picker" title={tr("common.tagTask")}>
      <input
        autoFocus
        className="todo-picker-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={tr("terminal.searchTaskReferenceA1b2")}
      />
      {projectId && (
        <div className="todo-picker-scope">
          <button className={scope === "project" ? "active" : ""} onClick={() => setScope("project")}>{projectName || tr("common.project2")}</button>
          <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>{tr("common.allTasks")}</button>
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="todo-picker-list">
        {matches.map((todo) => (
          <button className="todo-picker-row" key={todo.id} onClick={() => onPick(todo)}>
            <b>{todoRef(todo.id)}</b>
            <span>
              <strong>{todo.text}</strong>
              <small>
                {todo.status === "done" ? tr("common.done") : todo.status === "review" ? tr("common.reviewTest") : tr("common.do")} · {todo.comments?.length || 0} {tr((todo.comments?.length || 0) > 1 ? "comments" : "comment")}
                {todo.activityAt ? ` · ${formatCommentDate(todo.activityAt)}` : ""}
              </small>
            </span>
          </button>
        ))}
        {!matches.length && <p className="todo-column-empty">{tr("terminal.noTasksFound")}</p>}
      </div>
    </Modal>
  );
}
