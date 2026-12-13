// SPDX-License-Identifier: AGPL-3.0-only
// "Continue in my Chrome": the page opens in the user's own Chrome on their computer (paired Noyau for Chrome), where
// bot checks pass; they watch and drive it from here, then hand back. The agent never reaches that tab.
// A browser still waiting to connect is approved right here (the code must match its panel), then the page opens.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./continue-in-chrome.css";
import "./chrome-access-prompt.css";

export const HANDOVER_EVENT = "noyau:browser-handover";
const REQUESTS_POLL_MS = 5000;

export { suitsUserChrome } from "./user-chrome.js";

export function announceHandover(sessionId, on) {
  window.dispatchEvent(new CustomEvent(HANDOVER_EVENT, { detail: { sessionId, on } }));
}

// paired: the server knows a Chrome of this user (listening or asleep). available: offer Chrome at all.
export function useUserChrome({ api, sessionId, url = "", paired = false, onStarted = null }) {
  const [requests, setRequests] = useState([]);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const [needsApproval, setNeedsApproval] = useState(false);
  const isPaired = paired || approved;
  const load = useCallback(async () => {
    try { setRequests((await api("/api/extension/pair-requests"))?.requests || []); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    if (isPaired || !api) return undefined;
    void load();
    const timer = setInterval(() => { void load(); }, REQUESTS_POLL_MS);
    return () => clearInterval(timer);
  }, [isPaired, api, load]);

  const start = useCallback(async () => {
    setBusy("start");
    setError(null);
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/browser/handover`, { method: "POST", body: JSON.stringify(/^https?:\/\//i.test(url) ? { url } : {}) });
      announceHandover(sessionId, true);
      onStarted?.();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }, [api, sessionId, url, onStarted]);

  async function answer(id, approve, code = "") {
    setBusy(id);
    setError(null);
    try {
      await api(`/api/extension/pair-requests/${encodeURIComponent(id)}${approve ? "/approve" : ""}`, { method: approve ? "POST" : "DELETE", ...(code ? { body: JSON.stringify({ code }) } : {}) });
    } catch (failure) {
      setError(failure.message);
      setBusy("");
      return load();
    }
    setBusy("");
    if (!approve) return load();
    setApproved(true);
    setRequests([]);
    return start();
  }

  return {
    available: Boolean(api && (isPaired || requests.length)),
    isPaired,
    requests: isPaired ? [] : requests,
    busy,
    error,
    needsApproval,
    // Not connected yet: the code has to be checked first, so Continue points at the approval.
    continue: () => (isPaired ? start() : setNeedsApproval(true)),
    approve: (id, code) => answer(id, true, code),
    refuse: (id) => answer(id, false),
  };
}

// Browsers waiting for approval, and why Continue failed; the Continue button itself sits in the caller's action row.
export function ChromeRequests({ chrome }) {
  const [codes, setCodes] = useState({});
  if (!chrome.requests.length && !chrome.error) return null;
  return (
    <div className="chrome-choice" data-testid="chrome-choice">
      {chrome.requests.map((request) => (
        <div key={request.id} className={`chrome-access-prompt-item${chrome.needsApproval ? " is-asked" : ""}`} role="status" data-testid="chrome-access-prompt">
          <span className="chrome-access-prompt-text">
            <strong>{tr("chromeExtension.inlineRequest")}</strong>
            {request.code
              ? <span> · {tr("chromeExtension.codeLabel")} <code data-testid="chrome-access-code">{request.code}</code></span>
              : <input className="chrome-access-prompt-input" aria-label={tr("chromeExtension.typeCode")} placeholder={tr("chromeExtension.typeCode")} autoComplete="off" spellCheck="false" maxLength={9} value={codes[request.id] || ""} onChange={(event) => setCodes({ ...codes, [request.id]: event.target.value })} data-testid="chrome-access-input" />}
            {chrome.needsApproval && request.code && <small className="chrome-access-prompt-hint">{tr("chromeExtension.approveFirst")}</small>}
          </span>
          <span className="chrome-access-prompt-actions">
            {request.code && <button type="button" className="ny-btn" onClick={() => chrome.refuse(request.id)} disabled={Boolean(chrome.busy)}>{tr("chromeExtension.refuse")}</button>}
            <button type="button" className="ny-btn ny-btn--primary" onClick={() => chrome.approve(request.id, codes[request.id])} disabled={Boolean(chrome.busy) || (!request.code && !codes[request.id]?.trim())} data-testid="chrome-access-approve">{tr("chromeExtension.approve")}</button>
          </span>
        </div>
      ))}
      {chrome.error && <p className="continue-in-chrome-error" role="alert">{chrome.error}</p>}
    </div>
  );
}

// One button whether the page still has to open in the user's Chrome or already does (then it only shows it).
export function ContinueInChromeButton({ onClick, busy = "" }) {
  return (
    <button type="button" className="ny-btn ny-btn--primary continue-in-chrome" onClick={onClick} disabled={Boolean(busy)} aria-busy={busy === "start"} data-testid="continue-in-chrome">
      <AppIcon name="globe" size={14} />
      <span>{tr(busy === "start" ? "missionBrowser.openingInChrome" : "missionBrowser.continueInChrome")}</span>
    </button>
  );
}
