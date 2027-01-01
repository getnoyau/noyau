// SPDX-License-Identifier: AGPL-3.0-only
// What an agent asks its owner on a card of the conversation, polled while the page is visible.
import { useCallback, useEffect, useState } from "react";

const REFRESH_MS = 10_000;

// path: where this kind of request is read and answered. One that failed stays until the owner closes it.
export function useAgentRequests(api, path, sessionId, { enabled = true } = {}) {
  const [requests, setRequests] = useState([]);
  const [failed, setFailed] = useState([]);
  const [deciding, setDeciding] = useState("");
  const [errors, setErrors] = useState({});
  const load = useCallback(() => api(`${path}?session=${encodeURIComponent(sessionId)}`).then((data) => setRequests((data?.requests || []).filter((item) => item.status === "pending"))).catch(() => {}), [api, path, sessionId]);
  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load, enabled]);

  // body: sent with the answer. prepare(): runs first, and its failure keeps the request.
  const decide = async (request, isAllowed, { body = {}, prepare = null } = {}) => {
    setDeciding(request.id);
    setErrors((all) => ({ ...all, [request.id]: "" }));
    try {
      await prepare?.();
      const { request: next } = await api(`${path}/${encodeURIComponent(request.id)}/${isAllowed ? "allow" : "refuse"}`, { method: "POST", body: JSON.stringify(body) });
      setRequests((list) => list.filter((item) => item.id !== next.id));
      if (next.status === "failed") setFailed((list) => [...list, next]);
      // What was prepared goes on in its own page.
      if (next.open?.run) window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?view=playbooks&project=${encodeURIComponent(next.project.id)}&run=${encodeURIComponent(next.open.run)}` } }));
    } catch (failure) {
      // "outdated": the card itself comes back with what it does now.
      if (failure.body?.code !== "outdated") setErrors((all) => ({ ...all, [request.id]: failure.message }));
      await load();
    } finally { setDeciding(""); }
  };
  const close = (id) => setFailed((list) => list.filter((item) => item.id !== id));
  return { pending: requests, failed, decide, deciding, errors, close };
}
