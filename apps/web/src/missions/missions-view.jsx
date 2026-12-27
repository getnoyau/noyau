// SPDX-License-Identifier: AGPL-3.0-only
// Missions: every mission board first, then one card per agent at work, with where its job came from, what it said last and what happened.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { api } from "../app/api.js";
import { AppIcon } from "../app-icon.jsx";
import { relativeTime } from "../git-utils.js";
import { AgentIcon } from "../app/project-icons.jsx";
import { usePersona } from "../use-persona.js";
import { TaskGitStrip, useTaskGit } from "../views/todos/task-git.jsx";
import { TaskReviewBadge } from "../tasks/task-review-badge.jsx";
import { buildMissions, MISSION_FILTERS, MISSION_STEPS } from "./missions-model.js";
import { missionLabel } from "./mission-bar.jsx";
import { StepProgress } from "../ui/step-progress.jsx";
import { PageActions } from "../shell/page-head.jsx";
import { Button } from "../ui/button.jsx";
import { MissionBoardList, missionKey } from "./mission-board-list.jsx";
import { openQuestions } from "./mission-boards.js";
import { Segmented } from "../ui/segmented.jsx";
import { Select } from "../ui/select.jsx";
import "./missions-view.css";

const POLL_MS = 15_000;
// Last answers kept across visits: coming back paints at once, then refreshes.
let cached = { todos: null, inbox: null };

const STATUS = {
  running: () => tr("missions.statusRunning"),
  "needs-you": () => tr("missions.statusNeedsYou"),
  blocked: () => tr("missions.statusBlocked"),
  review: () => tr("missions.statusReview"),
  done: () => tr("missions.statusDone"),
  paused: () => tr("missions.statusPaused"),
  idle: () => tr("missions.statusIdle"),
};
const ORIGIN = {
  task: () => tr("missions.originTask"),
  autonomous: () => tr("missions.originAutonomous"),
  team: () => tr("missions.originTeam"),
  manual: () => tr("missions.originManual"),
};
const STEP = { todo: () => tr("missions.stepTodo"), doing: () => tr("missions.stepDoing"), review: () => tr("missions.stepReview"), done: () => tr("missions.stepDone") };
const FILTERS = [["active", () => tr("missions.filterActive")], ["attention", () => tr("missions.filterAttention")], ["done", () => tr("missions.filterDone")], ["all", () => tr("missions.filterAll")]];

// Technical notes (PR numbers, file counts) stay for developers; other profiles read what they mean.
function eventText(event, technical) {
  switch (event.kind) {
    case "created": return tr("missions.eventCreated");
    case "started": return tr("missions.eventStarted");
    case "reply": return tr("missions.eventReplied");
    case "asked": return tr("missions.eventAsked");
    case "done": return tr("missions.eventDone");
    case "review": return technical ? event.text : tr("missions.eventSentForReview");
    case "shipped": return technical ? event.text : tr("missions.eventShipped");
    case "stopped": return technical ? event.text : tr("missions.eventStopped");
    case "progress": return technical ? event.text : tr("missions.eventProgress");
    default: return event.text;
  }
}

function useMissionSources() {
  const [sources, setSources] = useState(cached);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState === "hidden") return;
      const [todos, inbox] = await Promise.all([
        api("/api/todos").then((value) => (Array.isArray(value) ? value : value?.todos || []), () => cached.todos),
        api("/api/inbox").then((value) => value?.items || [], () => cached.inbox),
      ]);
      cached = { todos: todos || [], inbox: inbox || [] };
      if (alive) setSources(cached);
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, []);
  return sources;
}

function MissionProgress({ progress }) {
  if (!progress) return null;
  return (
    <div className="mission-progress" role="img" aria-label={tr("missions.progressLabel", STEP[progress.step](), progress.index, progress.total)}>
      <div className="mission-progress-bar">{MISSION_STEPS.map((step, index) => <i key={step} className={index < progress.index ? "on" : ""} />)}</div>
      <span>{STEP[progress.step]()}</span>
    </div>
  );
}

