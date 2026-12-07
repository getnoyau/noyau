// SPDX-License-Identifier: AGPL-3.0-only
import "./todos-view.css";
import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from "react";
import { tr, trCount } from "../i18n.js";
import { primaryAssigneeId, AssigneeOptions, assigneeClass, assigneeName, hasAssigneeChoices, profileAvatarUrl, assigneeInitials } from "../assignees.jsx";
import { AppIcon } from "../app-icon.jsx";
import { totalTodoUnread, countedTodoUnread } from "../../../../packages/shared/todo-unread.js";
import { todoRef } from "../todo-refs.js";
import { AvatarFace } from "../user-avatar.jsx";
import { api } from "../app/api.js";
import { ShareDialog } from "../app/lazy-views.jsx";
import { activeProfileId, profileCacheKey } from "../app/profile.js";
import { ProjectImage } from "../app/project-icons.jsx";
import { TodoDetailOverlay } from "../app/todo-detail-overlay.jsx";
import { TodoBoardView } from "./todos/todo-board-view.jsx";
import { TodoCalendar } from "./todos/todo-calendar.jsx";
const UnifiedIssuesPanel = React.lazy(() => import("../unified-issues-panel.jsx").then((m) => ({ default: m.UnifiedIssuesPanel })));
import { TodoCommandBar, TodoTicketSuggestion } from "./todos/todo-command-bar.jsx";
import { TodoFolderGrid } from "./todos/todo-folder-grid.jsx";
import { FolderCreateModal, TodoFolderDeleteModal } from "./todos/todo-folder-modals.jsx";
import {
  ROOT_FOLDER,
  TODO_RENDER_STEP,
  buildFolderSections,
  buildHierarchicalFolders,
  countOpenTodos,
  isTodoDone,
  sortTodoList,
  statusOf,
} from "./todos/todo-helpers.js";
import { TodoListRow } from "./todos/todo-list-row.jsx";
import { TodoRawView } from "./todos/todo-raw-view.jsx";
import { TodoSubfolderBar } from "./todos/todo-subfolder-bar.jsx";
import { useTodosData } from "./todos/use-todos-data.js";
import { useTodosDrag } from "./todos/use-todos-drag.js";
import { usePersona } from "../use-persona.js";

const HIGHLIGHT_SCROLL_DELAY_MS = 220;
const HIGHLIGHT_FLASH_MS = 1_800;
const PENDING_NAV_DELAY_MS = 250;

function readInitialAssignee() {
  try { return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId(); } catch { return primaryAssigneeId(); }
}

function readInitialSubFolderFilter() {
  try {
    const savedFolder = localStorage.getItem(profileCacheKey("todo-folder"));
    return savedFolder ? (localStorage.getItem(profileCacheKey(`todo-subfolder-${savedFolder}`)) || "all") : "all";
  } catch {
    return "all";
  }
}

