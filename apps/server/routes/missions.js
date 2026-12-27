// SPDX-License-Identifier: AGPL-3.0-only
// The Missions page: every mission board of the projects the person may see, whether or not its agent still runs.
// Signed-in people only: agent-route-policy.js leaves these routes out, agents read their own project's boards.
import { createRouter } from "./router.js";

const openQuestions = (mission) => mission.features.filter((feature) => feature.question?.text && feature.status !== "done").length;

export function missionRoutes({ scopedProjects, projectWritable, sessionVisible, sessions, trackingService }) {
  const router = createRouter();

  // Same rule as the board routes of a project: a shared agent alone does not open its project's boards.
  async function visibleMissions(profileId) {
    const lists = await Promise.all(Object.entries(scopedProjects(profileId)).map(async ([projectId, project]) => {
      const canAnswer = projectWritable(profileId, projectId);
      return (await trackingService.overview(projectId)).map((mission) => ({ ...mission, projectName: project.name || projectId, canAnswer }));
    }));
    return lists.flat();
  }

  // The running agent of a board, by its stable id or its session id; an agent the person may not see is only said to exist.
  function agentOf(profileId, agentId) {
    if (!agentId) return { sessionId: null, isRunning: false };
    const found = Object.entries(sessions.all()).find(([id, metadata]) => id === agentId || metadata?.agentId === agentId);
    if (!found) return { sessionId: null, isRunning: false };
    return { sessionId: sessionVisible(profileId, found[0]) ? found[0] : null, isRunning: true };
  }

  router.get("/api/missions", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const missions = await visibleMissions(profileId);
      response.json({ missions: missions.map((mission) => ({ ...mission, ...agentOf(profileId, mission.agentId) })) });
    } catch (error) {
      next(error);
    }
  });

  // The menu badge: questions this person can answer.
  router.get("/api/missions/attention", async (request, response, next) => {
    try {
      const missions = await visibleMissions(request.profile.id);
      response.json({ questions: missions.reduce((sum, mission) => sum + (mission.canAnswer ? openQuestions(mission) : 0), 0) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