// Steps of the agent's mission board, as in its conversation; the whole mission and its questions open in the Missions list.
function BoardProgress({ mission, showTitle, onOpen }) {
  const { title, done, total, blocked, current } = mission;
  return (
    <button type="button" className="mission-board" data-testid="mission-board-progress" title={tr("missions.openMission")} onClick={onOpen}>
      {showTitle && <strong>{title}</strong>}
      <span className="mission-board-count">{tr("missionStrip.steps", done, total)}</span>
      <StepProgress done={done} total={total} label={missionLabel(mission)} />
      {blocked > 0 && <span className="mission-board-blocked">{tr("missionStrip.blocked", blocked)}</span>}
      <span className="mission-board-current">{current ? current.title : tr("missionStrip.allDone")}</span>
    </button>
  );
}

function MissionCard({ mission, project, technical, onOpenAgent, onOpenMission }) {
  const { session, task, output } = mission;
  const openAgent = () => onOpenAgent?.(session.id);
  const git = useTaskGit(task, { enabled: Boolean(task) });
  const state = session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available";
  // A question of its mission is answered in the Missions list: the button leads there.
  const asking = Boolean(session.mission && openQuestions(session.mission).length);
  return (
    <article className="mission-card" data-status={mission.status}>
      <header className="mission-card-head">
        <span className="mission-avatar">
          <AgentIcon assistant={session.assistant} logoUrl={session.logoUrl} autonomous={session.autonomous} small />
          <i className={`agent-state-dot ${state}`} aria-hidden="true" />
          <button type="button" className="mission-avatar-open" tabIndex={-1} aria-hidden="true" onClick={openAgent} />
        </span>
        <div className="mission-card-title">
          <h3 title={mission.title}>{mission.title}</h3>
          <p>
            <button type="button" className="mission-agent" title={tr("missions.openAgent")} onClick={openAgent}>{session.name}</button>
            {project && <span>{project.name}</span>}
            <span className={`mission-origin origin-${mission.origin}`}>{ORIGIN[mission.origin]()}</span>
            {mission.activityAt > 0 && <span>{relativeTime(mission.activityAt)}</span>}
          </p>
        </div>
        <span className={`mission-status status-${mission.status}`}><i />{STATUS[mission.status]()}</span>
      </header>

      {session.mission && <BoardProgress mission={session.mission} showTitle={session.mission.title !== mission.title} onOpen={() => onOpenMission(session.mission)} />}

      {(mission.progress || task) && (
        <div className="mission-work">
          <MissionProgress progress={mission.progress} />
          {task && <TaskGitStrip todo={task} git={git} detail={technical} />}
          {task && <TaskReviewBadge todo={task} />}
        </div>
      )}

      {output?.text && (
        <blockquote className={`mission-output kind-${output.kind || "reply"}`}>
          <small>{output.kind === "reply" ? tr("missions.lastReply") : mission.status === "needs-you" ? tr("missions.lastQuestion") : tr("missions.lastMessage")}</small>
          <p>{output.text}</p>
        </blockquote>
      )}

      <footer className="mission-card-foot">
        {mission.timeline.length > 0 ? (
          <details className="mission-timeline">
            <summary>{tr("missions.timeline", mission.timeline.length)}</summary>
            <ol>
              {mission.timeline.map((event, index) => (
                <li key={`${event.at}-${index}`} data-kind={event.kind}>
                  <i aria-hidden="true" />
                  <span>{eventText(event, technical)}</span>
                  <time dateTime={new Date(event.at).toISOString()}>{relativeTime(event.at)}</time>
                </li>
              ))}
            </ol>
          </details>
        ) : <span />}
        <button type="button" className={mission.status === "needs-you" ? "primary" : "ghost"} onClick={asking ? () => onOpenMission(session.mission) : openAgent}>
          {asking ? tr("missions.answerQuestion") : mission.status === "needs-you" ? tr("common.reply") : tr("missions.openAgent")}
        </button>
      </footer>
    </article>
  );
}

// Read again every few seconds: agents move their boards while the page is open.
function useMissionBoards(sessions) {
  const [state, setState] = useState({ missions: null, failed: false });
  const load = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    api("/api/missions").then((value) => setState({ missions: value.missions || [], failed: false }), () => setState((last) => ({ ...last, failed: true })));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [load]);
  // A board that moves reaches the session list first: the page follows it without waiting for its own timer.
  const moved = JSON.stringify(sessions.map((session) => session.mission && [session.mission.boardId, session.mission.updatedAt, session.mission.features]));
  const seen = useRef(moved);
  useEffect(() => {
    if (seen.current === moved) return;
    seen.current = moved;
    load();
  }, [moved, load]);
  return { ...state, reload: () => { load(); window.dispatchEvent(new Event("noyau:missions")); } };
}

