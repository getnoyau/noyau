// SPDX-License-Identifier: AGPL-3.0-only
// How closely the founder follows an agent on the screen: the conversation's mode, the action about to run, and its Stop.
import React from "react";
import { tr } from "../i18n.js";
import { askUnattended } from "./unattended.jsx";

const UNATTENDED = "unattended";

// agent ({ sessionId, name, onDone }): this one agent's mode, so "Full autonomy" is offered; it opens its own confirmation.
export function ModeSelect({ mode, isBusy, onChange, agent = null, label = tr("screenControl.mode"), testId = "screen-control-mode" }) {
  return (
    <select className="nyds-mode" value={mode || "supervised"} disabled={isBusy} onChange={(event) => (event.target.value === UNATTENDED ? askUnattended(agent) : onChange(event.target.value))} aria-label={label} title={tr("screenControl.modeHint")} data-testid={testId}>
      <option value="supervised">{tr("screenControl.modeSupervised")}</option>
      <option value="autonomous">{tr("screenControl.modeAutonomous")}</option>
      {agent && <option value={UNATTENDED}>{tr("screenControl.modeUnattended")}</option>}
    </select>
  );
}

export function StopActionButton({ isBusy, onStop }) {
  return <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} onClick={onStop} data-testid="screen-control-stop-action">{tr("screenControl.stopAction")}</button>;
}

// One line: the action about to run, else where the plan stands. Autonomous has neither, and "Full autonomy" says when it ends.
export function unattendedLine({ untilMs, pays: isPaying }) {
  if (!untilMs) return tr(isPaying ? "screenControl.unattended.offPays" : "screenControl.unattended.offAsks");
  return tr(isPaying ? "screenControl.unattended.untilPays" : "screenControl.unattended.untilAsks", new Date(untilMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
}

export function supervisionLine({ mode, unattended, planApproved: isPlanApproved, pendingStop }) {
  if (unattended) return unattendedLine(unattended);
  if (pendingStop) return tr("screenControl.nextAction", pendingStop.label);
  if (mode === "autonomous") return tr("screenControl.noPlanNeeded");
  return tr(isPlanApproved ? "screenControl.planApproved" : "screenControl.planMissing");
}

// In the live view: always there while the agent drives, so nothing moves under the pointer when an action comes up.
export function SupervisionBar({ state, agent, isBusy, onMode, onStopAction }) {
  return (
    <div className="nyds-supervision" data-testid="screen-control-supervision">
      <ModeSelect mode={state.mode} agent={agent} isBusy={isBusy} onChange={onMode} />
      <span className={`nyds-supervision-line${state.pendingStop ? " is-next" : ""}${state.unattended ? " is-unattended" : ""}`} role="status" data-testid="screen-control-next">{supervisionLine(state)}</span>
      {state.pendingStop && <StopActionButton isBusy={isBusy} onStop={onStopAction} />}
    </div>
  );
}
