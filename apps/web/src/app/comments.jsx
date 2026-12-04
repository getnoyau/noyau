// SPDX-License-Identifier: AGPL-3.0-only
import { profileAvatarUrl, resolveAssignee } from "../assignees.jsx";
import { AvatarFace } from "../user-avatar.jsx";
import { tr, LOCALE } from "../i18n.js";

// A person's comment shows their photo when their account has one; agents and older comments keep the text badge.
export function CommentAvatar({ comment, isAgent }) {
  const url = isAgent ? null : profileAvatarUrl({ id: comment.authorId, name: comment.author });
  return <span className={`todo-comment-avatar ${isAgent ? "agent" : "user"}${url ? " has-photo" : ""}`}>
    {url ? <AvatarFace url={url} name={comment.author} size={64} fallback={tr("common.profile")} /> : isAgent ? tr("common.agent") : tr("common.profile")}
  </span>;
}

export function formatCommentDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function isCommentByAgent(comment) {
  if (!comment) return false;
  if (comment.kind === "agent" || comment.authorKind === "agent") return true;
  if (comment.kind === "user" || comment.authorKind === "user") return false;
  const author = String(comment.author || "").toLowerCase();
  if (["antigravity", "codex", "claude", "laptop", "noyau", "agent"].includes(author)) {
    if (/demandé à nouveau/i.test(comment.text)) return false;
    return true;
  }
  return false;
}

export const getTodoAssignee = resolveAssignee;
