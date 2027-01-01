// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { NotesView, TodosView, TerminalView } from "../app/lazy-views.jsx";
import { ProjectFilesSection } from "../app/project-files-section.jsx";
import { LazyViewLoading } from "../app/boot-screens.jsx";
import { activeProfileId } from "../app/profile.js";
import { PluginViews } from "../plugins/views.jsx";
import { ViewBoundary } from "../app/view-boundary.jsx";
import { MULTICHAT_MODULES } from "./multichat-modules.js";
import { useProjectImage } from "../app/project-icons.jsx";
import { Mark } from "../noyau-mark.jsx";

// Heavy panes load with the first slot that shows them, never with the grid.
const TodoCalendar = lazyPart(() => Promise.all([import("./todos/todo-calendar.jsx"), import("./todos-view.css")]).then(([module]) => ({ default: module.TodoCalendar })));
const MissionBrowserPanel = lazyPart(() => import("../mission-browser/mission-browser-panel.jsx").then((module) => ({ default: module.MissionBrowserPanel })));

export const AGENT_DRAG = "application/x-noyau-agent";
export const MODULE_DRAG = "application/x-noyau-module";
export const acceptsDrop = (event) => [...event.dataTransfer.types].some((type) => type === AGENT_DRAG || type === MODULE_DRAG);

// The slot item carried by a drag: an agent from the lists (and the sidebar), or a module.
export function droppedItem(event) {
  const agent = event.dataTransfer.getData(AGENT_DRAG);
  if (agent) return { kind: "agent", id: agent };
  try { return JSON.parse(event.dataTransfer.getData(MODULE_DRAG) || "null"); } catch { return null; }
}

export function startModuleDrag(event, item) {
  event.dataTransfer.setData(MODULE_DRAG, JSON.stringify(item));
  event.dataTransfer.effectAllowed = "copyMove";
}

export const moduleLabel = (entry) => (entry.kind === "plugin" ? entry.title : tr(MULTICHAT_MODULES.find((item) => item.kind === entry.kind)?.label || "multichat.module"));
export const moduleIcon = (kind) => MULTICHAT_MODULES.find((item) => item.kind === kind)?.icon || "grid";

// Logo fetched like the sidebar icons (a plain <img> to /api/ fails in the native app); core agents show Noyau's mark.
export function AgentAvatar({ session, color }) {
  const image = useProjectImage(session.logoUrl || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  const content = image && !failed ? <img src={image} alt="" onError={() => setFailed(true)} /> : session.core ? <Mark /> : String(session.name || "A").trim().slice(0, 1).toUpperCase();
  return <span className="multichat-avatar" style={{ "--project": color }}>{content}</span>;
}

// Frame shared by agents and modules: a header with the slot's identity and actions, then the content.
export function SlotFrame({ label, avatar, tag, color, expanded, onExpand, onClose, onOpen, openLabel, onChange, className = "", children }) {
  return (
    <article className={`multichat-cell ${className}${expanded ? " is-expanded" : ""}`} style={color ? { "--project": color } : undefined} aria-label={label}>
      <header className="multichat-cell-head">
        {avatar}
        <strong>{label}</strong>
        {tag && <small className="multichat-project-tag">{tag}</small>}
        <span className="multichat-cell-actions">
          {onChange && <button type="button" onClick={onChange} title={tr("multichat.change")} aria-label={tr("multichat.change")}><AppIcon name="swap" size={13} /></button>}
          {onOpen && <button type="button" onClick={onOpen} title={openLabel} aria-label={openLabel}><AppIcon name="external" size={13} /></button>}
          {onExpand && <button type="button" onClick={onExpand} title={expanded ? tr("multichat.restore") : tr("multichat.expand")} aria-label={expanded ? tr("multichat.restore") : tr("multichat.expand")} aria-pressed={expanded}><AppIcon name="expand" size={13} /></button>}
          <button type="button" onClick={onClose} title={tr("multichat.removeFromGrid")} aria-label={tr("multichat.removeFromGrid")}><AppIcon name="close" size={13} /></button>
        </span>
      </header>
      {children}
    </article>
  );
}

function ChoiceList({ title, items, empty, onPick }) {
  return (
    <div className="multichat-choice">
      <p>{title}</p>
      {items.length ? (
        <ul>{items.map((item) => <li key={item.id}><button type="button" onClick={() => onPick(item.id)}>{item.avatar}<span className="multichat-picker-label">{item.name}</span></button></li>)}</ul>
      ) : <p className="multichat-choice-empty">{empty}</p>}
    </div>
  );
}

function CalendarPane({ api, projects }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api("/api/todos").then((value) => { if (alive) setData({ todos: value.todos || [], folders: value.folders || [] }); }).catch(() => { if (alive) setData((current) => current || { todos: [], folders: [] }); });
    void load();
    window.addEventListener("noyau:todos-refresh", load);
    return () => { alive = false; window.removeEventListener("noyau:todos-refresh", load); };
  }, [api]);
  if (!data) return <LazyViewLoading />;
  return <TodoCalendar todos={data.todos} folders={data.folders} projects={projects} defaultMode="month" />;
}

