// SPDX-License-Identifier: AGPL-3.0-only
// The founder's one-tap approval of an agent's plan or irreversible action: two lines at first, everything on demand.
import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trCount } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { planStepCount } from "./plan-steps.js";

// Render it with key={confirm.id}: a new card starts collapsed.
export function ConfirmCard({ confirm, name, error, isBusy, onAnswer, onWatch }) {
  const textId = useId();
  const text = useRef(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClamped, setIsClamped] = useState(false);
  const short = confirm.short || confirm.summary;
  const steps = confirm.kind === "plan" ? planStepCount(confirm.summary) : 0;
  // The agent's short line never stands in for the full text silently: it can always be opened.
  const canExpand = isClamped || short !== confirm.summary;

  useLayoutEffect(() => {
    if (isExpanded) return undefined;
    const measure = () => setIsClamped(text.current.scrollHeight > text.current.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text.current);
    return () => observer.disconnect();
  }, [isExpanded, short]);

  return (
    <aside className="nyds-banner nyds-request nyds-confirm" role="alertdialog" aria-label={tr("screenControl.confirmTitle")} data-testid="screen-control-confirm">
      <strong className="nyds-confirm-title">{tr(`screenControl.confirm.${confirm.kind === "sign-in" ? "signIn" : confirm.kind}`, name)}</strong>
      <p ref={text} id={textId} className={`nyds-confirm-text${isExpanded ? " is-expanded" : ""}`} tabIndex={isExpanded ? 0 : undefined} data-testid="screen-control-confirm-text">{isExpanded ? confirm.summary : short}</p>
      {(isExpanded || !canExpand) && <small className="nyds-confirm-hint">{tr(confirm.kind === "plan" ? "screenControl.confirmPlanHint" : "screenControl.confirmHint")}</small>}
      {error && <small className="nyds-confirm-hint is-error" role="alert">{error}</small>}
      <div className="nyds-confirm-foot">
        {(steps > 0 || canExpand) && (
          <div className="nyds-confirm-more">
            {steps > 0 && <small data-testid="screen-control-confirm-steps">{trCount(steps, "screenControl.confirmStep", "screenControl.confirmSteps")}</small>}
            {canExpand && <Button variant="ghost" aria-expanded={isExpanded} aria-controls={textId} onClick={() => setIsExpanded(!isExpanded)} data-testid="screen-control-confirm-more">{tr(isExpanded ? "screenControl.confirmLess" : "screenControl.confirmMore")}</Button>}
          </div>
        )}
        <div className="nyds-confirm-actions">
          <Button icon={<AppIcon name="eye" size={14} />} disabled={isBusy} onClick={onWatch} data-testid="screen-control-confirm-watch">{tr("screenControl.watch")}</Button>
          <Button disabled={isBusy} onClick={() => onAnswer(false)} data-testid="screen-control-confirm-decline">{tr("screenControl.confirmDecline")}</Button>
          <Button variant="primary" busy={isBusy} onClick={() => onAnswer(true)} data-testid="screen-control-confirm-approve">{tr("screenControl.confirmApprove")}</Button>
        </div>
      </div>
    </aside>
  );
}
