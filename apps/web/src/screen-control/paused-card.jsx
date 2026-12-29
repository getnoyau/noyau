// SPDX-License-Identifier: AGPL-3.0-only
// This agent is paused, and one tap lets it go on. In the conversation it only says what a Stop just did: `closable`.
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { errorKey } from "./setup-steps.js";
import { publishComputer, useComputer } from "./setup-store.js";
import "./screen-control.css";

const usePaused = (sessionId) => useComputer()?.off?.find((agent) => agent.paused && agent.sessionId === sessionId) || null;
export const useIsPaused = (sessionId) => Boolean(usePaused(sessionId));
/** The person stopped this agent, and has neither written to it nor closed the card since. */
export const useStopNotice = (sessionId) => Boolean(usePaused(sessionId)?.notice);

export function PausedCard({ api, sessionId, name, closable = false }) {
  const computer = useComputer();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const paused = usePaused(sessionId);
  if (!paused) return null;
  async function resume() {
    setIsBusy(true);
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/screen/resume`, { method: "POST" });
      publishComputer({ ...computer, off: computer.off.filter((agent) => agent.sessionId !== sessionId) });
    } catch (failure) {
      setError(tr(errorKey(failure)));
    } finally {
      setIsBusy(false);
    }
  }
  async function close() {
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/screen/hide-notice`, { method: "POST" });
      publishComputer({ ...computer, off: computer.off.map((agent) => (agent.sessionId === sessionId ? { ...agent, notice: false } : agent)) });
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  const title = <strong>{tr(paused.byName === undefined ? "screenControl.pausedTitle" : "screenControl.pausedByTitle", name || paused.name || tr("common.agent"))}</strong>;
  return (
    <aside className="computer-setup-card screen-paused-card" data-testid="screen-paused-card">
      {closable ? (
        <div className="screen-paused-head">
          {title}
          <button type="button" className="ny-btn" aria-label={tr("common.close")} title={tr("common.close")} onClick={close} data-testid="screen-paused-close"><AppIcon name="close" size={14} /></button>
        </div>
      ) : title}
      <small>{tr("screenControl.pausedBody")}</small>
      {paused.unsaved && <small className="error-text" role="alert">{tr("screenControl.pauseNotSaved")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={resume} data-testid="screen-control-resume">{tr("screenControl.resume")}</button>
    </aside>
  );
}
