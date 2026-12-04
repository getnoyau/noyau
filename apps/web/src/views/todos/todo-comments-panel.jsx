// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { CommentAvatar, formatCommentDate, isCommentByAgent } from "../../app/comments.jsx";

export function TodoCommentsPanel({ todo, draft, onDraftChange, onAddComment, onRemoveComment, busy }) {
  const commentsCount = todo.comments?.length || 0;
  return (
    <div className="todo-comments-panel">
      <div className="todo-comments-header">
        <strong>{tr("todos.comments")}{commentsCount})</strong>
        <small>{tr("todos.unlimitedDiscussionsNotes")}</small>
      </div>
      <div className="todo-comments-list">
        {todo.comments && todo.comments.map((comment) => {
          const isAgent = isCommentByAgent(comment);
          const authorText = comment.author
            ? (isAgent ? (comment.author.startsWith("IA ·") ? comment.author : `IA · ${comment.author}`) : comment.author)
            : (isAgent ? "IA" : tr("common.you"));
          return (
            <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={comment.id}>
              <div className="todo-comment-meta">
                <CommentAvatar comment={comment} isAgent={isAgent} />
                <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                  {authorText}
                </strong>
                <span className="todo-comment-time">{formatCommentDate(comment.createdAt)}</span>
                <button
                  className="todo-comment-delete"
                  onClick={() => onRemoveComment(todo, comment.id)}
                  disabled={busy === `comment-del:${comment.id}`}
                  title={tr("todos.deleteComment")}
                >×</button>
              </div>
              <p className="todo-comment-text">{comment.text}</p>
            </div>
          );
        })}
        {(!todo.comments || !todo.comments.length) && (
          <p className="todo-comments-empty">{tr("common.noCommentsYet")}</p>
        )}
      </div>
      <form className="todo-comment-form" onSubmit={(event) => onAddComment(todo, event)}>
        <input
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder={tr("todos.addCommentNote")}
          maxLength="2000"
        />
        <button className="primary" disabled={busy === `comment:${todo.id}` || !draft.trim()}>
          {busy === `comment:${todo.id}` ? "…" : tr("common.comment")}
        </button>
      </form>
    </div>
  );
}