// embedded: inside a Multichat slot, which scrolls on its own: no sticky offset under the page header.
export function TodosView({ projects = [], sessions = [], onOpenAgent, onView, onProjectsChanged, embedded = false }) {
  const { technical } = usePersona();
  const sessionById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  useLayoutEffect(() => {
    if (embedded) return undefined;
    const root = document.documentElement;
    const header = document.querySelector(".content > .topbar");
    const touchBar = document.querySelector(".touch-system-bar");
    const updateOffset = () => {
      const stickyTop = header ? Number.parseFloat(getComputedStyle(header).top) || 0 : 0;
      const height = header ? header.getBoundingClientRect().height + stickyTop : touchBar?.getBoundingClientRect().height || 0;
      root.style.setProperty("--todo-sticky-offset", `${Math.ceil(height)}px`);
    };
    updateOffset();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(updateOffset) : null;
    if (header) observer?.observe(header);
    if (touchBar) observer?.observe(touchBar);
    window.addEventListener("resize", updateOffset);
    return () => { observer?.disconnect(); window.removeEventListener("resize", updateOffset); root.style.removeProperty("--todo-sticky-offset"); };
  }, [embedded]);

  const [text, setText] = useState("");
  const [assignee, setAssignee] = useState(readInitialAssignee);
  const [datePanel, setDatePanel] = useState(null);
  const [todoDetail, setTodoDetail] = useState(null);
  const [openComments, setOpenComments] = useState({});
  const [newComment, setNewComment] = useState({});
  const [filterTab, setFilterTab] = useState("all");
  const [viewMode, setViewMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-view-mode")) || "board"; } catch { return "board"; } });
  const [sortMode, setSortMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-sort-mode")) || "activity"; } catch { return "activity"; } });
  const [addingInColumn, setAddingInColumn] = useState(null);
  const [columnText, setColumnText] = useState("");
  const [openFolder, setOpenFolder] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-folder")) || null; } catch { return null; } });
  const [subFolderFilter, setSubFolderFilter] = useState(readInitialSubFolderFilter);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showDone, setShowDone] = useState({});
  // Long lists render in steps: 1,000 cards at once froze the tab for seconds on a slow phone.
  const [renderLimits, setRenderLimits] = useState({});
  const [revealedTodo, setRevealedTodo] = useState(null);
  const [mobileColumn, setMobileColumn] = useState("");
  const [mobileBoard, setMobileBoard] = useState(() => window.matchMedia("(max-width: 800px)").matches);
  const [expandedCards, setExpandedCards] = useState({});
  const [overflowCards, setOverflowCards] = useState({});
  const [taskSettingsOpen, setTaskSettingsOpen] = useState(false);
  const [ticketSuggestDismissed, setTicketSuggestDismissed] = useState([]);
  // All columns open by default: the board scrolls horizontally instead of hiding "Done".
  const [collapsedColumns, setCollapsedColumns] = useState(() => {
    try { return JSON.parse(localStorage.getItem(profileCacheKey("todo-collapsed-columns"))) || {}; } catch { return {}; }
  });
  const [renamingColumn, setRenamingColumn] = useState(null);
  const [folderToDelete, setFolderToDelete] = useState(null);
  const [folderToShare, setFolderToShare] = useState(null);
  const [folderModal, setFolderModal] = useState(null);

  function selectFolder(id, subId = null) {
    setOpenFolder(id);
    let targetSub = subId;
    if (targetSub === null) {
      try { targetSub = (id && localStorage.getItem(profileCacheKey(`todo-subfolder-${id}`))) || "all"; } catch { targetSub = "all"; }
    }
    setSubFolderFilter(targetSub);
    setDatePanel(null);
    setFilterTab("all");
    setAddingInColumn(null);
    setColumnText("");
    try {
      if (id) {
        localStorage.setItem(profileCacheKey("todo-folder"), id);
        localStorage.setItem(profileCacheKey(`todo-subfolder-${id}`), targetSub);
      } else {
        localStorage.removeItem(profileCacheKey("todo-folder"));
      }
    } catch {}
  }

  const data = useTodosData({ openFolder, selectFolder, setRenamingColumn, setFolderToDelete, onOpenAgent });
  const { todos, folders, columns, busy, error } = data;
  const drag = useTodosDrag({ todos, update: data.update, run: data.run });

  useEffect(() => {
    const media = window.matchMedia("(max-width: 800px)");
    const onChange = () => setMobileBoard(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    function handleDocumentClick(event) {
      document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]").forEach((menu) => {
        if (!menu.contains(event.target)) menu.removeAttribute("open");
      });
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]").forEach((menu) => menu.removeAttribute("open"));
      }
    }
    document.addEventListener("click", handleDocumentClick, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const noteOverflow = useCallback((id, value) => {
    setOverflowCards((current) => (current[id] === value ? current : { ...current, [id]: value }));
  }, []);

  const sortTodos = useCallback((list) => sortTodoList(list, sortMode), [sortMode]);
  const switchSortMode = (mode) => { setSortMode(mode); try { localStorage.setItem(profileCacheKey("todo-sort-mode"), mode); } catch {} };
  const switchViewMode = (mode) => { setViewMode(mode); try { localStorage.setItem(profileCacheKey("todo-view-mode"), mode); } catch {} };
  const handleAssigneeChange = (val) => { setAssignee(val); try { localStorage.setItem("noyau-todo-last-assignee", val); } catch {} };
  const changeSubFolderFilter = (subId) => { setSubFolderFilter(subId); try { if (openFolder) localStorage.setItem(profileCacheKey(`todo-subfolder-${openFolder}`), subId); } catch {} };

  const knownStatus = useMemo(() => new Set(columns.map((column) => column.id)), [columns]);
  const hierarchicalFolders = useMemo(() => buildHierarchicalFolders(folders), [folders]);
  const sections = useMemo(() => buildFolderSections(folders, todos), [folders, todos]);

  // A task whose column disappeared falls back visually into "To do".
  const inColumn = useCallback(
    (list, columnId) => sortTodos(list.filter((todo) => statusOf(todo) === columnId || (columnId === "todo" && !knownStatus.has(statusOf(todo))))),
    [knownStatus, sortTodos],
  );

  function toggleColumn(column) {
    setCollapsedColumns((current) => {
      const next = { ...current, [column.id]: !current[column.id] };
      try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
      return next;
    });
  }

  const highlightTargetTodo = useCallback((targetInfo) => {
    if (!targetInfo) return;
    const targetId = targetInfo.id;
    const targetRef = targetInfo.ref ? String(targetInfo.ref).toUpperCase() : null;
    const found = todos.find((todo) => todo.id === targetId || (targetRef && (todoRef(todo.id) === targetRef || String(todo.ref || "").toUpperCase() === targetRef)));
    if (!found) return;
    setRevealedTodo(found.id);
    if (found.folderId && found.folderId !== openFolder) selectFolder(found.folderId);
    const colToOpen = isTodoDone(found) ? "done" : (found.status && collapsedColumns[found.status] ? found.status : null);
    if (colToOpen) {
      setCollapsedColumns((prev) => {
        const next = { ...prev, [colToOpen]: false };
        try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
        return next;
      });
    }
    setTimeout(() => {
      const cardEl = document.querySelector(`[data-todo-id="${found.id}"]`) || (targetRef ? document.querySelector(`[data-todo-ref="${targetRef}"]`) : null);
      if (!cardEl) return;
      cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
      cardEl.classList.remove("highlight-targeted");
      void cardEl.offsetWidth;
      cardEl.classList.add("highlight-targeted");
      setTimeout(() => cardEl.classList.remove("highlight-targeted"), HIGHLIGHT_FLASH_MS);
    }, HIGHLIGHT_SCROLL_DELAY_MS);
  }, [todos, openFolder, collapsedColumns]);

  useEffect(() => {
    const onNavigate = (event) => { if (event.detail) highlightTargetTodo(event.detail); };
    window.addEventListener("noyau:navigate-todo", onNavigate);
    try {
      const pendingRaw = sessionStorage.getItem("noyau-target-todo");
      if (pendingRaw) {
        sessionStorage.removeItem("noyau-target-todo");
        setTimeout(() => highlightTargetTodo(JSON.parse(pendingRaw)), PENDING_NAV_DELAY_MS);
      }
    } catch {}
    return () => window.removeEventListener("noyau:navigate-todo", onNavigate);
  }, [highlightTargetTodo]);

  // External link (?todo=<id or *REF>): wait for the list to load before opening the detail sheet.
  const urlTodoRef = useRef(new URLSearchParams(location.search).get("todo"));
  useEffect(() => {
    const target = urlTodoRef.current;
    if (!target || !todos.length) return;
    const ref = `*${target.replace(/^\*/, "").toUpperCase()}`;
    const found = todos.find((todo) => todo.id === target || todoRef(todo.id) === ref);
    if (!found) return;
    urlTodoRef.current = null;
    const params = new URLSearchParams(location.search);
    params.delete("todo");
    history.replaceState(history.state, "", `${location.pathname}?${params}`);
    highlightTargetTodo({ id: found.id });
    setTodoDetail(found);
  }, [todos, highlightTargetTodo]);

  const todoReadOnly = (todo) => folders.find((item) => item.id === (todo.folderId || ROOT_FOLDER))?.access === "read";
  // A task opened from a link or notification is always rendered, even past the current page step.
  const shownCount = (key, list) => {
    const target = revealedTodo ? list.findIndex((todo) => todo.id === revealedTodo) : -1;
    return Math.max(renderLimits[key] || TODO_RENDER_STEP, target + 1);
  };
  const visibleSlice = (key, list) => list.slice(0, shownCount(key, list));
  const showMoreButton = (key, list) => {
    const shown = shownCount(key, list);
    if (list.length <= shown) return null;
    return (
      <button type="button" className="todo-done-toggle todo-show-more" onClick={() => setRenderLimits((current) => ({ ...current, [key]: shown + TODO_RENDER_STEP }))}>
        {tr("todos.showMore", Math.min(TODO_RENDER_STEP, list.length - shown))}
      </button>
    );
  };

  const sharedOverlays = (
    <>
      {folderModal && <FolderCreateModal parentFolder={folderModal.parentFolder} onClose={() => setFolderModal(null)} onCreated={data.handleFolderCreated} />}
      {data.todoUndo && (
        <div className="ny-undo-toast" role="status" aria-live="polite" key={data.todoUndo.key}>
          <span>{tr("todos.taskDeleted")}</span>
          <button type="button" onClick={data.undoSwipeRemove}>{tr("common.cancel")}</button>
          <i className="ny-undo-progress" aria-hidden="true" />
        </div>
      )}
      {folderToShare && (
        <React.Suspense fallback={null}>
          <ShareDialog
            api={api}
            title={folderToShare.name}
            kindLabel={tr("todos.todoListSubfoldersTaskList")}
            sharing={folderToShare.sharing}
            ownerId={activeProfileId()}
            onSave={async (sharing) => { data.apply(await api(`/api/todos/folders/${encodeURIComponent(folderToShare.id)}/sharing`, { method: "PUT", body: JSON.stringify({ sharing }) })); }}
            onClose={() => setFolderToShare(null)}
          />
        </React.Suspense>
      )}
      {folderToDelete && <TodoFolderDeleteModal folder={folderToDelete} busy={busy === folderToDelete.id} onCancel={() => setFolderToDelete(null)} onConfirm={() => data.removeFolder(folderToDelete)} />}
    </>
  );

  const commandBarBaseProps = {
    onOpenMissions: onView ? () => onView("missions") : null,
    viewMode,
    onSwitchViewMode: switchViewMode,
    sortMode,
    onSwitchSortMode: switchSortMode,
    showCalendar,
    onToggleCalendar: () => setShowCalendar((value) => !value),
    correction: data.correction,
    onToggleCorrection: data.toggleCorrection,
    busy,
    taskSettingsOpen,
    onToggleTaskSettings: () => setTaskSettingsOpen((open) => !open),
    taskSettings: data.taskSettings,
    folders,
    openFolder,
    projects,
    projectTasks: data.projectTasks,
    onProjectsChanged,
    onLoad: data.load,
    onApply: data.apply,
  };

  const openCount = todos.filter((todo) => statusOf(todo) === "todo").length;
  const reviewCount = todos.filter((todo) => todo.status === "review").length;
  const doneCount = todos.filter((todo) => isTodoDone(todo)).length;
  const globalUnread = totalTodoUnread(todos);
  const activeSection = sections.find((section) => section.folder.id === openFolder);
  const active = openFolder === "all"
    ? { folder: { id: "all", name: tr("common.allTasks") }, subFolders: [], items: todos, rawItems: todos }
    : activeSection
      ? {
          folder: activeSection.folder,
          subFolders: activeSection.subFolders || [],
          items: subFolderFilter === "all"
            ? activeSection.items
            : subFolderFilter === "__unread__"
              ? activeSection.items.filter((todo) => countedTodoUnread(todo) > 0)
              : activeSection.items.filter((todo) => todo.folderId === subFolderFilter || (subFolderFilter === activeSection.folder.id && (!todo.folderId || todo.folderId === ROOT_FOLDER))),
          rawItems: activeSection.items,
        }
      : null;

  if (!active) {
    return (
      <div className="page todos-page">
        {showCalendar && <TodoCalendar todos={todos} folders={folders} projects={projects} onSelectDate={() => {}} onTodoClick={(todo) => { if (todo.folderId) selectFolder(todo.folderId); }} />}
        {sharedOverlays}
        <section className="hero-row todos-hero">
          <div>
            <h1>{tr("common.tasks")}</h1>
            <p className="muted">
              {openCount}{" "}{tr("common.do2")}
              {reviewCount > 0 ? tr("todos.check", reviewCount) : ""}
              {doneCount > 0 ? trCount(doneCount, "todos.done", "todos.donePlural") : ""} · {data.storage}
            </p>
          </div>
          <TodoCommandBar
            {...commandBarBaseProps}
            folderActions={<button type="button" className="todo-command-btn" onClick={() => setFolderModal({ parentFolder: null })} disabled={busy === "folder"}>{tr("todos.folder")}</button>}
          />
        </section>
        {error && <p className="finance-error todo-error">{error}</p>}
        {viewMode === "issues" ? (
        <React.Suspense fallback={<p className="muted">{tr("common.loading")}</p>}>
          <UnifiedIssuesPanel />
        </React.Suspense>
      ) : viewMode === "raw" ? (
          <TodoRawView onApplied={data.apply} />
        ) : (
          <TodoFolderGrid
            sections={sections}
            projects={projects}
            openCount={openCount}
            reviewCount={reviewCount}
            doneCount={doneCount}
            globalUnread={globalUnread}
            busy={busy}
            error={error}
            onSelectFolder={selectFolder}
            onCreateSubFolder={(parentFolder) => setFolderModal({ parentFolder })}
            onDeleteFolder={setFolderToDelete}
          />
        )}
        {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} />}
      </div>
    );
  }

  const { folder, items } = active;
  const readOnlyFolder = folder?.access === "read";
  const selectedMobileColumn = columns.some((column) => column.id === mobileColumn) ? mobileColumn : (columns.find((column) => column.enabled !== false)?.id || columns[0]?.id);
  const boardUnread = totalTodoUnread(items);
  const folderUnreadItems = (active.rawItems || active.items).filter((todo) => countedTodoUnread(todo) > 0);
  const hasSubfolderBar = (active.folder.projectId || (active.subFolders && active.subFolders.length > 0)) && active.folder.id !== "all";
  const selectedSubFolder = active.subFolders?.find((sub) => sub.id === subFolderFilter);

  const resolveEffectiveFolderId = () => (
    subFolderFilter && subFolderFilter !== "all"
      ? subFolderFilter
      : (!openFolder || openFolder === "all" || openFolder === ROOT_FOLDER ? null : openFolder)
  );

  async function handleAdd(event) {
    event.preventDefault();
    if (!text.trim()) return;
    await data.createTodo({ text, folderId: resolveEffectiveFolderId(), projectId: folder.projectId || null, assignee });
    setText("");
  }

  async function handleAddWithStatus(event, targetStatus) {
    event?.preventDefault();
    const raw = columnText.trim();
    if (!raw) return;
    setColumnText("");
    setAddingInColumn(null);
    await data.createTodo({ text: raw, folderId: resolveEffectiveFolderId(), projectId: folder.projectId || null, assignee, targetStatus });
  }

  async function handleAddComment(todo, event) {
    event?.preventDefault();
    const commentText = (newComment[todo.id] || "").trim();
    await data.addComment(todo, commentText, () => setNewComment((prev) => ({ ...prev, [todo.id]: "" })));
  }

  const phoneFolderActions = [
    folderUnreadItems.length > 0 && <button key="seen" type="button" className="todo-command-btn" onClick={() => data.markSeen(folderUnreadItems.map((todo) => todo.id))}><AppIcon name="check" size={14} />{tr("common.markAllRead")} ({totalTodoUnread(folderUnreadItems)})</button>,
    !readOnlyFolder && viewMode === "board" && <button key="zone" type="button" className="todo-command-btn" onClick={data.addColumn} disabled={busy === "column"}><AppIcon name="plus" size={14} />{tr("todos.addColumn")}</button>,
    !readOnlyFolder && hasSubfolderBar && <button key="sub" type="button" className="todo-command-btn" onClick={() => setFolderModal({ parentFolder: active.folder })} disabled={busy === "folder"}><AppIcon name="folder" size={14} />{tr("todos.newSubfolder")}</button>,
    !readOnlyFolder && selectedSubFolder && <button key="rename" type="button" className="todo-command-btn" onClick={() => data.renameFolder(selectedSubFolder)}><AppIcon name="edit" size={14} />{tr("common.rename2", selectedSubFolder.name)}</button>,
    !readOnlyFolder && selectedSubFolder && <button key="delete" type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete({ ...selectedSubFolder, count: countOpenTodos((active.rawItems || active.items).filter((todo) => todo.folderId === selectedSubFolder.id)) })}><AppIcon name="trash" size={14} />{tr("common.delete3", selectedSubFolder.name)}</button>,
  ].filter(Boolean);

  const todoItems = inColumn(items, "todo");
  const reviewItems = items.filter((todo) => statusOf(todo) === "review");
  const doneItems = items.filter((todo) => isTodoDone(todo));
  const sortedItems = sortTodos(items);
  const displayedItems = filterTab === "all" ? sortedItems : inColumn(items, filterTab);
  const openList = displayedItems.filter((todo) => statusOf(todo) !== "done");
  const doneList = displayedItems.filter((todo) => statusOf(todo) === "done");
  const folderLogoUrl = projects.find((project) => project.id === folder.projectId)?.logoUrl;

  const toggleComments = (id) => setOpenComments((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleExpand = (id) => setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  const sharedItemProps = (todo) => ({
    busy,
    dragging: drag.dragging,
    datePanel,
    setDatePanel,
    commentsOpen: Boolean(openComments[todo.id]),
    onToggleComments: toggleComments,
    commentDraft: newComment[todo.id] || "",
    onCommentDraftChange: (value) => setNewComment((prev) => ({ ...prev, [todo.id]: value })),
    onAddComment: handleAddComment,
    onRemoveComment: data.removeComment,
    onUpdate: data.update,
    onSwipeRemove: data.swipeRemoveTodo,
    onRemove: data.removeTodo,
    onCyclePriority: data.cyclePriority,
    onStartAgent: data.startAgentOn,
    onOpenAgent,
    onMarkSeen: data.markSeen,
  });

  const boardCardProps = (todo) => ({
    ...sharedItemProps(todo),
    session: todo.sessionId ? sessionById.get(todo.sessionId) || null : null,
    gitDetail: technical,
    expanded: Boolean(expandedCards[todo.id]),
    overflows: Boolean(overflowCards[todo.id]),
    onToggleExpand: toggleExpand,
    onNoteOverflow: noteOverflow,
    longPressRef: drag.longPressRef,
    onBoardTouchStart: drag.boardTouchStart,
    onBoardTouchEnd: drag.boardTouchEnd,
    onBoardLongPressStart: drag.boardLongPressStart,
    onBoardLongPressMove: drag.boardLongPressMove,
    onBoardLongPressEnd: drag.boardLongPressEnd,
  });

  const renderListRow = (todo, list) => (
    <TodoListRow
      key={todo.id}
      todo={todo}
      items={list}
      columns={columns}
      hierarchicalFolders={hierarchicalFolders}
      readOnly={todoReadOnly(todo)}
      rowRefs={drag.rowRefs}
      onStartDrag={drag.startDrag}
      onDragOver={drag.dragOver}
      onEndDrag={drag.endDrag}
      {...sharedItemProps(todo)}
    />
  );

  return (
    <div className="page todos-page">
      {showCalendar && <TodoCalendar todos={items} folders={folders} projects={projects} onSelectDate={() => {}} />}
      {sharedOverlays}
      <section className="hero-row todos-hero">
        <div>
          <button className="todo-back" onClick={() => selectFolder(null)}>{tr("todos.allFolders")}</button>
          <div className="todo-header-title-row">
            {folderLogoUrl && <ProjectImage src={folderLogoUrl} alt="" className="todo-header-project-logo" />}
            <h1>{folder.name}</h1>
          </div>
          <p className="muted">
            {readOnlyFolder && <span className="todo-readonly-badge" title={tr("todos.sharedReadOnly", folder.ownerName || "")}>{tr("common.readOnly")}</span>}
            {todoItems.length}{" "}{tr("common.do2")}
            {reviewItems.length ? tr("todos.check", reviewItems.length) : ""}
            {doneItems.length ? trCount(doneItems.length, "todos.done", "todos.donePlural") : ""}
          </p>
        </div>
        <TodoCommandBar
          {...commandBarBaseProps}
          folderActions={!folder.projectId && !folder.ownerProfileId && folder.id !== ROOT_FOLDER && folder.id !== "all" && (
            <>
              <button type="button" className="todo-command-btn" onClick={() => data.renameFolder(folder)} disabled={busy === folder.id} aria-label={`${tr("common.rename")} ${folder.name}`}>{tr("common.rename")}</button>
              <button type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete(folder)} disabled={busy === folder.id} aria-label={`${tr("common.delete")} ${folder.name}`}>{tr("common.delete")}</button>
            </>
          )}
          share={!folder.projectId && folder.id !== ROOT_FOLDER && folder.id !== "all" && !folder.ownerProfileId && (
            <button type="button" className={`todo-command-btn todo-share-btn${folder.sharing ? " is-shared" : ""}`} onClick={() => setFolderToShare(folder)} aria-label={`${tr("common.share")} ${folder.name}`} title={folder.sharing ? tr("todos.sharedOtherUsers") : tr("common.share")}>
              <AppIcon name={folder.sharing ? "people" : "share"} size={14} />{folder.sharing ? tr("common.sharedFeminine") : tr("common.share")}
            </button>
          )}
          phoneActions={phoneFolderActions.length ? phoneFolderActions : null}
        />
      </section>

      {!taskSettingsOpen && (
        <TodoTicketSuggestion
          folders={folders}
          openFolder={openFolder}
          projects={projects}
          projectTasks={data.projectTasks}
          dismissedIds={ticketSuggestDismissed}
          onDismiss={(id) => setTicketSuggestDismissed((list) => [...list, id])}
          busy={busy}
          setBusy={data.setBusy}
          setError={data.setError}
          onProjectsChanged={onProjectsChanged}
          onLoad={data.load}
        />
      )}

      {hasSubfolderBar && (
        <TodoSubfolderBar
          active={active}
          subFolderFilter={subFolderFilter}
          readOnlyFolder={readOnlyFolder}
          busy={busy}
          onSelectSubFolder={changeSubFolderFilter}
          onMarkSeen={data.markSeen}
          onBoardDragOver={drag.handleBoardDragOver}
          onFolderDrop={drag.handleFolderDrop}
          onRenameFolder={data.renameFolder}
          onDeleteFolder={setFolderToDelete}
          onCreateSubFolder={(parentFolder) => setFolderModal({ parentFolder })}
        />
      )}

      {!readOnlyFolder && (
        <form className={`panel todo-add${text.trim() ? " has-text" : ""}`} onSubmit={handleAdd}>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={tr("todos.add2", subFolderFilter && subFolderFilter !== "all" ? (active.subFolders?.find((sub) => sub.id === subFolderFilter)?.name || folder.name) : folder.name)}
            maxLength="300"
          />
          {hasAssigneeChoices() && (
            <span className="todo-add-assignee-wrap">
              <span className={`todo-add-avatar ${assigneeClass(assignee)}`} aria-hidden="true">
                {assignee === "all" ? <AppIcon name="people" size={16} /> : <AvatarFace url={profileAvatarUrl({ id: assignee })} name={assigneeName(assignee)} size={64} fallback={assigneeInitials(assignee)} />}
              </span>
              <select className={`todo-assignee-select todo-add-assignee assignee-${assignee}`} value={assignee} onChange={(event) => handleAssigneeChange(event.target.value)} title={tr("todos.assignProfileEveryoneSavedDefault")} aria-label={tr("common.taskAssignment")}>
                <AssigneeOptions />
              </select>
            </span>
          )}
          <button className="primary" disabled={busy === "new" || !text.trim()} aria-label={tr("common.add")}>
            <span className="todo-add-icon" aria-hidden="true"><AppIcon name="plus" size={18} /></span>
            <span className="todo-add-label">{busy === "new" ? "…" : tr("common.add")}</span>
          </button>
        </form>
      )}

      {error && <p className="finance-error todo-error">{error}</p>}

      {viewMode === "issues" ? (
        <React.Suspense fallback={<p className="muted">{tr("common.loading")}</p>}>
          <UnifiedIssuesPanel />
        </React.Suspense>
      ) : viewMode === "raw" ? (
        <TodoRawView onApplied={data.apply} />
      ) : viewMode === "board" ? (
        <TodoBoardView
          folder={folder}
          items={items}
          columns={columns}
          folders={folders}
          hierarchicalFolders={hierarchicalFolders}
          openFolder={openFolder}
          boardUnread={boardUnread}
          selectedMobileColumn={selectedMobileColumn}
          mobileBoard={mobileBoard}
          collapsedColumns={collapsedColumns}
          renamingColumn={renamingColumn}
          setRenamingColumn={setRenamingColumn}
          addingInColumn={addingInColumn}
          setAddingInColumn={setAddingInColumn}
          columnText={columnText}
          setColumnText={setColumnText}
          readOnlyFolder={readOnlyFolder}
          busy={busy}
          inColumn={inColumn}
          visibleSlice={visibleSlice}
          showMoreButton={showMoreButton}
          todoReadOnly={todoReadOnly}
          onMarkSeen={data.markSeen}
          onAddColumn={data.addColumn}
          onSelectMobileColumn={setMobileColumn}
          onToggleColumn={toggleColumn}
          onRenameColumn={data.renameColumn}
          onToggleColumnEnabled={data.toggleColumnEnabled}
          onShiftColumn={data.shiftColumn}
          onRemoveColumn={data.removeColumn}
          onAddWithStatus={handleAddWithStatus}
          onBoardDragOver={drag.handleBoardDragOver}
          onBoardDrop={drag.handleBoardDrop}
          cardProps={boardCardProps}
        />
      ) : (
        <>
          <div className="todo-filter-tabs" role="group" aria-label={tr("todos.taskColumns")}>
            <button type="button" className={filterTab === "all" ? "active" : ""} aria-pressed={filterTab === "all"} onClick={() => setFilterTab("all")}>{tr("todos.all")}{countOpenTodos(items)})</button>
            {columns.map((column) => (
              <button type="button" key={column.id} className={filterTab === column.id ? "active" : ""} aria-pressed={filterTab === column.id} onClick={() => setFilterTab(column.id)}>
                {column.kind === "custom" ? ` ${tr(column.name)}` : column.name} ({inColumn(items, column.id).length})
              </button>
            ))}
          </div>
          <section className="panel todo-list">
            {visibleSlice(`${folder.id}:open`, openList).map((todo) => renderListRow(todo, openList))}
            {showMoreButton(`${folder.id}:open`, openList)}
            {!openList.length && !doneList.length && <p className="finance-empty">{tr("todos.noTasksView")}</p>}
            {doneList.length > 0 && (
              <>
                <button className="todo-done-toggle" onClick={() => setShowDone((current) => ({ ...current, [folder.id]: !current[folder.id] }))}>
                  {showDone[folder.id] ? "▾" : "▸"} {trCount(doneList.length, "todos.done3", "todos.donePlural2")}
                </button>
                {showDone[folder.id] && visibleSlice(`${folder.id}:done`, doneList).map((todo) => renderListRow(todo, doneList))}
                {showDone[folder.id] && showMoreButton(`${folder.id}:done`, doneList)}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
