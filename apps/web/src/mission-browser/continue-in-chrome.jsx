// SPDX-License-Identifier: AGPL-3.0-only
// "Continue in my Chrome": the page opens in the user's own Chrome on their computer (paired Noyau for Chrome), where
// bot checks pass; they watch and drive it from here, then hand back. The agent never reaches that tab.
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./continue-in-chrome.css";

export const HANDOVER_EVENT = "noyau:browser-handover";

export { suitsUserChrome } from "./user-chrome.js";

export function announceHandover(sessionId, on) {
  window.dispatchEvent(new CustomEvent(HANDOVER_EVENT, { detail: { sessionId, on } }));
}

export function ContinueInChrome({ api, sessionId, url = "", isPrimary = false, onStarted = null }) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(null);
  async function start() {
    setIsBusy(true);
    setError(null);
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/browser/handover`, { method: "POST", body: JSON.stringify(/^https?:\/\//i.test(url) ? { url } : {}) });
      announceHandover(sessionId, true);
      onStarted?.();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsBusy(false);
    }
  }
  return (
    <>
      <button type="button" className={`ny-btn continue-in-chrome${isPrimary ? " ny-btn--primary" : ""}`} onClick={start} disabled={isBusy} aria-busy={isBusy} data-testid="continue-in-chrome">
        <AppIcon name="globe" size={14} />
        <span>{tr("missionBrowser.continueInChrome")}</span>
      </button>
      {error && <p className="continue-in-chrome-error" role="alert">{error}</p>}
    </>
  );
}
