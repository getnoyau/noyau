// SPDX-License-Identifier: AGPL-3.0-only
// Bars around the task rows: status tabs, bulk actions, the "new task" row and the pages.
import React, { useEffect, useRef, useState } from "react";
import { tr, trCount } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { assigneeChoices } from "../../assignees.jsx";
import { MenuSelect } from "../../shell/menu-select.jsx";
import { Button } from "../../ui/button.jsx";
import { IconButton } from "../../ui/icon-button.jsx";
import { RollingNumber } from "../../ui/rolling-number.jsx";
import { ScrollArrows, useScrollEdges } from "../../ui/scroll-edges.jsx";
import { AssigneeAvatar, StatusDot, priorityOptions } from "./todo-table-row.jsx";
import { prefersReducedMotion } from "./use-table-motion.js";
import { OPEN_TAB, PAGE_SIZE, filterByTab, pageButtons } from "./todo-table-model.js";

// Each status tab is also where a carried row is dropped.
export function StatusTabs({ items, tab, columns, onTab }) {
  const tabs = [{ id: OPEN_TAB, name: tr("todos.openTasks") }, ...columns.filter((column) => column.enabled !== false)];
  const [strip, edges, stripNode] = useScrollEdges();
  // A tab opened from a link, or half hidden on a phone, comes fully into view.
  useEffect(() => {
    const active = stripNode?.querySelector('[aria-pressed="true"]');
    if (active) stripNode.scrollTo({ left: active.offsetLeft - (stripNode.clientWidth - active.offsetWidth) / 2, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [stripNode, tab]);
  return (
    <>
    <div ref={strip} className="todo-table-tabs ny-scroll-fade" role="group" aria-label={tr("todos.taskColumns")}>
      {tabs.map((column) => (
        <button
          key={column.id}
          type="button"
          className="todo-table-tab"
          aria-pressed={tab === column.id}
          data-drop-status={column.id === OPEN_TAB ? undefined : column.id}
          data-drop-label={column.name}
          onClick={() => onTab(column.id)}
        >
          {column.id !== OPEN_TAB && <StatusDot kind={column.kind || "custom"} />}
          <span>{column.name}</span>
          <RollingNumber value={filterByTab(items, column.id, columns).length} />
        </button>
      ))}
    </div>
    <ScrollArrows target={stripNode} edges={edges} />
    </>
  );
}

// Menu that runs an action on the selection: its button always shows the action, never a value.
function BulkMenu({ label, options, disabled, onPick }) {
  return <MenuSelect className="todo-table-bulk-menu" label={tr("todos.bulkActions")} value={null} options={options} trigger={label} disabled={disabled} onChange={onPick} />;
}

export function BulkBar({ count, matchCount, columns, folders, isBusy, onClear, onSelectAll, onUpdate, onDelete }) {
  const [isConfirming, setIsConfirming] = useState(false);
  const confirmRef = useRef(null);
  const [strip] = useScrollEdges();
  useEffect(() => { if (isConfirming) confirmRef.current?.focus(); }, [isConfirming]);
  if (isConfirming) {
    return (
      <div className="todo-table-bulk" role="group" aria-label={tr("todos.bulkActions")} onKeyDown={(event) => { if (event.key === "Escape") setIsConfirming(false); }}>
        <span className="todo-table-bulk-question">{trCount(count, "todos.confirmDeleteSelected", "todos.confirmDeleteSelectedPlural")}</span>
        <Button size="sm" variant="ghost" onClick={() => setIsConfirming(false)}>{tr("common.cancel")}</Button>
        <Button ref={confirmRef} size="sm" variant="danger" onClick={onDelete}>{tr("common.delete")}</Button>
      </div>
    );
  }
  const choices = assigneeChoices();
  return (
    <div ref={strip} className="todo-table-bulk ny-scroll-fade" role="group" aria-label={tr("todos.bulkActions")}>
      <span className="todo-table-bulk-count"><RollingNumber value={count} /> {tr("todos.selectedCount")}</span>
      <Button size="sm" variant="ghost" onClick={onClear}>{tr("common.clear")}</Button>
      {matchCount > count && <Button size="sm" variant="ghost" onClick={onSelectAll}>{tr("todos.selectAllCount", matchCount)}</Button>}
      <span className="todo-table-spacer" />
      <BulkMenu label={tr("todos.status")} disabled={isBusy} options={columns.filter((column) => column.enabled !== false).map((column) => ({ value: column.id, label: column.name }))} onPick={(status) => onUpdate({ status }, columns.find((column) => column.id === status)?.name)} />
      <BulkMenu label={tr("todos.priority")} disabled={isBusy} options={priorityOptions()} onPick={(priority) => onUpdate({ priority }, priorityOptions().find((option) => option.value === priority)?.label)} />
      {choices.length > 1 && <BulkMenu label={tr("todos.assign")} disabled={isBusy} options={choices} onPick={(assignee) => onUpdate({ assignee, shared: assignee === "all" }, choices.find((choice) => choice.value === assignee)?.label)} />}
      {folders.length > 1 && <BulkMenu label={tr("todos.move")} disabled={isBusy} options={folders.map((folder) => ({ value: folder.id, label: folder.name }))} onPick={(folderId) => onUpdate({ folderId }, folders.find((folder) => folder.id === folderId)?.name)} />}
      <Button size="sm" variant="danger" icon={<AppIcon name="trash" size={14} />} disabled={isBusy} onClick={() => setIsConfirming(true)}>{tr("common.delete")}</Button>
    </div>
  );
}

// First line of the table while adding: Enter creates and stays open for the next task, Escape closes.
export function DraftRow({ assignee, onAssignee, isBusy, onCreate, onClose }) {
  const [text, setText] = useState("");
  const input = useRef(null);
  const choices = assigneeChoices();
  const submit = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || isBusy) return;
    if (await onCreate(value)) setText("");
    input.current?.focus();
  };
  return (
    <form className="todo-table-draft" onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) onClose(); }}>
      {choices.length > 0 && <MenuSelect className="todo-table-assignee" label={tr("common.taskAssignment")} value={assignee} options={choices} trigger={<AssigneeAvatar id={assignee} />} onChange={onAssignee} />}
      <input ref={input} className="todo-table-draft-input" value={text} autoFocus maxLength={300} placeholder={tr("todos.newTaskTitle")} aria-label={tr("todos.newTaskTitle")} onChange={(event) => setText(event.target.value)} />
      <Button size="sm" variant="ghost" onClick={onClose}>{tr("common.cancel")}</Button>
      <Button size="sm" variant="primary" type="submit" busy={isBusy}>{tr("common.add")}</Button>
    </form>
  );
}

export function TablePages({ page, pageCount, total, onPage }) {
  const first = page * PAGE_SIZE + 1;
  return (
    <footer className="todo-table-foot">
      <span>{tr("todos.showingRange", first, Math.min(total, first + PAGE_SIZE - 1), total)}</span>
      {pageCount > 1 && (
        <nav className="todo-table-pages" aria-label={tr("todos.pages")}>
          <IconButton size="sm" label={tr("todos.previousPage")} disabled={page === 0} onClick={() => onPage(page - 1)}><AppIcon name="chevron-left" size={14} /></IconButton>
          {pageButtons(page, pageCount).map((index, position) => (index === null
            ? <span key={`gap-${position}`} className="todo-table-gap" aria-hidden="true">…</span>
            : <button key={index} type="button" className="todo-table-page" aria-current={index === page ? "page" : undefined} aria-label={tr("todos.pageNumber", index + 1)} onClick={() => onPage(index)}>{index + 1}</button>
          ))}
          <IconButton size="sm" label={tr("todos.nextPage")} disabled={page === pageCount - 1} onClick={() => onPage(page + 1)}><AppIcon name="chevron" size={14} /></IconButton>
        </nav>
      )}
    </footer>
  );
}
