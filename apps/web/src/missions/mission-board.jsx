// SPDX-License-Identifier: AGPL-3.0-only
// The whole mission in a window: its goal, who runs it, and every step.
import React from "react";
import { missionSteps, summarizeSteps } from "../../../../packages/shared/mission-steps.js";
import { tr } from "../i18n.js";
import { relativeDate } from "../relative-date.js";
import { Modal } from "../ui/modal.jsx";
import { StepProgress } from "../ui/step-progress.jsx";
import { MissionStepList } from "./mission-step-list.jsx";

export function MissionBoard({ board, onClose }) {
  const steps = missionSteps(board);
  const { done, total } = summarizeSteps(steps);
  const updated = board.updatedAt ? `${tr("projects.updated2")} ${relativeDate(Date.parse(board.updatedAt))}` : "";
  return (
    <Modal onClose={onClose} size="lg" phone="full" className="nyms-board" bodyClassName="nyms-board-body" title={board.title} description={[board.agentName, updated].filter(Boolean).join(" · ")}>
      {board.objective && <p className="nyms-objective">{board.objective}</p>}
      <div className="nyms-board-progress"><StepProgress done={done} total={total} label={tr("tracking.progress")} /><span>{tr("missionStrip.steps", done, total)}</span></div>
      <MissionStepList steps={steps} />
    </Modal>
  );
}
