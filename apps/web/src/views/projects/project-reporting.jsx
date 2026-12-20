// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr, trCount } from "../../i18n.js";
import { api } from "../../app/api.js";
import { assistantMeta } from "../../app/engines.js";

// Per-project and per-agent toggle for automatic feature/bug to-do tracking.
export function ProjectReporting({ project, agents, todos, onRefresh }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const projectOn = project.todoTracking !== false;
  const activeAgents = agents.filter((session) => session.todoTracking !== false).length;
  const pending = todos.filter((todo) => todo.status === "review").length;

  async function toggle(key, request) {
    setBusy(key);
    setError("");
    try {
      await request();
      await onRefresh?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="project-reporting">
      <summary>
        <span>{tr("projects.featureBugTracking")}</span>
        <small>{projectOn ? trCount(agents.length, "projects.agentReview", "projects.agentsReview", activeAgents, pending) : tr("common.disabled2")}</small>
        <b>›</b>
      </summary>
      <div className="project-reporting-body">
        <p className="project-reporting-hint">{tr("projects.eachRequestSentTrackedAgent")}</p>
        <label className="reporting-switch">
          <input
            type="checkbox"
            checked={projectOn}
            disabled={busy === "project" || project.canEdit === false}
            onChange={(event) => toggle("project", () => api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: project.name, shared: Boolean(project.shared), todoTracking: event.target.checked }) }))}
          />
          <span><strong>{tr("common.project")}{" "}{project.name}</strong><small>{tr("projects.turnsOffTrackingAllAgents")}</small></span>
        </label>
        {agents.map((session) => (
          <label className="reporting-switch agent" key={session.id}>
            <input
              type="checkbox"
              checked={projectOn && session.todoTracking !== false}
              disabled={!projectOn || busy === session.id || session.canEdit === false}
              onChange={(event) => toggle(session.id, () => api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ todoTracking: event.target.checked }) }))}
            />
            <span><strong>{session.name}</strong><small>{assistantMeta[session.assistant]?.label || session.assistant}</small></span>
          </label>
        ))}
        {!agents.length && <span className="project-empty">{tr("projects.noAttachedAgentTrack")}</span>}
        {error && <p className="form-error">{error}</p>}
      </div>
    </details>
  );
}