// Body of a module slot: the existing view in its embedded form, behind a picker when it needs a project or an agent.
function ModuleBody({ item, api, sessions, agents, projects, colorOf, quotas, assistants, onUpdate, onOpenSession, onView }) {
  const avatar = (session) => <AgentAvatar session={session} color={colorOf(session)} />;
  switch (item.kind) {
    case "notes":
      return <NotesView embedded initialNoteId={item.noteId || null} onSelectNote={(noteId) => { if ((noteId || null) !== (item.noteId || null)) onUpdate({ noteId: noteId || undefined }); }} api={api} sessions={sessions} projects={projects} onOpenSession={onOpenSession} profileId={activeProfileId()} />;
    case "calendar":
      return <CalendarPane api={api} projects={projects} />;
    case "board":
      return <TodosView embedded projects={projects} sessions={sessions} onView={onView} onOpenAgent={onOpenSession} />;
    case "files": {
      const project = projects.find((entry) => entry.id === item.projectId);
      if (!project) return <ChoiceList title={tr("multichat.pickProject")} empty={tr("multichat.noProjects")} items={projects.map((entry) => ({ id: entry.id, name: entry.name, avatar: <span className="multichat-avatar" style={{ "--project": colorOf({ projectId: entry.id }) }}>{String(entry.name || "P").slice(0, 1).toUpperCase()}</span> }))} onPick={(projectId) => onUpdate({ projectId })} />;
      return <ProjectFilesSection project={project} agents={agents.filter((entry) => entry.projectId === project.id)} onOpenAgent={onOpenSession} />;
    }
    case "browser": {
      const session = agents.find((entry) => entry.id === item.sessionId);
      if (!session) return <ChoiceList title={tr("multichat.pickAgentBrowser")} empty={tr("multichat.noAgents")} items={agents.map((entry) => ({ id: entry.id, name: entry.name, avatar: avatar(entry) }))} onPick={(sessionId) => onUpdate({ sessionId })} />;
      return <MissionBrowserPanel session={session} api={api} />;
    }
    case "terminal": {
      const shells = sessions.filter((entry) => entry.assistant === "shell");
      const session = shells.find((entry) => entry.id === item.sessionId);
      if (!session) return <ChoiceList title={tr("multichat.pickTerminal")} empty={tr("multichat.noTerminals")} items={shells.map((entry) => ({ id: entry.id, name: entry.name, avatar: <span className="multichat-avatar"><AppIcon name="terminal" size={13} /></span> }))} onPick={(sessionId) => onUpdate({ sessionId })} />;
      return <TerminalView session={session} sessions={sessions} projects={projects} quotas={quotas} assistants={assistants} onBack={() => onUpdate({ sessionId: undefined })} onKilled={() => onUpdate({ sessionId: undefined })} onSwitchAgent={onOpenSession} onRefresh={() => {}} onEdit={() => onOpenSession(session.id)} onInteract={() => {}} />;
    }
    case "plugin":
      return <PluginViews view={item.view} api={api} onView={onView} />;
    default:
      return null;
  }
}

