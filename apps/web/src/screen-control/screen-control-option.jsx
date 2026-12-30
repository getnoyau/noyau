// SPDX-License-Identifier: AGPL-3.0-only
// Agent and project settings: who may use the computer's real screen. Off by default, reserved for the computer owner.
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { commandIn, errorKey, unavailableKey } from "./setup-steps.js";
import { stopKeyName } from "./stop-keys.js";
import { ModeSelect, unattendedLine } from "./supervision.jsx";
import "./screen-control.css";

// The switch applies at once, apart from the form's Save: turning it off must stop a running agent right away.
// kind: "sessions" (one agent) or "projects" (all the agents of a project).
export function ScreenControlOption({ api, kind = "sessions", id, name = "" }) {
  const [status, setStatus] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const base = `/api/${kind}/${encodeURIComponent(id)}/screen`;
  useEffect(() => {
    let isActive = true;
    // Anyone but the computer owner is refused: the option is simply not theirs to see.
    api(base).then((next) => { if (isActive) setStatus(next); }).catch(() => {});
    return () => { isActive = false; };
  }, [api, base]);

  async function toggle(event) {
    const isEnabled = event.target.checked;
    setIsBusy(true);
    setError("");
    try { setStatus(await api(`${base}/enabled`, { method: "PUT", body: JSON.stringify({ enabled: isEnabled }) })); } catch (failure) { setError(tr(errorKey(failure))); } finally { setIsBusy(false); }
  }

  async function resume() {
    setIsBusy(true);
    setError("");
    try { setStatus(await api(`${base}/resume`, { method: "POST" })); } catch (failure) { setError(tr(errorKey(failure))); } finally { setIsBusy(false); }
  }

  const reload = () => api(base).then(setStatus).catch(() => {});
  async function setMode(mode) {
    setIsBusy(true);
    setError("");
    try { await api(`${base}/mode`, { method: "PUT", body: JSON.stringify({ mode }) }); await reload(); } catch (failure) { setError(tr(errorKey(failure))); } finally { setIsBusy(false); }
  }

  if (typeof status?.enabled !== "boolean") return null;
  const isOffered = status.available || status.enabled;
  const isProject = kind === "projects";
  const toggleProps = { type: "checkbox", checked: status.enabled, disabled: isBusy || !isOffered, onChange: toggle };
  return (
    <>
      <label className="checkbox-option" data-testid="screen-control-option">
        {!isProject && <input {...toggleProps} />}
        <span><strong>{tr("screenControl.optionTitle")}</strong><small>{isOffered ? tr(status.paused ? "screenControl.pausedHint" : isProject ? "screenControl.projectHint" : status.source === "all" ? "screenControl.fromAllHint" : "screenControl.optionHint", stopKeyName()) : status.reason ? tr(unavailableKey(status.reason), commandIn(status.message)) : status.message}</small></span>
        {isProject && <input {...toggleProps} role="switch" className="project-switch" />}
      </label>
      {status.paused && <button type="button" className="ny-btn screen-option-resume" disabled={isBusy} aria-busy={isBusy} onClick={resume} data-testid="screen-control-option-resume">{tr("screenControl.resume")}</button>}
      {!isProject && status.enabled && status.mode && (
        <div className="nyds-option-mode" data-testid="screen-control-option-mode">
          <span><strong>{tr("screenControl.mode")}</strong><small className={status.unattended ? "is-unattended" : ""}>{status.unattended ? unattendedLine(status.unattended) : tr("screenControl.modeHint")}</small></span>
          <ModeSelect mode={status.mode} agent={{ sessionId: id, name, onDone: reload }} isBusy={isBusy} onChange={setMode} testId="screen-control-option-mode-select" />
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}
