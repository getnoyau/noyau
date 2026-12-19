// SPDX-License-Identifier: AGPL-3.0-only
import "./todo-table.css";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { todoDropChange } from "../../../../../packages/shared/todo-drop.js";
import { tr, trCount } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { assigneeName } from "../../assignees.jsx";
import { getTodoAssignee } from "../../app/comments.jsx";
import { profileCacheKey } from "../../app/profile.js";
import { todoRef } from "../../todo-refs.js";
import { Button } from "../../ui/button.jsx";
import { Checkbox } from "../../ui/checkbox.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { TextInput } from "../../ui/field.jsx";
import { IconButton } from "../../ui/icon-button.jsx";
import { Select } from "../../ui/select.jsx";
import { ROOT_FOLDER } from "./todo-helpers.js";
import { BulkBar, DraftRow, StatusTabs, TablePages } from "./todo-table-bars.jsx";
import { TodoTableRow } from "./todo-table-row.jsx";
import { DEFAULT_SORT, FIRST_DIRECTION, OPEN_TAB, PAGE_SIZE, columnIdOf, filterByTab, nextSort, searchTodos, sortTodos, toggleSelection } from "./todo-table-model.js";
import { useRowMotion } from "./use-table-motion.js";
import { useTableDrag } from "./use-table-drag.js";

const NOTICE_MS = 5_000;
const SORT_STORAGE_KEY = "todo-table-sort";
const HEADERS = [
  { key: "task", label: () => tr("common.task") },
  { key: "status", label: () => tr("todos.status") },
  { key: "priority", label: () => tr("todos.priority") },
  { key: "due", label: () => tr("todos.due2") },
  { key: "updated", label: () => tr("todos.updated") },
];

function readSort() {
  try {
    const saved = JSON.parse(localStorage.getItem(profileCacheKey(SORT_STORAGE_KEY)));
    return saved && Object.hasOwn(FIRST_DIRECTION, saved.key) && ["asc", "desc"].includes(saved.direction) ? saved : DEFAULT_SORT;
  } catch {
    return DEFAULT_SORT;
  }
}

