// SPDX-License-Identifier: AGPL-3.0-only
// Where a Stop shows: this agent is paused, and one tap lets it go on.
import React, { useState } from "react";
import { tr } from "../i18n.js";
import { errorKey } from "./setup-steps.js";
import { publishComputer, useComputer } from "./setup-store.js";
import "./screen-control.css";

export const useIsPaused = (sessionId) => Boolean(useComputer()?.off?.some((agent) => agent.paused && agent.sessionId === sessionId));

export function PausedCard({ api, sessionId, name }) {
  const computer = useComputer();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  if (!useIsPaused(sessionId)) return null;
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
      <strong>{tr("screenControl.pausedTitle", name || tr("common.agent"))}</strong>
      <small>{tr("screenControl.pausedBody")}</small>
      {error && <small className="error-text" role="alert">{error}</small>}
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={resume} data-testid="screen-control-resume">{tr("screenControl.resume")}</button>
    </aside>
  );
}
