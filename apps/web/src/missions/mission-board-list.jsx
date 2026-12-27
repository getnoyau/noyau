// SPDX-License-Identifier: AGPL-3.0-only
// Every mission board the person may see: the questions to answer, what is in progress, then what is finished.
import React, { useEffect, useRef, useState } from "react";
import { missionSteps } from "../../../../packages/shared/mission-steps.js";
import { tr } from "../i18n.js";
import { api } from "../app/api.js";
import { AppIcon } from "../app-icon.jsx";
import { relativeTime } from "../git-utils.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { EmptyState } from "../ui/empty-state.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { StepProgress } from "../ui/step-progress.jsx";
import { agentActivity, groupMissions, openQuestions } from "./mission-boards.js";
import { MissionFeatures } from "./mission-features.jsx";
import { MissionStepList } from "./mission-step-list.jsx";

const ACTIVITY = {
  working: () => tr("missions.boardWorking"),
  waiting: () => tr("missions.boardWaiting"),
  limited: () => tr("missions.boardLimited"),
  error: () => tr("missions.boardError"),
  idle: () => tr("missions.boardIdle"),
  stopped: () => tr("missions.boardStopped"),
};

export const missionKey = (mission) => `${mission.projectId}/${mission.boardId}`;

// The steps with their proofs, read when the mission is opened and again when its board moves.
function Steps({ mission, technical, isWorkedOn }) {
  const { projectId, boardId, updatedAt } = mission;
  const [board, setBoard] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    api(`/api/projects/${encodeURIComponent(projectId)}/tracking/${encodeURIComponent(boardId)}`)
      .then((next) => { if (alive) { setBoard(next); setFailed(false); } }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [projectId, boardId, updatedAt]);
  if (failed && !board) return <Banner tone="error">{tr("missions.loadFailed")}</Banner>;
  if (!board) return <Skeleton kind="nav" count={3} />;
  return (
    <>
      {board.objective && <p className="mission-entry-objective">{board.objective}</p>}
      <MissionStepList steps={missionSteps(board)} plain={!technical} inProgressLabel={isWorkedOn ? null : tr("missions.stepNotWorked")} />
    </>
  );
}

function MissionRow({ mission, session, technical, isOpen, onToggle, onOpenAgent, onChanged }) {
  const activity = agentActivity(mission, session);
  const { done, total, blocked, current } = mission;
  const isOver = done >= total;
  const asked = openQuestions(mission);
  const reviews = mission.features.filter((feature) => feature.status === "review");
  const shown = isOpen ? [...asked, ...reviews.filter((feature) => !asked.includes(feature))] : asked;
  const agent = session?.name || mission.agentName;
  // A question says by itself what is stuck; the other blocked steps are named. Boards without features only have the count.
  const stuck = mission.features.filter((feature) => (feature.status === "blocked" || feature.status === "waiting") && !asked.includes(feature));
  const ref = useRef(null);
  useEffect(() => { if (isOpen) ref.current?.scrollIntoView({ block: "nearest" }); }, [isOpen]);
  return (
    <article ref={ref} className="mission-entry" data-state={asked.length ? "needs-you" : isOver ? "done" : activity || "unknown"} data-board={mission.boardId}>
      <button type="button" className="mission-entry-head" aria-expanded={isOpen} onClick={onToggle}>
        <span className="mission-entry-title">
          <strong>{mission.title}</strong>
          <small>
            <span>{mission.projectName}</span>
            {agent && <span>{agent}</span>}
            {mission.updatedAt && <span>{tr("missions.updated", relativeTime(Date.parse(mission.updatedAt)))}</span>}
          </small>
        </span>
        <span className="mission-entry-count">{tr("missionStrip.steps", done, total)}</span>
        <AppIcon name={isOpen ? "chevron-up" : "chevron-down"} size={16} />
      </button>
      <StepProgress done={done} total={total} label={tr("missions.stepsDone", done, total)} />
      {!isOver && (
        <p className="mission-entry-now">
          {current && ![...stuck, ...asked].some((feature) => feature.title === current.title) && <span className="mission-entry-step">{current.title}</span>}
          {activity && <span className="mission-entry-activity" data-testid="mission-activity">{ACTIVITY[activity]()}</span>}
          {stuck.map((feature) => <span key={feature.id} className="mission-entry-blocked">{tr("missions.blockedStep", feature.title)}</span>)}
          {!mission.features.length && blocked > 0 && <span className="mission-entry-blocked">{tr("missionStrip.blocked", blocked)}</span>}
        </p>
      )}
      {shown.length > 0 && <MissionFeatures mission={{ ...mission, features: shown }} readOnly={!mission.canAnswer} onChanged={onChanged} />}
      {isOpen && (
        <div className="mission-entry-details">
          <Steps mission={mission} technical={technical} isWorkedOn={activity === null || activity === "working"} />
          {session && <Button size="sm" variant="secondary" onClick={() => onOpenAgent?.(session.id)}>{tr("missions.openConversation")}</Button>}
        </div>
      )}
    </article>
  );
}

export function MissionBoardList({ missions, failed, projectId, sessions, technical, openKey, onOpenKey, onOpenAgent, onChanged }) {
  if (missions === null) return failed ? <Banner tone="error">{tr("missions.loadFailed")}</Banner> : <Skeleton kind="card" count={3} />;
  const groups = groupMissions(missions, projectId);
  if (!groups.questions.length && !groups.running.length && !groups.finished.length) {
    return <EmptyState icon={<AppIcon name="flag" size={22} />} title={tr("missions.noBoards")} description={tr("missions.noBoardsHint")} />;
  }
  const rows = (list) => (
    <div className="missions-list">
      {list.map((mission) => (
        <MissionRow key={missionKey(mission)} mission={mission} session={sessions.find((item) => item.id === mission.sessionId) || null} technical={technical}
          isOpen={openKey === missionKey(mission)} onToggle={() => onOpenKey(openKey === missionKey(mission) ? "" : missionKey(mission))} onOpenAgent={onOpenAgent} onChanged={onChanged} />
      ))}
    </div>
  );
  return (
    <>
      {failed && <Banner tone="error">{tr("missions.loadFailed")}</Banner>}
      {groups.questions.length > 0 && (
        <section className="mission-group" data-group="questions">
          <h2>{tr("missions.questionsTitle")} <b>{groups.questions.length}</b></h2>
          {rows(groups.questions)}
        </section>
      )}
      {groups.running.length > 0 && (
        <section className="mission-group" data-group="running">
          <h2>{tr("missions.runningTitle")} <b>{groups.running.length}</b></h2>
          {rows(groups.running)}
        </section>
      )}
      {groups.finished.length > 0 && (
        <details className="mission-group mission-finished" data-group="finished" open={groups.finished.some((mission) => missionKey(mission) === openKey) || undefined}>
          <summary><h2>{tr("missions.finishedTitle")} <b>{groups.finished.length}</b></h2></summary>
          {rows(groups.finished)}
        </details>
      )}
    </>
  );
}
