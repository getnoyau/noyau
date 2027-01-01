// SPDX-License-Identifier: AGPL-3.0-only
// The mission the agent is on, how far it is and its current step. A click lists every step; a finished one can be closed.
// On a computer, a strip under the thread header; on a phone, one line above the message field, which also holds the agent's own steps.
import React, { Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { IconButton } from "../ui/icon-button.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { StepProgress } from "../ui/step-progress.jsx";
import { useDismiss } from "../use-dismiss.js";
import { BottomSheet } from "../mobile/bottom-sheet.jsx";
import { Button } from "../ui/button.jsx";
import { PlanSteps } from "../conversation/conversation-workbench.jsx";
import "./mission-strip.css";

const MissionDetails = lazyPart(() => import("./mission-details.jsx"));

// The mission to show, and how the person puts a finished one away.
function useShownMission(mission, api) {
  const [closedId, setClosedId] = useState(null);
  const isFinished = Boolean(mission) && mission.done >= mission.total;
  // Started again, it will end again: that end shows too.
  useEffect(() => { if (mission && !isFinished) setClosedId(null); }, [mission, isFinished]);
  const shown = mission && !(isFinished && closedId === mission.boardId) ? mission : null;
  async function dismiss() {
    const { projectId, boardId } = mission;
    setClosedId(boardId);
    try {
      await api(`/api/projects/${projectId}/tracking/${boardId}/dismiss`, { method: "POST" });
    } catch (error) {
      setClosedId(null);
      noyauAlert(error.message);
    }
  }
  return { shown, isFinished, dismiss };
}

export function StepsLine({ mission, planSteps, api }) {
  const [isOpen, setIsOpen] = useState(false);
  const { shown, isFinished, dismiss } = useShownMission(mission, api);
  const close = () => setIsOpen(false);
  const own = planSteps?.steps?.length ? planSteps : null;
  if (!shown && !own) return null;
  const { done, total } = shown || own;
  const current = shown ? shown.current?.title || tr("missionStrip.allDone") : own.steps.find((step) => step.status === "in_progress")?.title;
  return <>
    <button type="button" className="nyms-line-button" aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setIsOpen(true)} data-testid="steps-line">
      <span className="nyms-icon"><AppIcon name={shown ? "task" : "list"} size={14} /></span>
      <strong>{tr("missionStrip.steps", done, total)}</strong>
      <span className="nyms-current">{current}</span>
      {shown?.blocked > 0 && <span className="nyms-blocked">{tr("missionStrip.blocked", shown.blocked)}</span>}
      <StepProgress done={done} total={total} />
    </button>
    <BottomSheet open={isOpen} onClose={close} title={shown ? shown.title : tr("workbench.plan")} className="nyms-sheet">
      {shown && <Suspense fallback={<Skeleton kind="nav" count={4} className="nyms-loading" />}><MissionDetails mission={shown} api={api} /></Suspense>}
      {own && <section aria-label={tr("workbench.plan")}>{shown && <h3>{tr("workbench.plan")}</h3>}<PlanSteps steps={own.steps} /></section>}
      {shown && isFinished && <Button size="lg" block onClick={() => { close(); void dismiss(); }}>{tr("missionStrip.close", shown.title)}</Button>}
    </BottomSheet>
  </>;
}

export function MissionStrip({ mission, api }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const panelId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const { shown, isFinished, dismiss } = useShownMission(mission, api);
  if (!shown) return null;
  const { title, done, total, blocked, current } = shown;

  return (
    <div className="nyms-strip" data-testid="mission-strip" ref={root}>
      <button type="button" className="nyms-summary" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
        <span className="nyms-icon"><AppIcon name="task" size={14} /></span>
        <strong className="nyms-title" title={title}>{title}</strong>
        <span className="nyms-count">{tr("missionStrip.steps", done, total)}</span>
        <StepProgress done={done} total={total} />
        <span className="nyms-current">{current ? current.title : tr("missionStrip.allDone")}</span>
        {blocked > 0 && <span className="nyms-blocked">{tr("missionStrip.blocked", blocked)}</span>}
        <span className="nyms-chevron"><AppIcon name="chevron-down" size={14} /></span>
      </button>
      {isFinished && <IconButton className="nyms-dismiss" label={tr("missionStrip.close", title)} onClick={() => { setOpen(false); void dismiss(); }}><AppIcon name="close" size={14} /></IconButton>}
      {open && (
        <div className="nyms-panel" id={panelId} role="region" aria-label={tr("missionStrip.stepsOf", title)}>
          <Suspense fallback={<Skeleton kind="nav" count={4} className="nyms-loading" />}>
            <MissionDetails mission={mission} api={api} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
