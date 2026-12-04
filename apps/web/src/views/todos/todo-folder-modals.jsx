// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr, trCount } from "../../i18n.js";
import { Modal } from "../../ui/modal.jsx";

export function FolderCreateModal({ parentFolder, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onCreated({
        name: trimmed,
        parentId: parentFolder ? parentFolder.id : null,
        projectId: parentFolder ? (parentFolder.projectId || null) : null,
      });
      onClose();
    } catch {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      as="form"
      onSubmit={submit}
      className="todo-folder-modal"
      dismissible={!busy}
      dirty={Boolean(name.trim())}
      title={parentFolder ? tr("todos.subfolder2", parentFolder.name) : tr("common.newFolder")}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true, disabled: busy },
        { key: "ok", type: "submit", variant: "primary", disabled: busy || !name.trim(), busy, label: busy ? tr("common.creating") : parentFolder ? tr("todos.createSubfolder") : tr("todos.createFolder") },
      ]}
    >
      <label htmlFor="folder-name-input">{tr("common.name")}{" "}{parentFolder ? tr("todos.subfolder3") : tr("todos.folder2")}</label>
      <input
        id="folder-name-input"
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={parentFolder ? tr("todos.eGDevelopmentDesignIdeas") : tr("todos.eGProjectsPersonal")}
        maxLength={100}
      />
    </Modal>
  );
}

// Deleting a task list sends its tasks back to "No folder".
export function TodoFolderDeleteModal({ folder, busy, onCancel, onConfirm }) {
  return (
    <Modal
      onClose={onCancel}
      size="sm"
      className="todo-delete-modal"
      icon="trash"
      tone="danger"
      title={tr("todos.deleteList2", folder.name)}
      dismissible={!busy}
      actions={[
        { key: "cancel", label: tr("common.cancel"), onClick: onCancel, disabled: busy },
        { key: "ok", label: busy ? tr("common.deleting") : tr("todos.deleteList"), variant: "danger", busy, disabled: busy, onClick: onConfirm },
      ]}
    >
      <p className="todo-delete-modal__body">
        {folder.count
          ? trCount(folder.count, "todos.taskListGoesBackNo", "todos.tasksListGoBackNo")
          : tr("todos.listEmpty")}
        {folder.projectId ? tr("todos.listLinkedProjectWillReappear") : ""}
      </p>
    </Modal>
  );
}
