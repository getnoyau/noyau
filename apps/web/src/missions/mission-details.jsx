// SPDX-License-Identifier: AGPL-3.0-only
// Step list of the mission strip, loaded on the first click.
import React, { useCallback, useEffect, useState } from "react";
import { missionSteps } from "../../../../packages/shared/mission-steps.js";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { MissionBoard } from "./mission-board.jsx";
import { MissionStepList } from "./mission-step-list.jsx";

export default function MissionDetails({ mission, api }) {
  const { projectId, boardId, updatedAt } = mission;
  const [board, setBoard] = useState(null);
  const [error, setError] = useState("");
  const [isBoardOpen, setIsBoardOpen] = useState(false);
  const closeBoard = useCallback(() => setIsBoardOpen(false), []);
  // updatedAt comes with the session list: the steps reload when the agent changes the board, without a timer.
  useEffect(() => {
    let alive = true;
    api(`/api/projects/${encodeURIComponent(projectId)}/tracking/${encodeURIComponent(boardId)}`)
      .then((next) => { if (alive) { setBoard(next); setError(""); } })
      .catch((reason) => { if (alive) setError(reason.message); });
    return () => { alive = false; };
  }, [api, projectId, boardId, updatedAt]);
  return (
    <>
      {error && <Banner tone="error">{error}</Banner>}
      {!board && !error && <Skeleton kind="nav" count={4} className="nyms-loading" />}
      {board && <MissionStepList steps={missionSteps(board)} />}
      <footer className="nyms-foot"><Button size="sm" disabled={!board} icon={<AppIcon name="board" size={14} />} onClick={() => setIsBoardOpen(true)}>{tr("missionStrip.openBoard")}</Button></footer>
      {isBoardOpen && board && <MissionBoard board={board} onClose={closeBoard} />}
    </>
  );
}
