// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { TodoCommandMenu } from "../../todo-command-menu.jsx";
import { TaskSettingsPanel } from "../../task-links.jsx";
import { api } from "../../app/api.js";

function findOwnedFolderProject(folders, openFolder, projects) {
  const folder = folders.find((item) => item.id === openFolder);
  if (!folder?.projectId) return null;
  return projects.find((item) => item.id === folder.projectId && item.canEdit !== false && (!item.access || item.access === "owner")) || null;
}

// phoneActions: board and subfolder actions that the phone moves out of crowded rows into "Options".
export function TodoCommandBar({
  viewMode,
  onSwitchViewMode,
  sortMode,
  onSwitchSortMode,
  correction,
  onToggleCorrection,
  busy,
  taskSettingsOpen,
  onToggleTaskSettings,
  taskSettings,
  folders,
  openFolder,
  projects,
  projectTasks,
  onProjectsChanged,
  onLoad,
  onApply,
  folderActions,
  share = null,
  onOpenMissions = null,
  phoneActions = null,
}) {
  const project = taskSettingsOpen ? findOwnedFolderProject(folders, openFolder, projects) : null;
  return (
    <div className="todo-hero-right todo-command-bar task-settings-wrap" role="group" aria-label={tr("todos.taskCommands")}>
      {share}
      {onOpenMissions && (
        <button type="button" className="todo-command-btn todo-missions-btn" onClick={onOpenMissions} aria-label={tr("missions.title")} title={tr("missions.subtitle")}>
          <AppIcon name="robot" size={14} /><span className="todo-view-label">{tr("missions.title")}</span>
        </button>
      )}
      <div className="todo-view-switcher" role="group" aria-label={tr("todos.taskView")}>
        <button
          type="button"
          className={viewMode === "board" ? "active" : ""}
          aria-pressed={viewMode === "board"}
          onClick={() => onSwitchViewMode("board")}
          aria-label={tr("todos.kanban")}
          title={tr("todos.columnViewKanban")}
        >
          <AppIcon name="board" size={14} /><span className="todo-view-label">{tr("todos.kanban")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "classic" ? "active" : ""}
          aria-pressed={viewMode === "classic"}
          onClick={() => onSwitchViewMode("classic")}
          aria-label={tr("todos.classic")}
          title={tr("todos.classicListView")}
        >
          <AppIcon name="list" size={14} /><span className="todo-view-label">{tr("todos.classic")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "calendar" ? "active" : ""}
          aria-pressed={viewMode === "calendar"}
          onClick={() => onSwitchViewMode("calendar")}
          aria-label={tr("todos.calendar")}
          title={tr("todos.calendarHint")}
        >
          <AppIcon name="calendar" size={14} /><span className="todo-view-label">{tr("todos.calendar")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "timeline" ? "active" : ""}
          aria-pressed={viewMode === "timeline"}
          onClick={() => onSwitchViewMode("timeline")}
          aria-label={tr("todos.timeline")}
          title={tr("todos.timelineViewHint")}
        >
          <AppIcon name="timeline" size={14} /><span className="todo-view-label">{tr("todos.timeline")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "raw" ? "active" : ""}
          aria-pressed={viewMode === "raw"}
          onClick={() => onSwitchViewMode("raw")}
          aria-label={tr("todos.md")}
          title={tr("todos.rawMarkdownViewEditCopy")}
        >
          <AppIcon name="file" size={14} /><span className="todo-view-label">{tr("todos.md")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "issues" ? "active" : ""}
          aria-pressed={viewMode === "issues"}
          onClick={() => onSwitchViewMode("issues")}
          aria-label={tr("issues.tabLabel")}
          title={tr("issues.tabHint")}
        >
          <AppIcon name="task" size={14} /><span className="todo-view-label">{tr("issues.tab")}</span>
        </button>
      </div>
      <TodoCommandMenu
        sort={onSwitchSortMode && (
          <div className="todo-sort-switcher" role="group" aria-label={tr("common.taskSorting")}>
            <button
              type="button"
              className={`todo-sort-btn ${sortMode === "priority" ? "active" : ""}`}
              aria-pressed={sortMode === "priority"}
              onClick={() => onSwitchSortMode(sortMode === "priority" ? "activity" : "priority")}
              title={tr("todos.sortPriorityHighMediumLow")}
            >
              {tr("todos.priority")}
            </button>
            <button
              type="button"
              className={`todo-sort-btn ${sortMode === "activity" ? "active" : ""}`}
              aria-pressed={sortMode === "activity"}
              onClick={() => onSwitchSortMode("activity")}
              title={tr("todos.sortRecentActivity")}
            >
              {tr("common.recent")}
            </button>
          </div>
        )}
        folderActions={folderActions}
        phoneActions={phoneActions}
        tools={(
          <>
            <button
              type="button"
              role="switch"
              aria-checked={correction}
              aria-label={tr("todos.aiCorrection")}
              className={`todo-command-btn todo-correction-toggle ${correction ? "active" : ""}`}
              onClick={onToggleCorrection}
              disabled={busy === "correction"}
              title={correction ? tr("todos.aiCorrectionClickTurnOff") : tr("todos.aiCorrectionOffClickTurn")}
            >
              <span>{tr("common.ai")}</span>
              <span className="todo-switch-track" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`todo-command-btn ${taskSettingsOpen ? "active" : ""}`}
              aria-expanded={taskSettingsOpen}
              onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                onToggleTaskSettings();
              }}
              title={tr("todos.taskStyleInactivityAutomaticClosing")}
            >
              <AppIcon name="sliders" size={14} />{tr("common.settings")}
            </button>
          </>
        )}
      />
      {taskSettingsOpen && (
        <TaskSettingsPanel
          settings={taskSettings}
          project={project}
          projectTask={project ? projectTasks[project.id] : null}
          api={api}
          onJiraChanged={async () => { await onProjectsChanged?.(); await onLoad(); }}
          onClose={onToggleTaskSettings}
          onSave={async (change) => { onApply(await api("/api/todos/settings", { method: "PATCH", body: JSON.stringify(change) })); }}
          onSaveProject={async (change) => {
            await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify(change) });
            await onProjectsChanged?.();
            await onLoad();
          }}
        />
      )}
    </div>
  );
}

