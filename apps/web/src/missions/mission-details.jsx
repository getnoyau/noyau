// SPDX-License-Identifier: AGPL-3.0-only
// Step list of the mission strip, loaded on the first click.
import React, { useCallback, useEffect, useState } from "react";
import { missionSteps } from "../../../../packages/shared/mission-steps.js";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { BoardModal, ProofChips } from "../project-tracking.jsx";

const STATUS = {
  planned: () => tr("tracking.statusPlanned"),
  inProgress: () => tr("tracking.statusInProgress"),
  done: () => tr("tracking.statusDone"),
  blocked: () => tr("tracking.statusBlocked"),
  waiting: () => tr("missionStrip.waiting"),
};

export default function MissionDetails({ mission, api }) {
  const { projectId, boardId, updatedAt } = mission;
  const [steps, setSteps] = useState(null);
  const [error, setError] = useState("");
  const [isBoardOpen, setIsBoardOpen] = useState(false);
  const closeBoard = useCallback(() => setIsBoardOpen(false), []);
  // updatedAt comes with the session list: the steps reload when the agent changes the board, without a timer.
  useEffect(() => {
    let alive = true;
    api(`/api/projects/${encodeURIComponent(projectId)}/tracking/${encodeURIComponent(boardId)}`)
      .then((board) => { if (alive) { setSteps(missionSteps(board)); setError(""); } })
      .catch((reason) => { if (alive) setError(reason.message); });
    return () => { alive = false; };
  }, [api, projectId, boardId, updatedAt]);
  return (
    <>
      {error && <Banner tone="error">{error}</Banner>}
      {!steps && !error && <Skeleton kind="nav" count={4} className="nyms-loading" />}
      {steps && (
        <ol className="nyms-steps">
          {steps.map((step) => (
            <li key={step.id} className={`nyms-step is-${step.status}`}>
              <span className="nyms-mark" aria-hidden="true">{step.status === "done" && <AppIcon name="check" size={10} />}</span>
              <span className="nyms-step-main">
                <strong>{step.title}</strong>
                {step.note && <small>{step.note}</small>}
                {step.proof && Object.keys(step.proof).length > 0 && <ProofChips proof={step.proof} />}
              </span>
              <span className="nyms-status">{STATUS[step.status]?.()}</span>
            </li>
          ))}
        </ol>
      )}
      <footer className="nyms-foot"><Button size="sm" icon={<AppIcon name="board" size={14} />} onClick={() => setIsBoardOpen(true)}>{tr("missionStrip.openBoard")}</Button></footer>
      {isBoardOpen && <BoardModal projectId={projectId} boardId={boardId} api={api} onClose={closeBoard} />}
    </>
  );
}
