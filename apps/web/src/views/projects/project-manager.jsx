// SPDX-License-Identifier: AGPL-3.0-only
import "./project-manager.css";
import React, { useState } from "react";
import { tr } from "../../i18n.js";
import { cadenceLabel, levelsFor, LEVEL_LABELS } from "../../mission-form.jsx";
import { upcomingDate } from "../../relative-date.js";
import { MenuSelect } from "../../shell/menu-select.jsx";
import { api } from "../../app/api.js";
import { canManageProjects, saveProjectManager } from "../../app/project-manager.js";

const CADENCE_HOURS = [24, 168];
const NO_MANAGER = "";
const cadenceOption = (hours) => ({ value: hours, label: hours === 24 ? tr("common.everyDay") : hours === 168 ? tr("common.everyWeek") : cadenceLabel(hours) });

function reviewStatus(manager) {
  if (manager.isPaused) return tr("projects.managerPaused");
  if (manager.isRunning) return tr("projects.managerReviewing");
  return tr("projects.managerNextReview", upcomingDate(Date.parse(manager.nextReviewAt)));
}

export function ProjectManagerSection({ project, agents, onRefresh }) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const { manager } = project;
  const candidates = agents.filter((session) => session.managed && session.canEdit !== false && canManageProjects(session));
  if (project.canEdit === false || (!candidates.length && !manager)) return null;

  const run = async (request) => {
    setIsBusy(true);
    setError("");
    try {
      await request();
      await onRefresh?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setIsBusy(false);
    }
  };
  const agent = agents.find((session) => session.id === manager?.sessionId);
  const save = (change) => run(() => saveProjectManager(api, project.id, change));
  const cadences = manager && !CADENCE_HOURS.includes(manager.cadenceHours) ? [...CADENCE_HOURS, manager.cadenceHours] : CADENCE_HOURS;

  return (
    <section className="pw-manager" aria-label={tr("projects.manager")}>
      <div className="pw-manager-row">
        <span><strong>{tr("projects.manager")}</strong><small>{tr("projects.managerHint")}</small></span>
        <MenuSelect label={tr("projects.manager")} value={manager?.sessionId || NO_MANAGER} disabled={isBusy} onChange={(sessionId) => save({ sessionId: sessionId || null })}
          options={[{ value: NO_MANAGER, label: tr("projects.managerNone") }, ...candidates.map((session) => ({ value: session.id, label: session.name }))]}/>
      </div>
      {manager && <>
        <div className="pw-manager-row">
          <span><strong>{tr("projects.managerCadence")}</strong><small>{reviewStatus(manager)}</small></span>
          <div className="pw-manager-controls">
            <MenuSelect label={tr("projects.managerCadence")} value={manager.cadenceHours} disabled={isBusy} onChange={(cadenceHours) => save({ cadenceHours })}
              options={cadences.map(cadenceOption)}/>
            <button type="button" className="pw-manager-button" disabled={isBusy || manager.isPaused || manager.isRunning} onClick={() => run(() => api(`/api/sessions/${encodeURIComponent(manager.sessionId)}/autonomy/cycle`, { method: "POST" }))}>{tr("projects.managerReviewNow")}</button>
          </div>
        </div>
        <div className="pw-manager-row">
          <span><strong>{tr("projects.managerLevel")}</strong><small>{tr("projects.managerLevelHint")}</small></span>
          <MenuSelect label={tr("projects.managerLevel")} value={manager.level} disabled={isBusy} onChange={(level) => save({ level })}
            options={levelsFor(agent?.restrictions, agent?.assistant).map((level) => ({ value: level, label: LEVEL_LABELS[level]() }))}/>
        </div>
        <label className="pw-manager-row pw-manager-check">
          <span><strong>{tr("projects.managerPrepareFixes")}</strong><small>{tr("projects.managerPrepareFixesHint")}</small></span>
          <input type="checkbox" checked={manager.prepareFixes} disabled={isBusy} onChange={(event) => save({ prepareFixes: event.target.checked })}/>
        </label>
        <p className="pw-manager-note">{tr("projects.managerNote")}</p>
      </>}
      {error && <p className="pw-manager-error" role="alert">{error}</p>}
    </section>
  );
}
