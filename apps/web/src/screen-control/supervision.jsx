// SPDX-License-Identifier: AGPL-3.0-only
// How closely the founder follows an agent on the screen: the conversation's mode, the action about to run, and its Stop.
import React from "react";
import { tr } from "../i18n.js";

export function ModeSelect({ mode, isBusy, onChange, label = tr("screenControl.mode"), testId = "screen-control-mode" }) {
  return (
    <select className="nyds-mode" value={mode || "supervised"} disabled={isBusy} onChange={(event) => onChange(event.target.value)} aria-label={label} title={tr("screenControl.modeHint")} data-testid={testId}>
      <option value="supervised">{tr("screenControl.modeSupervised")}</option>
      <option value="autonomous">{tr("screenControl.modeAutonomous")}</option>
    </select>
  );
}

export function StopActionButton({ isBusy, onStop }) {
  return <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} onClick={onStop} data-testid="screen-control-stop-action">{tr("screenControl.stopAction")}</button>;
}

// One line: the action about to run, else where the plan stands. Autonomous has neither.
export function supervisionLine({ mode, planApproved: isPlanApproved, pendingStop }) {
  if (pendingStop) return tr("screenControl.nextAction", pendingStop.label);
  if (mode === "autonomous") return tr("screenControl.noPlanNeeded");
  return tr(isPlanApproved ? "screenControl.planApproved" : "screenControl.planMissing");
}

// In the live view: always there while the agent drives, so nothing moves under the pointer when an action comes up.
export function SupervisionBar({ state, isBusy, onMode, onStopAction }) {
  return (
    <div className="nyds-supervision" data-testid="screen-control-supervision">
      <ModeSelect mode={state.mode} isBusy={isBusy} onChange={onMode} />
      <span className={`nyds-supervision-line${state.pendingStop ? " is-next" : ""}`} role="status" data-testid="screen-control-next">{supervisionLine(state)}</span>
      {state.pendingStop && <StopActionButton isBusy={isBusy} onStop={onStopAction} />}
    </div>
  );
}
