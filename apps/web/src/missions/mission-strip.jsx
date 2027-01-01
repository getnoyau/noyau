// SPDX-License-Identifier: AGPL-3.0-only
// Under the thread header: the mission the agent is on, how far it is and its current step. A click lists every step; a finished one can be closed.
import React, { Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { IconButton } from "../ui/icon-button.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { StepProgress } from "../ui/step-progress.jsx";
import { useDismiss } from "../use-dismiss.js";
import "./mission-strip.css";

const MissionDetails = lazyPart(() => import("./mission-details.jsx"));

export function MissionStrip({ mission, api }) {
  const [open, setOpen] = useState(false);
  const [closedId, setClosedId] = useState(null);
  const root = useRef(null);
  const panelId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const isFinished = Boolean(mission) && mission.done >= mission.total;
  // Started again, it will end again: that end shows too.
  useEffect(() => { if (mission && !isFinished) setClosedId(null); }, [mission, isFinished]);
  if (!mission || (isFinished && closedId === mission.boardId)) return null;
  const { projectId, boardId, title, done, total, blocked, current } = mission;

  async function dismiss() {
    setOpen(false);
    setClosedId(boardId);
    try {
      await api(`/api/projects/${projectId}/tracking/${boardId}/dismiss`, { method: "POST" });
    } catch (error) {
      setClosedId(null);
      noyauAlert(error.message);
    }
  }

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
      {isFinished && <IconButton className="nyms-dismiss" label={tr("missionStrip.close", title)} onClick={dismiss}><AppIcon name="close" size={14} /></IconButton>}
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
