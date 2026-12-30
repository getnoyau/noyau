// SPDX-License-Identifier: AGPL-3.0-only
// The founder's one-tap approval of an agent's plan or irreversible action: two lines at first, everything on demand.
import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trCount } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { planStepCount } from "./plan-steps.js";
import { stopKeyName } from "./stop-keys.js";
import { taskStepLabel } from "./task-steps.js";

// Render it with key={confirm.id}: a new card starts collapsed. Without onWatch the screen is already in view.
export function ConfirmCard({ confirm, name, error, isBusy, onAnswer, onWatch }) {
  const textId = useId();
  const text = useRef(null);
  // The steps of a small task are always whole: that list is what is approved.
  const task = confirm.steps || null;
  const [isExpanded, setIsExpanded] = useState(Boolean(task));
  const [isClamped, setIsClamped] = useState(false);
  const isPlan = confirm.kind === "plan";
  // Only a plan may lead with the agent's own words, labelled; an irreversible action always shows its real text.
  const agentSummary = isPlan && confirm.short ? confirm.short : "";
  const preview = agentSummary || confirm.summary;
  const steps = isPlan ? planStepCount(confirm.summary) : 0;
  const canExpand = !task && (isClamped || Boolean(agentSummary));

  useLayoutEffect(() => {
    if (isExpanded) return undefined;
    const measure = () => setIsClamped(text.current.scrollHeight > text.current.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text.current);
    return () => observer.disconnect();
  }, [isExpanded, preview]);

  return (
    <aside className={`nyds-banner nyds-request nyds-confirm${task ? " nyds-task" : ""}`} role="alertdialog" aria-label={tr("screenControl.confirmTitle")} data-testid="screen-control-confirm">
      <strong className="nyds-confirm-title">{tr(`screenControl.confirm.${confirm.kind === "sign-in" ? "signIn" : confirm.kind}`, name)}</strong>
      {agentSummary && !isExpanded && <small className="nyds-confirm-hint" data-testid="screen-control-confirm-agent-summary">{tr("screenControl.confirmAgentSummary")}</small>}
      {task && (
        <div className="nyds-task-body" role="group" aria-label={tr("screenControl.task.steps")} tabIndex={0} data-testid="screen-control-task">
          <p>{confirm.summary}</p>
          <ol>{task.map((step, index) => <li key={index}>{taskStepLabel(step)}</li>)}</ol>
        </div>
      )}
      {!task && <p ref={text} id={textId} className={`nyds-confirm-text${isExpanded ? " is-expanded" : ""}`} tabIndex={isExpanded ? 0 : undefined} data-testid="screen-control-confirm-text">{isExpanded ? confirm.summary : preview}</p>}
      {(!isPlan || isExpanded || !canExpand) && <small className="nyds-confirm-hint" data-testid="screen-control-confirm-hint">{tr(task ? "screenControl.task.hint" : isPlan ? "screenControl.confirmPlanHint" : "screenControl.confirmHint", stopKeyName())}</small>}
      {error && <small className="nyds-confirm-hint is-error" role="alert">{error}</small>}
      <div className="nyds-confirm-foot">
        {(steps > 0 || canExpand) && (
          <div className="nyds-confirm-more">
            {steps > 0 && <small data-testid="screen-control-confirm-steps">{trCount(steps, "screenControl.confirmStep", "screenControl.confirmSteps")}</small>}
            {canExpand && <Button variant="ghost" aria-expanded={isExpanded} aria-controls={textId} onClick={() => setIsExpanded(!isExpanded)} data-testid="screen-control-confirm-more">{tr(isExpanded ? "screenControl.confirmLess" : "screenControl.confirmMore")}</Button>}
          </div>
        )}
        <div className="nyds-confirm-actions">
          {onWatch && <Button icon={<AppIcon name="eye" size={14} />} disabled={isBusy} onClick={onWatch} data-testid="screen-control-confirm-watch">{tr("screenControl.watch")}</Button>}
          <Button disabled={isBusy} onClick={() => onAnswer(false)} data-testid="screen-control-confirm-decline">{tr("screenControl.confirmDecline")}</Button>
          <Button variant="primary" busy={isBusy} onClick={() => onAnswer(true)} data-testid="screen-control-confirm-approve">{tr("screenControl.confirmApprove")}</Button>
        </div>
      </div>
    </aside>
  );
}
