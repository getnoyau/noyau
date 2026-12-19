// SPDX-License-Identifier: AGPL-3.0-only
import "./todo-add-bar.css";
import React, { useRef } from "react";
import { tr } from "../../i18n.js";
import { assigneeChoices, assigneeClass, assigneeInitials, assigneeName, hasAssigneeChoices, profileAvatarUrl } from "../../assignees.jsx";
import { AppIcon } from "../../app-icon.jsx";
import { AvatarFace } from "../../user-avatar.jsx";
import { Button } from "../../ui/button.jsx";
import { Select } from "../../ui/select.jsx";

/** The field above a folder's tasks: text, who it is for, Add. */
export function TodoAddBar({ text, setText, placeholder, assignee, onAssign, isBusy, onSubmit }) {
  const field = useRef(null);
  const hasText = Boolean(text.trim());
  // Add stays a normal button: with nothing typed yet, it points at the field.
  const submit = (event) => {
    if (hasText) { onSubmit(event); return; }
    event.preventDefault();
    field.current?.focus();
  };
  const avatar = (
    <span className={`todo-add-avatar ${assigneeClass(assignee)}`} aria-hidden="true">
      {assignee === "all" ? <AppIcon name="people" size={14} /> : <AvatarFace url={profileAvatarUrl({ id: assignee })} name={assigneeName(assignee)} size={64} fallback={assigneeInitials(assignee)} />}
    </span>
  );
  return (
    <form className={`panel todo-add${hasText ? " has-text" : ""}`} onSubmit={submit}>
      <input ref={field} value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} aria-label={placeholder} maxLength="300" />
      {hasAssigneeChoices() && <Select className="todo-add-assignee" value={assignee} options={assigneeChoices()} onChange={onAssign} label={tr("common.taskAssignment")} icon={avatar} />}
      <Button type="submit" variant="primary" className="todo-add-submit" busy={isBusy} icon={<AppIcon name="plus" size={16} />} aria-label={tr("common.add")}>{tr("common.add")}</Button>
    </form>
  );
}
