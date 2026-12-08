// SPDX-License-Identifier: AGPL-3.0-only
// A browser asked to connect from Noyau for Chrome: approve it right where the user is waited on (ask card, browser
// pane) instead of in Settings. Approve only if the code matches the one the extension's panel shows.
import React, { useCallback, useEffect, useState } from "react";
import { tr } from "../i18n.js";
import "./chrome-access-prompt.css";

const POLL_MS = 5000;

export function ChromeAccessPrompt({ api, onApproved = null }) {
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const load = useCallback(async () => {
    try { setRequests((await api("/api/extension/pair-requests"))?.requests || []); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);
  async function answer(id, approve) {
    setError("");
    setBusyId(id);
    try {
      await api(`/api/extension/pair-requests/${encodeURIComponent(id)}${approve ? "/approve" : ""}`, { method: approve ? "POST" : "DELETE" });
      if (approve) onApproved?.();
    } catch (failure) { setError(failure.message); }
    setBusyId("");
    await load();
  }
  if (!requests.length && !error) return null;
  return (
    <div className="chrome-access-prompt" data-testid="chrome-access-prompt">
      {requests.map((request) => (
        <div key={request.id} className="chrome-access-prompt-item" role="status">
          <span className="chrome-access-prompt-text">
            <strong>{tr("chromeExtension.inlineRequest")}</strong>
            <span> · {tr("chromeExtension.codeLabel")} <code data-testid="chrome-access-code">{request.code}</code></span>
          </span>
          <span className="chrome-access-prompt-actions">
            <button type="button" className="ny-btn" onClick={() => answer(request.id, false)} disabled={busyId === request.id}>{tr("chromeExtension.refuse")}</button>
            <button type="button" className="ny-btn ny-btn--primary" onClick={() => answer(request.id, true)} disabled={busyId === request.id} data-testid="chrome-access-approve">{tr("chromeExtension.approve")}</button>
          </span>
        </div>
      ))}
      {error && <p className="chrome-access-prompt-error" role="alert">{error}</p>}
    </div>
  );
}