// The agents at work, one card each: their conversation, task and history.
function AgentMissions({ sessions, projects, technical, onOpenAgent, onOpenMission, onView }) {
  const { todos, inbox } = useMissionSources();
  const [filter, setFilter] = useState("active");
  const missions = useMemo(() => buildMissions({ sessions, todos: todos || [], inbox: inbox || [] }), [sessions, todos, inbox]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([id]) => [id, missions.filter(MISSION_FILTERS[id]).length])), [missions]);
  const shown = missions.filter(MISSION_FILTERS[filter]);
  const projectOf = (id) => projects.find((item) => item.id === id) || null;
  const loading = todos === null && !missions.length;

  return (
    <>
      <div className="missions-filters" role="tablist" aria-label={tr("missions.filters")}>
        {FILTERS.map(([id, label]) => (
          <button type="button" role="tab" key={id} aria-selected={filter === id} onClick={() => setFilter(id)}>
            <span>{label()}</span><b>{counts[id]}</b>
          </button>
        ))}
      </div>

      {loading && <div className="missions-list" aria-busy="true">{[0, 1, 2].map((index) => <div key={index} className="mission-card mission-skeleton" />)}</div>}
      {!loading && shown.length > 0 && (
        <div className="missions-list">
          {shown.map((mission) => <MissionCard key={mission.id} mission={mission} project={projectOf(mission.session.projectId)} technical={technical} onOpenAgent={onOpenAgent} onOpenMission={onOpenMission} />)}
        </div>
      )}
      {!loading && !shown.length && (
        <div className="missions-empty">
          <span className="missions-empty-icon"><AppIcon name="robot" size={22} /></span>
          <h2>{filter === "attention" ? tr("missions.emptyAttention") : tr("missions.empty")}</h2>
          <p>{tr("missions.emptyHint")}</p>
          {onView && <button type="button" className="primary" onClick={() => onView("todos")}>{tr("missions.openBoard")}</button>}
        </div>
      )}
    </>
  );
}

export function MissionsView({ sessions = [], projects = [], onOpenAgent, onView }) {
  const { technical } = usePersona();
  const { missions, failed, reload } = useMissionBoards(sessions);
  // A notification opens /?view=missions&project=…; the tab is only in the address for links.
  const [tab, setTab] = useState(() => (new URLSearchParams(location.search).get("tab") === "agents" ? "agents" : "missions"));
  const [projectId, setProjectId] = useState(() => new URLSearchParams(location.search).get("project") || "");
  const [openKey, setOpenKey] = useState("");
  const openMission = (mission) => { setProjectId(""); setOpenKey(missionKey(mission)); setTab("missions"); };
  const names = new Map((missions || []).map((mission) => [mission.projectId, mission.projectName]));
  // A filter on a project with no mission left would show an empty page with no way to see why.
  const chosen = names.has(projectId) ? projectId : "";

  return (
    <div className="page missions-page">
      {onView && <PageActions><Button variant="secondary" icon={<AppIcon name="board" size={16} />} onClick={() => onView("todos")}>{tr("missions.openBoard")}</Button></PageActions>}
      <div className="missions-bar">
        <Segmented label={tr("missions.view")} value={tab} onChange={setTab} options={[{ value: "missions", label: tr("missions.tabBoards") }, { value: "agents", label: tr("missions.tabAgents") }]} />
        {tab === "missions" && names.size > 1 && (
          <Select className="missions-project" label={tr("missions.projectFilter")} value={chosen} onChange={setProjectId}
            options={[{ value: "", label: tr("missions.allProjects") }, ...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))]} />
        )}
      </div>
      {tab === "missions"
        ? <MissionBoardList missions={missions} failed={failed} projectId={chosen} sessions={sessions} technical={technical} openKey={openKey} onOpenKey={setOpenKey} onOpenAgent={onOpenAgent} onChanged={reload} />
        : <AgentMissions sessions={sessions} projects={projects} technical={technical} onOpenAgent={onOpenAgent} onOpenMission={openMission} onView={onView} />}
    </div>
  );
}

export default MissionsView;
