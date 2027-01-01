// SPDX-License-Identifier: AGPL-3.0-only
// On a phone: the small sign in the header, and the sheet it opens. Who has the screen, the approved plan, what was just done, and Stop.
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { BottomSheet } from "../mobile/bottom-sheet.jsx";
import { Button } from "../ui/button.jsx";
import { ModalButton } from "../ui/modal.jsx";
import { PhoneSign } from "./pill-slot.jsx";
import { approvedPlan, planSteps } from "./plan-steps.js";
import { screenStepLabel } from "./screen-steps.js";
import { stopKeyName } from "./stop-keys.js";
import { ModeSelect, StopActionButton, supervisionLine } from "./supervision.jsx";

// The plan is in the agent's log only: read when the sheet opens, and again when another one is approved.
function usePlanSteps({ api, sessionId, isWanted }) {
  const [steps, setSteps] = useState([]);
  useEffect(() => {
    if (!isWanted) { setSteps([]); return undefined; }
    let isCurrent = true;
    api(`/api/sessions/${encodeURIComponent(sessionId)}/screen`)
      .then((reply) => { if (isCurrent) setSteps(planSteps(approvedPlan(reply?.history))); })
      .catch(() => { if (isCurrent) setSteps([]); });
    return () => { isCurrent = false; };
  }, [api, sessionId, isWanted]);
  return steps;
}

export function PhoneScreenSign({ active, title, isOpen, onOpen }) {
  const tone = `${active.controller === "agent" ? " is-agent" : ""}${active.unattended ? " is-unattended" : ""}${active.pendingStop ? " is-next" : ""}`;
  return (
    <PhoneSign>
      <button type="button" className={`nyds-sign${tone}`} aria-haspopup="dialog" aria-expanded={isOpen} aria-label={title} title={title} onClick={onOpen} data-testid="screen-control-sign" data-controller={active.controller}>
        <AppIcon name="screen" size={20} /><i aria-hidden="true" />
      </button>
    </PhoneSign>
  );
}

export function PhoneScreenSheet({ api, active, title, error, isBusy, onClose, onWatch, onStop, onStopAction, onMode, onControl, onUnattended }) {
  const isAgentDriving = active.controller === "agent";
  const steps = usePlanSteps({ api, sessionId: active.sessionId, isWanted: Boolean(active.planApproved) });
  return (
    <BottomSheet open onClose={onClose} title={title} className="nyds-sheet" footer={
      <ModalButton variant="danger" className="nyds-sheet-stop" disabled={isBusy} title={tr("screenControl.stopHint", stopKeyName())} onClick={onStop} data-testid="screen-control-banner-stop"><AppIcon name="stop" size={16} /><span>{tr("screenControl.stop")}</span></ModalButton>
    }>
      {active.pendingStop && <StopActionButton className="nyds-sheet-stop-action" isBusy={isBusy} onStop={onStopAction} />}
      {error && <p className="nyds-sheet-error" role="alert">{error}</p>}
      {isAgentDriving && <p className={`nyds-sheet-status${active.unattended ? " is-unattended" : ""}`} role="status" data-testid="screen-control-next">{supervisionLine(active)}</p>}
      {steps.length > 0 && <section className="nyds-sheet-plan" aria-label={tr("screenControl.plan")} data-testid="screen-control-plan">
        <h3>{tr("screenControl.plan")}</h3>
        <ol>{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      </section>}
      {active.step && <p className="nyds-sheet-last"><span>{tr("screenControl.lastAction")}</span><strong>{screenStepLabel(active.step)}</strong></p>}
      <div className="nyds-sheet-actions">
        <Button size="lg" icon={<AppIcon name="eye" size={16} />} onClick={onWatch} data-testid="screen-control-banner-open">{tr("screenControl.watchScreen")}</Button>
        <Button size="lg" busy={isBusy} onClick={onControl} data-testid="screen-control-banner-control">{tr(isAgentDriving ? "screenControl.takeBack" : "screenControl.giveBack")}</Button>
      </div>
      <ModeSelect mode={active.mode} agent={{ sessionId: active.sessionId, name: active.name, onDone: onUnattended }} isBusy={isBusy} onChange={onMode} isInSheet />
    </BottomSheet>
  );
}
