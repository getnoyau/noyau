// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../../i18n.js";
import { noyauConfirm, noyauPrompt } from "../../dialog-host.jsx";
import { totalTodoUnread } from "../../../../../packages/shared/todo-unread.js";
import { isNative } from "../../native-mobile.js";
import { api, nativeOffline } from "../../app/api.js";
import { profileCacheKey } from "../../app/profile.js";
import { cachedView, storeView } from "../../app/view-cache.js";
import { DEFAULT_COLUMNS, storeLocalView } from "./todo-helpers.js";

const POLL_INTERVAL_MS = 15_000;
const DELETED_TOMBSTONE_TTL_MS = 5 * 60_000;
const SWIPE_UNDO_DELAY_MS = 5_000;

// Holds todos, folders, columns and task settings, plus all server mutations and offline persistence.
export function useTodosData({ openFolder, selectFolder, setRenamingColumn, setFolderToDelete, onOpenAgent }) {
  const cached = cachedView("todos");
  const [todos, setTodos] = useState(() => (Array.isArray(cached) ? cached : cached?.todos) || []);
  const [folders, setFolders] = useState(() => (Array.isArray(cached) ? [] : cached?.folders) || []);
  const [columns, setColumns] = useState(() => (!Array.isArray(cached) && cached?.columns?.length ? cached.columns : DEFAULT_COLUMNS));
  const [correction, setCorrection] = useState(() => (Array.isArray(cached) ? true : cached?.correction !== false));
  const [taskSettings, setTaskSettings] = useState(() => (Array.isArray(cached) ? null : cached?.taskSettings) || null);
  const [projectTasks, setProjectTasks] = useState(() => (Array.isArray(cached) ? null : cached?.projectTasks) || {});
  const [storage, setStorage] = useState(tr("common.markdownFile"));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [unreachable, setUnreachable] = useState(null);
  const [todoUndo, setTodoUndo] = useState(null);

  const seenRef = useRef(new Set());
  // Locally deleted IDs: a stale response that left before the delete must not resurrect them.
  const deletedRef = useRef(new Map());
  const mutationRef = useRef(0);
  const todoUndoRef = useRef(null);

  const apply = useCallback((result) => {
    if (!result) return;
    const now = Date.now();
    for (const [id, at] of deletedRef.current) if (now - at > DELETED_TOMBSTONE_TTL_MS) deletedRef.current.delete(id);
    // A response sent before marking read must not light up an already-read badge.
    const nextTodos = (result.todos || [])
      .filter((todo) => !deletedRef.current.has(todo.id))
      .map((todo) => (seenRef.current.has(todo.id) ? { ...todo, unread: 0 } : todo));
    const nextFolders = result.folders || [];
    const nextColumns = result.columns?.length ? result.columns : DEFAULT_COLUMNS;
    const nextCorrection = result.correction !== false;
    setTodos(nextTodos);
    setFolders(nextFolders);
    setColumns(nextColumns);
    setCorrection(nextCorrection);
    if (result.taskSettings) setTaskSettings(result.taskSettings);
    if (result.projectTasks) setProjectTasks(result.projectTasks);
    storeView("todos", {
      todos: nextTodos,
      folders: nextFolders,
      columns: nextColumns,
      correction: nextCorrection,
      ...(result.taskSettings ? { taskSettings: result.taskSettings, projectTasks: result.projectTasks || {} } : {}),
    });
    window.dispatchEvent(new CustomEvent("noyau:todos-unread", { detail: totalTodoUnread(nextTodos) }));
  }, []);

  // Offline: the displayed state is the sole source of truth until the queue flushes.
  useEffect(() => {
    if (!isNative || !nativeOffline) return;
    const saved = cachedView("todos");
    if (!saved && !todos.length && !folders.length) return;
    storeLocalView("todos", { ...(saved && !Array.isArray(saved) ? saved : {}), todos, folders });
  }, [todos, folders]);

  const load = useCallback(async () => {
    try {
      const mutation = mutationRef.current;
      const scope = profileCacheKey("todos");
      const result = await api("/api/todos");
      // A refresh started before a local mutation would return stale state: drop it.
      if (mutation !== mutationRef.current || profileCacheKey("todos") !== scope) return;
      setUnreachable(null);
      apply(result);
      setStorage(tr(result.storage || "Markdown file"));
      setError("");
    } catch (reason) {
      if (reason.body?.code === "todo-unreachable") { setUnreachable({ place: reason.body.place, canChange: reason.body.canChange }); return; }
      setError(isNative && nativeOffline ? (cachedView("todos") ? "" : tr("todos.noTasksSyncedDeviceSign")) : reason.message);
    }
  }, [apply]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_INTERVAL_MS);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  async function run(key, task) {
    mutationRef.current += 1;
    setBusy(key);
    try {
      const result = await task();
      // Offline: created, checked or moved tasks return with the local view; the rest keeps optimistic state.
      if (result?.offlineQueued && !result.todo) { setError(""); return true; }
      apply(result);
      setError("");
      return true;
    } catch (reason) {
      setError(reason.message);
      return false;
    } finally {
      setBusy("");
    }
  }

  const addLocal = (result, todo) => {
    if (!result?.localId) return;
    seenRef.current.add(result.localId);
    setTodos((prev) => [{ id: result.localId, status: "todo", completed: false, completedAt: null, createdAt: new Date().toISOString(), comments: [], unread: 0, ...todo }, ...prev]);
  };

  async function createTodo({ text, folderId, projectId, assignee, targetStatus = null, dates = {} }) {
    const isBoth = assignee === "all" || assignee === "both";
    return run("new", async () => {
      const result = await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({ text, folderId, projectId, priority: "medium", assignee, shared: isBoth, ...dates }),
      });
      if (result?.todo?.id) seenRef.current.add(result.todo.id);
      addLocal(result, {
        text,
        folderId,
        projectId,
        priority: "medium",
        assignee,
        shared: isBoth,
        ...dates,
        ...(targetStatus ? { status: targetStatus, completed: targetStatus === "done" } : {}),
      });
      const createdId = result?.todo?.id || result?.localId;
      if (targetStatus && targetStatus !== "todo" && createdId) {
        return await api(`/api/todos/${encodeURIComponent(createdId)}`, { method: "PATCH", body: JSON.stringify({ status: targetStatus }) });
      }
      return result;
    });
  }

  const withChanges = (item, changes) => {
    const next = { ...item, ...changes };
    if (changes.status !== undefined) {
      // The server dates the move too: the card takes its final place at once.
      next.activityAt = new Date().toISOString();
      next.completed = changes.status === "done";
      next.completedAt = next.completed ? (next.completedAt || new Date().toISOString()) : null;
    } else if (changes.completed !== undefined) {
      next.completed = changes.completed === true;
      next.status = next.completed ? "done" : "todo";
      next.completedAt = next.completed ? (next.completedAt || new Date().toISOString()) : null;
    }
    if (next.completed || changes.proposal === null) delete next.proposal;
    return next;
  };

  const patchTodo = (todo, changes) => api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify(changes) });

  async function update(todo, changes) {
    const next = withChanges(todo, changes);
    const changedKeys = Object.keys({ ...todo, ...next }).filter((key) => next[key] !== todo[key]);
    const edit = (change) => setTodos((prev) => prev.map((item) => (item.id === todo.id ? change(item) : item)));
    edit((item) => ({ ...item, ...Object.fromEntries(changedKeys.map((key) => [key, next[key]])) }));
    const isSaved = await run(todo.id, () => patchTodo(todo, changes));
    // Refused: undo these fields only, unless something newer already replaced them.
    if (!isSaved) edit((item) => ({ ...item, ...Object.fromEntries(changedKeys.filter((key) => item[key] === next[key]).map((key) => [key, todo[key]])) }));
    return isSaved;
  }

  // One request per task, one refresh at the end: the answers in between would undo the rows still waiting.
  async function runMany(list, request) {
    let failure = null;
    await run("bulk", async () => {
      let result = null;
      for (const todo of list) {
        try {
          result = await request(todo);
        } catch (reason) {
          // Already deleted elsewhere: nothing left to do for this one.
          if (/not found/i.test(reason.message)) continue;
          failure = reason;
          break;
        }
        mutationRef.current += 1;
      }
      return failure ? null : result;
    });
    if (!failure) return true;
    for (const todo of list) deletedRef.current.delete(todo.id);
    await load();
    setError(failure.message);
    return false;
  }

  function updateMany(list, changes) {
    const ids = new Set(list.map((todo) => todo.id));
    setTodos((prev) => prev.map((item) => (ids.has(item.id) ? withChanges(item, changes) : item)));
    return runMany(list, (todo) => patchTodo(todo, changes));
  }

  function removeMany(list) {
    const now = Date.now();
    for (const todo of list) deletedRef.current.set(todo.id, now);
    setTodos((prev) => prev.filter((item) => !deletedRef.current.has(item.id)));
    return runMany(list, (todo) => api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "DELETE" }));
  }

  const cyclePriority = (todo) => update(todo, { priority: todo.priority === "high" ? "medium" : todo.priority === "medium" ? "low" : "high" });

  async function addComment(todo, commentText, onSuccess) {
    if (!commentText) return;
    await run(`comment:${todo.id}`, async () => {
      seenRef.current.add(todo.id);
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}/comments`, { method: "POST", body: JSON.stringify({ text: commentText }) });
      onSuccess?.();
      return result;
    });
  }

  async function removeComment(todo, commentId) {
    await run(`comment-del:${commentId}`, () => api(`/api/todos/${encodeURIComponent(todo.id)}/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" }));
  }

  async function removeTodo(todo, { confirm = true } = {}) {
    if (confirm && !await noyauConfirm(tr("todos.deleteTaskCantUndone", todo.text), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    mutationRef.current += 1;
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    try {
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "DELETE" });
      if (!result?.offlineQueued) apply(result);
      setError("");
    } catch (reason) {
      if (/not found/i.test(reason.message)) return;
      deletedRef.current.delete(todo.id);
      setError(reason.message);
      load();
    }
  }

  // Swipe left: the task vanishes immediately and the delete request fires after 5 s unless undone.
  function swipeRemoveTodo(todo) {
    const pending = todoUndoRef.current;
    if (pending) { clearTimeout(pending.timer); removeTodo(pending.todo, { confirm: false }); }
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    const entry = { todo, key: Date.now() };
    entry.timer = setTimeout(() => { todoUndoRef.current = null; setTodoUndo(null); removeTodo(todo, { confirm: false }); }, SWIPE_UNDO_DELAY_MS);
    todoUndoRef.current = entry;
    setTodoUndo(entry);
  }

  function undoSwipeRemove() {
    const entry = todoUndoRef.current;
    if (!entry) return;
    clearTimeout(entry.timer);
    todoUndoRef.current = null;
    setTodoUndo(null);
    deletedRef.current.delete(entry.todo.id);
    setTodos((prev) => (prev.some((item) => item.id === entry.todo.id) ? prev : [...prev, entry.todo]));
  }

  useEffect(() => () => {
    const entry = todoUndoRef.current;
    if (entry) { clearTimeout(entry.timer); removeTodo(entry.todo, { confirm: false }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function markSeen(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (!list.length) return;
    for (const id of list) seenRef.current.add(id);
    setTodos((prev) => prev.map((item) => (list.includes(item.id) ? { ...item, unread: 0 } : item)));
    try {
      const result = await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: list }) });
      for (const id of list) if ((result.todos || []).find((todo) => todo.id === id)?.unread === 0) seenRef.current.delete(id);
      apply(result);
      window.dispatchEvent(new Event("noyau:todos"));
    } catch { /* counter catches up on next poll */ }
  }

  async function addColumn() {
    const name = await noyauPrompt(tr("todos.newColumnNameEG"), { confirmLabel: tr("common.create") });
    if (!name?.trim()) return;
    await run("column", () => api("/api/todos/columns", { method: "POST", body: JSON.stringify({ name }) }));
  }

  async function renameColumn(column, name) {
    setRenamingColumn(null);
    if (!name?.trim() || name.trim() === column.name) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function toggleColumnEnabled(column) {
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: column.enabled === false }) }));
  }

  async function removeColumn(column) {
    if (!await noyauConfirm(tr("todos.deleteColumnTasksGoBack", column.name), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "DELETE" }));
  }

  async function shiftColumn(column, offset) {
    const order = columns.map((item) => item.id);
    const index = order.indexOf(column.id);
    const target = index + offset;
    if (index === -1 || target < 0 || target >= order.length) return;
    order.splice(target, 0, ...order.splice(index, 1));
    setColumns(order.map((id) => columns.find((item) => item.id === id)));
    await run(`column:${column.id}`, () => api("/api/todos/columns/order", { method: "PATCH", body: JSON.stringify({ ids: order }) }));
  }

  // The agent starts on the task's branch (a ticket names it) and is tied to the task from its first turn.
  async function startAgentOn(todo) {
    const label = todo.key ? `${todo.key} ${todo.text}` : todo.text;
    setBusy(`agent:${todo.id}`);
    try {
      const result = await api("/api/sessions", { method: "POST", body: JSON.stringify({ assistant: "claude", name: label.slice(0, 60), todoId: todo.id }) });
      setError("");
      await load();
      if (result?.session?.id) onOpenAgent?.(result.session.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function toggleCorrection() {
    const next = !correction;
    setCorrection(next);
    await run("correction", () => api("/api/todos/settings", { method: "PATCH", body: JSON.stringify({ correction: next }) }));
  }

  const handleFolderCreated = (folderData) => run("folder", () => api("/api/todos/folders", { method: "POST", body: JSON.stringify(folderData) }));

  async function renameFolder(folder) {
    const name = await noyauPrompt(tr("todos.newFolderName"), { value: folder.name, confirmLabel: tr("common.rename") });
    if (!name?.trim() || name === folder.name) return;
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function removeFolder(folder) {
    setFolderToDelete(null);
    if (openFolder === folder.id) selectFolder(null);
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "DELETE" }));
  }

  return {
    unreachable,
    todos,
    folders,
    columns,
    correction,
    taskSettings,
    projectTasks,
    storage,
    busy,
    setBusy,
    error,
    setError,
    todoUndo,
    apply,
    load,
    run,
    createTodo,
    update,
    updateMany,
    removeMany,
    cyclePriority,
    addComment,
    removeComment,
    removeTodo,
    swipeRemoveTodo,
    undoSwipeRemove,
    markSeen,
    addColumn,
    renameColumn,
    toggleColumnEnabled,
    removeColumn,
    shiftColumn,
    startAgentOn,
    toggleCorrection,
    handleFolderCreated,
    renameFolder,
    removeFolder,
  };
}
