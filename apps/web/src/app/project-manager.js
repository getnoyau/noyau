// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Autonomous cycles exist on these engines only; the server refuses the others.
const MANAGER_ENGINES = ["claude", "codex"];

export const canManageProjects = (session) => MANAGER_ENGINES.includes(session.assistant);

export const saveProjectManager = async (api, projectId, change) => (await api(`/api/projects/${encodeURIComponent(projectId)}/manager`, { method: "PUT", body: JSON.stringify(change) })).manager;

// The agent menus' entry; null when this agent cannot manage its project or the project is not the viewer's.
export function projectManagerAction(session, project, api) {
  if (!project || project.canEdit === false || session.canEdit === false || !session.managed || !canManageProjects(session)) return null;
  const isManager = project.manager?.sessionId === session.id;
  return {
    label: tr(isManager ? "projects.managerStop" : "projects.managerMake"),
    save: async () => {
      await saveProjectManager(api, project.id, { sessionId: isManager ? null : session.id });
      return isManager ? tr("projects.managerStopped", session.name) : tr("projects.managerSet", session.name, project.name);
    },
  };
}
