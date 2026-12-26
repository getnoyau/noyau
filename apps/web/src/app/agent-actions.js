// SPDX-License-Identifier: AGPL-3.0-only
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { tr } from "../i18n.js";
import { api } from "./api.js";
import { closeAgent } from "./close-agent.jsx";

// Agent and project actions from the lists: the screen changes first, the server's answer then corrects it.
export function createAgentActions({ refresh, projects, setProjects, setSessions, setActiveId }) {
  const removeSession = (session) => setSessions((items) => items.filter((item) => item.id !== session.id));

  async function deleteProject(project) {
    if (!(await noyauConfirm(tr("app.deleteProjectAgentsWillDetached", project.name), { tone: "danger" }))) return;
    await api(`/api/projects/${project.id}`, { method: "DELETE" });
    refresh();
  }

  async function toggleFavorite(session) {
    const favorite = !session.favorite;
    setSessions((items) => items.map((item) => item.id === session.id ? { ...item, favorite } : item));
    try {
      await api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ favorite }) });
    } catch (error) {
      await refresh();
      noyauAlert(error.message);
    }
  }

  async function archiveAgent(session) {
    try {
      if (!(await closeAgent(session))) return;
      removeSession(session);
      await refresh();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  // Permanently deletes the agent without archiving, with an optional "do not ask again" confirmation.
  async function deleteAgent(session) {
    try {
      const confirmed = await noyauConfirm(
        tr("common.permanentlyDeleteTerminalThreadWill", session.name),
        {
          title: tr("common.deleteAgent"),
          confirmLabel: tr("common.delete"),
          tone: "danger",
          rememberKey: "noyau:skip-confirm-delete-agent",
        },
      );
      if (!confirmed) return;
      await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
      window.dispatchEvent(new Event("noyau:archives"));
      removeSession(session);
      // Another agent may have been opened while the server was deleting this one.
      setActiveId((current) => (current === session.id ? null : current));
      await refresh();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  async function reorderProjects(ids, persist = true) {
    const byId = new Map(projects.map((project) => [project.id, project]));
    setProjects(ids.map((id) => byId.get(id)).filter(Boolean));
    if (!persist) return;
    try {
      const result = await api("/api/projects/order", { method: "PATCH", body: JSON.stringify({ ids }) });
      setProjects(result.projects || []);
    } catch (error) {
      await refresh();
      noyauAlert(error.message);
    }
  }

  return { deleteProject, toggleFavorite, archiveAgent, deleteAgent, reorderProjects };
}
