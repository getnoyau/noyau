// SPDX-License-Identifier: AGPL-3.0-only
// The list of mission boards: what comes first, and what can honestly be said about the agent behind each one.

const movedAt = (mission) => Date.parse(mission.updatedAt || "") || 0;

export const openQuestions = (mission) => (mission.features || []).filter((feature) => feature.question?.text && feature.status !== "done");

export const isFinished = (mission) => mission.total > 0 && mission.done >= mission.total;

/** Questions to answer first, then what is in progress, then what is finished; the board that moved last leads each group. */
export function groupMissions(missions, projectId = "") {
  const shown = missions.filter((mission) => !projectId || mission.projectId === projectId).sort((a, b) => movedAt(b) - movedAt(a));
  const questions = shown.filter((mission) => !isFinished(mission) && openQuestions(mission).length > 0);
  return {
    questions,
    running: shown.filter((mission) => !isFinished(mission) && !questions.includes(mission)),
    finished: shown.filter(isFinished),
  };
}

/**
 * What the agent of a board is doing. Null when nothing is known (the person may not see it, or the list of agents is late):
 * the page then claims nothing.
 */
export function agentActivity(mission, session) {
  if (!mission.isRunning) return "stopped";
  if (!session) return null;
  const state = session.agentStatus?.subagents ? "working" : session.agentStatus?.state;
  if (!state) return null;
  return ["working", "waiting", "limited", "error"].includes(state) ? state : "idle";
}