// The header sticks under the page bar, and under the subfolder tabs when there are some.
function useStickyTop(rootRef) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = document.querySelector(".todos-page .todo-subfolder-bar");
    if (!root || !bar) return undefined;
    const observer = new ResizeObserver(() => root.style.setProperty("--todo-table-bar", `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => observer.disconnect();
  }, [rootRef]);
}

// revealed: { id } of a task opened from a link or a notification; a new object asks to show it again.
export function TodoTable({ folder, items, columns, folders, hierarchicalFolders, readOnlyFolder, isReadOnly, revealed, busy, assignee, onAssignee, onCreate, onUpdateMany, onRemoveMany, rowProps }) {
  const [tab, setTab] = useState(OPEN_TAB);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(readSort);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(() => new Set());
  const [isAdding, setIsAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [spoken, setSpoken] = useState("");
  const anchor = useRef(null);
  const root = useRef(null);
  const body = useRef(null);
  useStickyTop(root);

  const folderNames = useMemo(() => new Map(folders.map((item) => [item.id, item.name])), [folders]);
  const matches = useMemo(() => {
    const extraText = (todo) => [todoRef(todo.id), folderNames.get(todo.folderId), assigneeName(getTodoAssignee(todo))].join(" ");
    return sortTodos(searchTodos(filterByTab(items, tab, columns), query, extraText), sort, columns);
  }, [items, tab, query, sort, columns, folderNames]);
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const rows = matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const isSelectable = (todo) => !isReadOnly(todo);
  // Only what the current tab and search show can be selected: a bulk action never touches a hidden task.
  const selectable = matches.filter(isSelectable);
  const chosen = selectable.filter((todo) => selected.has(todo.id));
  const pageIds = rows.filter(isSelectable).map((todo) => todo.id);
  const pageChosen = pageIds.filter((id) => selected.has(id)).length;
  const isPageChosen = pageIds.length > 0 && pageChosen === pageIds.length;
  useRowMotion(body, `${tab}|${currentPage}|${rows.map((todo) => todo.id).join()}`);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // Waits for the task to be loaded, then opens its tab and page once.
  const pendingReveal = useRef(null);
  useEffect(() => { pendingReveal.current = revealed?.id || null; }, [revealed]);
  useEffect(() => {
    const todo = pendingReveal.current && items.find((item) => item.id === pendingReveal.current);
    if (!todo) return;
    pendingReveal.current = null;
    const nextTab = columnIdOf(todo, columns) === "done" ? "done" : OPEN_TAB;
    setTab(nextTab);
    setQuery("");
    setPage(Math.floor(sortTodos(filterByTab(items, nextTab, columns), sort, columns).indexOf(todo) / PAGE_SIZE));
  }, [revealed, items, columns, sort]);

  const clearSelection = () => { setSelected(new Set()); anchor.current = null; };
  const openTab = (id) => { setTab(id); setPage(0); clearSelection(); };
  const search = (value) => { setQuery(value); setPage(0); };
  const applySort = (next) => {
    setSort(next);
    setPage(0);
    try { localStorage.setItem(profileCacheKey(SORT_STORAGE_KEY), JSON.stringify(next)); } catch { /* optional storage */ }
  };
  const toggleRow = (id, isRange) => {
    setSelected((current) => toggleSelection(current, pageIds, id, { anchor: anchor.current, range: isRange }));
    anchor.current = id;
  };
  const togglePage = () => setSelected((current) => {
    const next = new Set(current);
    for (const id of pageIds) { if (isPageChosen) next.delete(id); else next.add(id); }
    return next;
  });

  async function updateSelection(todos, changes, label) {
    clearSelection();
    if (await onUpdateMany(todos, changes)) setNotice(trCount(todos.length, "todos.tasksSetTo", "todos.tasksSetToPlural", label));
  }

  async function deleteSelection() {
    const todos = chosen;
    clearSelection();
    if (await onRemoveMany(todos)) setNotice(trCount(todos.length, "todos.tasksDeleted", "todos.tasksDeletedPlural"));
  }

  const drag = useTableDrag({
    rowsFor: (todo) => (selected.has(todo.id) ? chosen : [todo]),
    onDrop: (todos, target, label) => {
      const moved = todos.filter((todo) => todoDropChange(todo, target));
      if (moved.length) updateSelection(moved, todoDropChange(moved[0], target), label);
    },
    announce: (step, value) => setSpoken(step === "lifted" ? trCount(value, "todos.carrying", "todos.carryingPlural") : step === "over" ? tr("todos.dropOn", value) : ""),
  });
  const carriedIds = new Set(drag.carry?.todos.map((todo) => todo.id));

  const sortLabel = (key) => HEADERS.find((header) => header.key === key).label();
  const newTaskButton = !readOnlyFolder && <Button variant="primary" icon={<AppIcon name="plus" size={14} />} onClick={() => setIsAdding(true)}>{tr("todos.newTask2")}</Button>;

  return (
    <section className="todo-table" ref={root} data-carrying={drag.carry ? "" : undefined}>
      <div className="todo-table-top">
        <label className="todo-table-search">
          <AppIcon name="search" size={14} />
          <TextInput type="search" value={query} placeholder={tr("todos.searchTasks")} aria-label={tr("todos.searchTasks")} onChange={(event) => search(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape" && query) search(""); }} />
        </label>
        {newTaskButton}
      </div>
      <div className="todo-table-bar">
        {chosen.length > 0 && !drag.carry
          ? <BulkBar count={chosen.length} matchCount={selectable.length} columns={columns} folders={hierarchicalFolders} isBusy={busy === "bulk"} onClear={clearSelection} onSelectAll={() => setSelected(new Set(selectable.map((todo) => todo.id)))} onUpdate={(changes, label) => updateSelection(chosen, changes, label)} onDelete={deleteSelection} />
          : <StatusTabs items={items} tab={tab} columns={columns} onTab={openTab} />}
        <span className="todo-table-notice" role="status">{notice}</span>
      </div>
      <div role="table" aria-label={folder.name} aria-rowcount={matches.length + 1}>
        <div role="row" className="todo-table-head">
          <div role="columnheader" className="todo-table-check">
            <Checkbox label={tr("todos.selectPage")} checked={isPageChosen} mixed={pageChosen > 0} disabled={!pageIds.length} onChange={togglePage} />
          </div>
          {HEADERS.map(({ key }) => (
            <div key={key} role="columnheader" className={`todo-table-header header-${key}`} aria-sort={sort.key !== key ? "none" : sort.direction === "asc" ? "ascending" : "descending"}>
              <button type="button" className="todo-table-sort" title={tr("todos.sortBy", sortLabel(key))} onClick={() => applySort(nextSort(sort, key))}>
                <span>{sortLabel(key)}</span>
                <AppIcon name="arrow-down" size={12} />
              </button>
            </div>
          ))}
          <div role="columnheader" className="todo-table-sort-phone">
            <Select size="sm" label={tr("common.taskSorting")} value={sort.key} options={HEADERS.map(({ key }) => ({ value: key, label: sortLabel(key) }))} onChange={(key) => applySort(nextSort(sort, key))} />
            <IconButton size="sm" label={tr("todos.reverseOrder")} data-direction={sort.direction} onClick={() => applySort(nextSort(sort, sort.key))}><AppIcon name="arrow-down" size={14} /></IconButton>
          </div>
        </div>
        {isAdding && <DraftRow assignee={assignee} onAssignee={onAssignee} isBusy={busy === "new"} onClose={() => setIsAdding(false)} onCreate={(text) => onCreate(text, tab === OPEN_TAB ? null : tab)} />}
        <div ref={body} role="rowgroup" className="todo-table-body">
          {rows.map((todo) => (
            <TodoTableRow
              key={todo.id}
              {...rowProps(todo)}
              todo={todo}
              columns={columns}
              hierarchicalFolders={hierarchicalFolders}
              folderName={todo.folderId && todo.folderId !== ROOT_FOLDER && todo.folderId !== folder.id ? folderNames.get(todo.folderId) : ""}
              readOnly={isReadOnly(todo)}
              selected={selected.has(todo.id) && isSelectable(todo)}
              carried={carriedIds.has(todo.id)}
              onToggleSelected={toggleRow}
              gripProps={drag.gripProps}
            />
          ))}
        </div>
      </div>
      {!rows.length && (query
        ? <EmptyState icon={<AppIcon name="search" size={20} />} title={tr("todos.noMatch", query)} action={<Button onClick={() => search("")}>{tr("todos.clearSearch")}</Button>} />
        : <EmptyState icon={<AppIcon name="list" size={20} />} title={tr("todos.noTasksView")} action={readOnlyFolder || isAdding ? null : <Button onClick={() => setIsAdding(true)}>{tr("todos.newTask2")}</Button>} />)}
      {rows.length > 0 && <TablePages page={currentPage} pageCount={pageCount} total={matches.length} onPage={setPage} />}
      <span className="todo-table-spoken" aria-live="assertive">{spoken}</span>
      {drag.carry?.via === "pointer" && createPortal(
        <div ref={drag.ghostRef} className="todo-table-ghost" aria-hidden="true">
          <span>{drag.carry.todos[0]?.text}</span>
          {drag.carry.todos.length > 1 && <b>{drag.carry.todos.length}</b>}
        </div>,
        document.body,
      )}
    </section>
  );
}
