// SPDX-License-Identifier: AGPL-3.0-only
import { AssigneeOptions, assigneeClass } from "../assignees.jsx";
import { useState } from "react";
import { todoRef } from "../todo-refs.js";
import { tr } from "../i18n.js";
import { api } from "./api.js";
import { CommentAvatar, formatCommentDate, isCommentByAgent, getTodoAssignee } from "./comments.jsx";

// Vue d'une tache ouverte depuis la conversation, avec retour vers l'agent.
export function TodoDetailOverlay({ todo, onClose, onTag }) {
  const [entry, setEntry] = useState(todo);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addComment(event) {
    event.preventDefault();
    if (!comment.trim()) return;
    setBusy(true);
    try {
      const result = await api(`/api/todos/${encodeURIComponent(entry.id)}/comments`, { method: "POST", body: JSON.stringify({ text: comment }) });
      setEntry(result.todo || entry);
      setComment("");
      setError("");
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="todo-detail-overlay">
      <header>
        <button className="todo-detail-back" onClick={onClose}>{tr("app.backAgent")}</button>
        <b className="todo-ref-pill">{todoRef(entry.id)}</b>
        <select
          className={`todo-assignee-select ${assigneeClass(getTodoAssignee(entry))}`}
          value={getTodoAssignee(entry)}
          onChange={async (e) => {
            const nextVal = e.target.value;
            const isBoth = nextVal === "all" || nextVal === "both";
            try {
              const res = await api(`/api/todos/${encodeURIComponent(entry.id)}`, {
                method: "PATCH",
                body: JSON.stringify({ assignee: nextVal, shared: isBoth }),
              });
              setEntry(res.todo || { ...entry, assignee: nextVal, shared: isBoth });
              window.dispatchEvent(new Event("noyau:todos"));
            } catch {}
          }}
          title={tr("common.changeAssignment")}
          aria-label={tr("common.taskAssignment")}
        >
          <AssigneeOptions />
        </select>
        {onTag && <button className="ghost" onClick={() => { onTag(entry); onClose(); }}>{tr("app.tagConversation")}</button>}
      </header>
      <div className="todo-detail-body">
        <h2>{entry.text}</h2>
        <p className="todo-detail-meta">
          {entry.status === "done" ? tr("common.done") : entry.status === "review" ? tr("common.reviewTest") : tr("common.do")}
          {entry.dueDate ? tr("app.due", entry.dueDate.split("-").reverse().join("/")) : ""}
          {entry.activityAt ? tr("app.lastActivity", formatCommentDate(entry.activityAt)) : ""}
        </p>
        <div className="todo-comments-list">
          {(entry.comments || []).map((item) => {
            const isAgent = isCommentByAgent(item);
            const authorText = item.author
              ? (isAgent ? (item.author.startsWith("IA ·") ? item.author : `IA · ${item.author}`) : item.author)
              : (isAgent ? "IA" : tr("common.you"));
            return (
              <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={item.id}>
                <div className="todo-comment-meta">
                  <CommentAvatar comment={item} isAgent={isAgent} />
                  <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                    {authorText}
                  </strong>
                  <span className="todo-comment-time">{formatCommentDate(item.createdAt)}</span>
                </div>
                <p className="todo-comment-text">{item.text}</p>
              </div>
            );
          })}
          {!(entry.comments || []).length && <p className="todo-comments-empty">{tr("common.noCommentsYet")}</p>}
        </div>
        {error && <p className="form-error">{error}</p>}
        <form className="todo-comment-form" onSubmit={addComment}>
          <input value={comment} onChange={(event) => setComment(event.target.value)} placeholder={tr("app.addComment")} maxLength="2000" />
          <button className="primary" disabled={busy || !comment.trim()}>{busy ? "…" : tr("common.comment")}</button>
        </form>
      </div>
    </div>
  );
}