// A Kanban project whose folder is a Git repository: offer Tickets once, never forced.
export function TodoTicketSuggestion({
  folders,
  openFolder,
  projects,
  projectTasks,
  dismissedIds,
  onDismiss,
  busy,
  setBusy,
  setError,
  onProjectsChanged,
  onLoad,
}) {
  const project = findOwnedFolderProject(folders, openFolder, projects);
  const info = project ? projectTasks[project.id] : null;
  const dismissKey = project ? `noyau:tickets-suggest-dismissed:${project.id}` : "";
  if (!info?.codeRepo || info.mode !== "kanban" || project.taskMode || info.backend === "jira" || dismissedIds.includes(project.id) || localStorage.getItem(dismissKey)) {
    return null;
  }
  const dismiss = () => {
    localStorage.setItem(dismissKey, "1");
    onDismiss(project.id);
  };
  return (
    <div className="task-ticket-suggest" role="status">
      <AppIcon name="branch" size={16} />
      <p>{tr("todos.projectCodeRepositorySwitchTickets", info.prefix)}</p>
      <span className="task-ticket-suggest-actions">
        <button type="button" className="todo-command-btn" onClick={dismiss}>{tr("todos.noThanks")}</button>
        <button
          type="button"
          className="todo-command-btn primary"
          disabled={busy === "tickets-suggest"}
          onClick={async () => {
            setBusy("tickets-suggest");
            try {
              await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ taskMode: "tickets" }) });
              await onProjectsChanged?.();
              await onLoad();
              setError("");
            } catch (failure) {
              setError(failure.message);
            } finally {
              setBusy("");
            }
          }}
        >
          {tr("todos.switchTickets")}
        </button>
      </span>
    </div>
  );
}
