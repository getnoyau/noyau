// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks to change or archive a constraint, or a fact a person chose, of its project: it stays in force until a person answers.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { factTerms } from "../views/projects/fact-labels.js";
import "../google-approvals.css";

const REFRESH_MS = 10_000;

export const memoryRequestTitle = (item) => tr(item.request.action === "archive" ? "memoryRequest.liftTitle" : "memoryRequest.changeTitle", item.request.by.name || tr("memoryRequest.agent"));

// This agent's requests, polled while visible.
export function useMemoryRequests(api, sessionId, { enabled = true } = {}) {
  const [pending, setPending] = useState([]);
  const [deciding, setDeciding] = useState("");
  const [errors, setErrors] = useState({});
  const load = useCallback(() => api(`/api/memory-requests?session=${encodeURIComponent(sessionId)}`).then((data) => setPending(data?.requests || [])).catch(() => {}), [api, sessionId]);
  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load, enabled]);

  // `at` names the request that was read: a newer one is never approved in its place.
  const decide = useCallback(async (item, isApproved) => {
    setDeciding(item.id);
    setErrors((all) => ({ ...all, [item.id]: "" }));
    try {
      await api(`/api/memory-requests/${encodeURIComponent(sessionId)}/${encodeURIComponent(item.id)}`, { method: "POST", body: JSON.stringify({ isApproved, at: item.request.at }) });
      setPending((list) => list.filter((other) => other.id !== item.id));
    } catch (failure) {
      setErrors((all) => ({ ...all, [item.id]: failure.message }));
      await load();
    } finally { setDeciding(""); }
  }, [api, sessionId, load]);
  return { pending, decide, deciding, errors };
}

export function MemoryRequestCard({ item, isBusy = false, error = "", onDecide }) {
  const title = memoryRequestTitle(item);
  const isLift = item.request.action === "archive";
  const [termsNow, termsAfter] = [factTerms(item), isLift ? "" : factTerms(item.request)];
  return (
    <section className="agent-chat-secret-card" aria-label={title} data-testid="memory-request-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="archive" size={15} /><strong>{title}</strong></span>
        <span className="agent-chat-secret-badge">{tr("memoryRequest.badge")}</span>
      </div>
      <dl className="google-approval-fields">
        <div><dt>{tr("memoryRequest.current")}</dt><dd>{item.text}</dd></div>
        <div><dt>{tr("memoryRequest.after")}</dt><dd>{isLift ? tr("memoryRequest.lifted") : item.request.text}</dd></div>
        {termsAfter && termsAfter !== termsNow && <div><dt>{tr("projectMemory.kind")}</dt><dd>{termsNow} → {termsAfter}</dd></div>}
      </dl>
      <p className="agent-chat-secret-badge plugin-connect-note">{tr("memoryRequest.note")}</p>
      {error && <p className="agent-chat-secret-error" role="alert">{error}</p>}
      <div className="agent-chat-secret-row google-approval-actions">
        <button type="button" className="ghost agent-chat-secret-decline" disabled={isBusy} onClick={() => onDecide(item, false)}>{tr("memoryRequest.keep")}</button>
        <button type="button" className="primary agent-chat-secret-save" disabled={isBusy} onClick={() => onDecide(item, true)}>{isBusy ? tr("common.working") : tr(isLift ? "memoryRequest.lift" : "memoryRequest.change")}</button>
      </div>
    </section>
  );
}
