// SPDX-License-Identifier: AGPL-3.0-only
// Where a Stop shows: this agent is paused, and one tap lets it go on.
import React, { useState } from "react";
import { tr } from "../i18n.js";
import { errorKey } from "./setup-steps.js";
import { publishComputer, useComputer } from "./setup-store.js";
import "./screen-control.css";

const usePaused = (sessionId) => useComputer()?.off?.find((agent) => agent.paused && agent.sessionId === sessionId) || null;
export const useIsPaused = (sessionId) => Boolean(usePaused(sessionId));

export function PausedCard({ api, sessionId, name }) {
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
  return (
    <aside className="computer-setup-card screen-paused-card" data-testid="screen-paused-card">
      <strong>{tr(paused.byName === undefined ? "screenControl.pausedTitle" : "screenControl.pausedByTitle", name || paused.name || tr("common.agent"))}</strong>
      <small>{tr("screenControl.pausedBody")}</small>
      {paused.unsaved && <small className="error-text" role="alert">{tr("screenControl.pauseNotSaved")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={resume} data-testid="screen-control-resume">{tr("screenControl.resume")}</button>
    </aside>
  );
}
