// SPDX-License-Identifier: AGPL-3.0-only
import { groupByTeam } from "../../../../packages/shared/agent-teams.js";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { workedTime } from "../../../../packages/shared/thread-lanes.js";

export const AGENT_SORT_TOOLTIPS = {
  recent: tr("app.sortMostRecentActivityFavorites"),
  alpha: tr("app.sortAlphabeticalZFavoritesFirst"),
  project: tr("app.sortProjectFavoritesFirst"),
};

function getAgentTimestamp(session, lastInteractedMap = {}) {
  // Its work counts too: message from another agent, finished sub-agent, autonomous cycle. It stays still when idle.
  return Math.max(Number(lastInteractedMap?.[session.id]) || 0, workedTime(session), Date.parse(session.createdAt || "") || 0);
}

export function sortAgents(sessions, mode = "recent", lastInteractedMap = {}) {
  if (mode === "project") {
    const projectStats = new Map();
    for (const session of sessions) {
      const pId = session.projectId || "__none__";
      const stats = projectStats.get(pId) || { maxTime: 0, hasFav: false, name: session.project?.name || "" };
      const time = getAgentTimestamp(session, lastInteractedMap);
      if (time > stats.maxTime) stats.maxTime = time;
      if (session.favorite) stats.hasFav = true;
      if (!stats.name && session.project?.name) stats.name = session.project.name;
      projectStats.set(pId, stats);
    }

    return [...sessions].sort((a, b) => {
      const pIdA = a.projectId || "__none__";
      const pIdB = b.projectId || "__none__";
      if (pIdA !== pIdB) {
        if (pIdA === "__none__") return 1;
        if (pIdB === "__none__") return -1;
        const statsA = projectStats.get(pIdA);
        const statsB = projectStats.get(pIdB);
        if (statsA.hasFav !== statsB.hasFav) return statsB.hasFav ? 1 : -1;
        if (statsA.maxTime !== statsB.maxTime) return statsB.maxTime - statsA.maxTime;
        return (statsA.name || "").localeCompare(statsB.name || "", "fr");
      }
      // Inside same project:
      const favA = a.favorite ? 1 : 0;
      const favB = b.favorite ? 1 : 0;
      if (favA !== favB) return favB - favA;
      const timeDiff = getAgentTimestamp(b, lastInteractedMap) - getAgentTimestamp(a, lastInteractedMap);
      if (timeDiff !== 0) return timeDiff;
      return (a.name || "").localeCompare(b.name || "", "fr");
    });
  }

  return [...sessions].sort((a, b) => {
    // 1. Toujours les favoris d'abord
    const favA = a.favorite ? 1 : 0;
    const favB = b.favorite ? 1 : 0;
    if (favA !== favB) return favB - favA;

    // 2. Recent: latest activity, yours or in its terminal, first
    if (mode === "recent") {
      const timeDiff = getAgentTimestamp(b, lastInteractedMap) - getAgentTimestamp(a, lastInteractedMap);
      if (timeDiff !== 0) return timeDiff;
      return (a.name || "").localeCompare(b.name || "", "fr");
    }

    // 3. Alphabetical
    if (mode === "alpha") {
      return (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" });
    }

    return 0;
  });
}

// Teammates grouped under their topic, joined by a line: sidebar (In progress, projects) and project page.
export function renderTeamGroups(list, render) {
  return groupByTeam(list).map((item) => item.team
    ? <div className="sidebar-team" key={`team-${item.team.key}`} role="group" aria-label={tr("app.team", item.team.name)}>
        <div className="sidebar-team-head"><AppIcon name="people" size={13}/><span title={item.team.name}>{item.team.name}</span><small>{tr("app.team2", item.team.sessions.length)}</small></div>
        <div className="sidebar-team-members">{item.team.sessions.map(render)}</div>
      </div>
    : render(item.session));
}
