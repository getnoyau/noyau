// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../app/api.js";

// Server lists a settled change may be missing from (a poll that left before it) before the list wins again.
const STALE_LISTS_ALLOWED = 2;
const isApplied = (todo, changes) => Object.entries(changes).every(([field, value]) => (todo[field] ?? null) === (value ?? null));

// Tasks shown by the calendar: the server list plus the changes made here, visible at once and dropped when the list has them.
// onApply receives the full task list a write answers with; without it, open screens are asked to reload.
export function useCalendarTasks({ todos, onApply }) {
  const [pending, setPending] = useState({});
  const [error, setError] = useState("");
  const queues = useRef(new Map());
  const draftCount = useRef(0);

  useEffect(() => {
    setPending((current) => {
      const next = {};
      let hasChanged = false;
      for (const [id, entry] of Object.entries(current)) {
        if (!entry.isSettled) { next[id] = entry; continue; }
        hasChanged = true;
        const todo = todos.find((item) => item.id === id);
        const isDone = entry.kind === "remove" ? !todo : Boolean(todo) && (entry.kind === "create" || isApplied(todo, entry.changes));
        if (!isDone && entry.lists < STALE_LISTS_ALLOWED) next[id] = { ...entry, lists: entry.lists + 1 };
      }
      return hasChanged ? next : current;
    });
  }, [todos]);

  const drop = (id) => setPending(({ [id]: _dropped, ...rest }) => rest);
  const settle = (id, version) => setPending((current) => (current[id]?.version === version ? { ...current, [id]: { ...current[id], isSettled: true, lists: 0 } } : current));

  const publish = useCallback((result) => {
    if (onApply && Array.isArray(result?.todos)) onApply(result);
    else window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
  }, [onApply]);

  // Writes on one task leave in order: a slow first move must not overwrite the next one.
  const send = (id, path, options, version) => {
    const run = (queues.current.get(id) || Promise.resolve()).then(() => api(path, options)).then((result) => {
      setError("");
      if (!result?.offlineQueued) settle(id, version);
      publish(result);
      return result;
    }, (reason) => {
      drop(id);
      setError(reason.message);
      return null;
    });
    queues.current.set(id, run);
    return run.finally(() => { if (queues.current.get(id) === run) queues.current.delete(id); });
  };

  // Shows a change without sending it (keyboard moves are sent once the keys rest).
  const preview = (id, changes) => {
    const version = {};
    setPending((current) => ({ ...current, [id]: { ...current[id], kind: current[id]?.kind || "update", changes: { ...current[id]?.changes, ...changes }, version, isSettled: false } }));
    return version;
  };
  const update = (id, changes) => send(id, `/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) }, preview(id, changes));
  const hide = (id) => setPending((current) => ({ ...current, [id]: { kind: "remove", changes: {}, version: "remove", isSettled: false } }));
  const remove = (id) => { hide(id); return send(id, `/api/todos/${encodeURIComponent(id)}`, { method: "DELETE" }, "remove"); };
  const create = async (fields) => {
    const localId = `calendar-draft-${draftCount.current += 1}`;
    setPending((current) => ({ ...current, [localId]: { kind: "create", changes: { status: "todo", ...fields }, isSaving: true, isSettled: false } }));
    try {
      const result = await api("/api/todos", { method: "POST", body: JSON.stringify(fields) });
      setError("");
      const id = result?.todo?.id || result?.localId;
      setPending(({ [localId]: draft, ...rest }) => (id ? { ...rest, [id]: { ...draft, isSaving: false, isSettled: !result?.offlineQueued, lists: 0 } } : rest));
      publish(result);
      return id;
    } catch (reason) {
      drop(localId);
      setError(reason.message);
      return null;
    }
  };

  const tasks = useMemo(() => {
    const known = new Set(todos.map((todo) => todo.id));
    const created = Object.entries(pending).filter(([id, entry]) => entry.kind === "create" && !known.has(id)).map(([id, entry]) => ({ id, isSaving: entry.isSaving, ...entry.changes }));
    const merged = todos.filter((todo) => pending[todo.id]?.kind !== "remove").map((todo) => (pending[todo.id] ? { ...todo, ...pending[todo.id].changes } : todo));
    return [...merged, ...created];
  }, [todos, pending]);

  return { tasks, error, clearError: () => setError(""), preview, update, create, hide, restore: drop, remove };
}
