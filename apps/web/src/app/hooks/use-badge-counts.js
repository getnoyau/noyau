// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { api } from "../api.js";

const TODO_UNREAD_POLL_MS = 10_000;

// The « Shares » entry only appears when something is shared, with me or by me.
export function useShareCount({ auth, offlineMode, profileId }) {
  const [shareCount, setShareCount] = useState(0);
  useEffect(() => {
    if (!auth || offlineMode) return undefined;
    const refresh = () => api("/api/shares").then((value) => setShareCount((value.withMe?.length || 0) + (value.byMe?.length || 0))).catch(() => {});
    refresh();
    window.addEventListener("noyau:shares-changed", refresh);
    return () => window.removeEventListener("noyau:shares-changed", refresh);
  }, [auth, offlineMode, profileId]);
  return { shareCount, setShareCount };
}

// Unread task changes, shown as the Tasks tab badge.
// Founder actions waiting across the playbooks in progress.
export function usePlaybookAttention({ auth, profileId }) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!auth) return undefined;
    let disposed = false;
    const load = () => { if (!document.hidden) api("/api/playbooks/attention").then((result) => { if (!disposed) setLeft(result.left || 0); }).catch(() => {}); };
    load();
    const timer = setInterval(load, TODO_UNREAD_POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [auth, profileId]);
  return left;
}

// Questions of mission boards the person can answer: the only thing the Missions entry counts.
export function useMissionQuestions({ auth, profileId }) {
  const [questions, setQuestions] = useState(0);
  useEffect(() => {
    if (!auth) return undefined;
    let disposed = false;
    const load = () => { if (!document.hidden) api("/api/missions/attention").then((result) => { if (!disposed) setQuestions(result.questions || 0); }).catch(() => {}); };
    load();
    const timer = setInterval(load, TODO_UNREAD_POLL_MS);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("noyau:missions", load);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener("visibilitychange", load); window.removeEventListener("noyau:missions", load); };
  }, [auth, profileId]);
  return questions;
}

export function useTodoUnread({ auth, profileId }) {
  const [todoUnread, setTodoUnread] = useState(0);
  useEffect(() => {
    if (!auth) return undefined;
    let disposed = false;
    const load = () => api("/api/todos/unread").then((result) => { if (!disposed) setTodoUnread(result.unread || 0); }).catch(() => {});
    const loadIfVisible = () => { if (!document.hidden) load(); };
    load();
    const timer = setInterval(loadIfVisible, TODO_UNREAD_POLL_MS);
    document.addEventListener("visibilitychange", loadIfVisible);
    const setDirectly = (event) => { if (!disposed && typeof event.detail === "number") setTodoUnread(event.detail); };
    window.addEventListener("noyau:todos", load);
    window.addEventListener("noyau:todos-unread", setDirectly);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", loadIfVisible);
      window.removeEventListener("noyau:todos", load);
      window.removeEventListener("noyau:todos-unread", setDirectly);
    };
  }, [auth, profileId]);
  return todoUnread;
}