const BOUND = { files: "projectId", browser: "sessionId", terminal: "sessionId" };
const FULL_VIEW = { notes: "notes", calendar: "todos", board: "todos", files: "projects" };

export function ModuleSlot({ item, title, expanded, onExpand, onClose, onUpdate, onView, onOpenSession, ...rest }) {
  const bound = BOUND[item.kind];
  const context = bound === "projectId" ? rest.projects.find((entry) => entry.id === item.projectId)?.name : bound ? rest.sessions.find((entry) => entry.id === item.sessionId)?.name : null;
  const open = item.kind === "plugin" ? () => onView(item.view) : bound === "sessionId" ? (item.sessionId ? () => onOpenSession(item.sessionId) : null) : () => onView(FULL_VIEW[item.kind]);
  return (
    <SlotFrame
      className={`is-module is-${item.kind}`}
      label={title}
      tag={context}
      avatar={<span className="multichat-avatar is-module" aria-hidden="true"><AppIcon name={moduleIcon(item.kind)} size={13} /></span>}
      expanded={expanded}
      onExpand={onExpand}
      onClose={onClose}
      onOpen={open}
      openLabel={tr("multichat.openPage")}
      onChange={bound && item[bound] ? () => onUpdate({ [bound]: undefined }) : null}
    >
      <div className="multichat-module">
        {/* A module that fails shows its error in its own slot; the rest of the grid keeps working. */}
        <ViewBoundary viewKey={`${item.kind}:${item.view || item.projectId || item.sessionId || ""}`}>
          <React.Suspense fallback={<LazyViewLoading />}>
            <ModuleBody item={item} onUpdate={onUpdate} onView={onView} onOpenSession={onOpenSession} {...rest} />
          </React.Suspense>
        </ViewBoundary>
      </div>
    </SlotFrame>
  );
}

// What an empty slot offers: a module, or any agent (filtered by name).
export function SlotPicker({ modules, groups, onPick, onCancel }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => groups
    .map((group) => ({ ...group, agents: group.agents.filter((agent) => !needle || String(agent.name || "").toLowerCase().includes(needle)) }))
    .filter((group) => group.agents.length), [groups, needle]);
  return (
    <div className="multichat-picker" role="dialog" aria-label={tr("multichat.addToSlot")}>
      <header>
        <strong>{tr("multichat.addToSlot")}</strong>
        <button type="button" className="multichat-picker-close" onClick={onCancel} aria-label={tr("common.close")} title={tr("common.close")}><AppIcon name="close" size={13} /></button>
      </header>
      <div className="multichat-picker-scroll">
        <p className="multichat-picker-title">{tr("multichat.modules")}</p>
        <div className="multichat-picker-modules">
          {modules.map((entry) => (
            <button type="button" key={entry.view || entry.kind} onClick={() => onPick(entry)}>
              <AppIcon name={entry.icon} size={15} /><span className="multichat-picker-label">{moduleLabel(entry)}</span>
            </button>
          ))}
        </div>
        <p className="multichat-picker-title">{tr("common.agents")}</p>
        <label className="multichat-picker-search"><AppIcon name="search" size={13} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("multichat.findAgent")} aria-label={tr("multichat.findAgent")} /></label>
        {matches.map((group) => (
          <ul key={group.id} className="multichat-picker-agents" style={{ "--project": group.color }}>
            {group.agents.map((agent) => (
              <li key={agent.id}><button type="button" onClick={() => onPick({ kind: "agent", id: agent.id })}><AgentAvatar session={agent} color={group.color} /><span className="multichat-picker-label">{agent.name}</span><small>{group.name}</small></button></li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}
