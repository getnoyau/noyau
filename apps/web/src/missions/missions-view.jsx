// SPDX-License-Identifier: AGPL-3.0-only
// Missions: one card per agent at work, with where the job came from, how far it is, what it said last and what happened.
import React, { useEffect, useMemo, useState } from "react";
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
import { MissionFeatures } from "./mission-features.jsx";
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

// Steps of the agent's mission board: the same count, bar and current step as in its conversation.
function BoardProgress({ mission, showTitle }) {
  const { title, done, total, blocked, current } = mission;
  return (
    <div className="mission-board" data-testid="mission-board-progress">
      {showTitle && <strong>{title}</strong>}
      <span className="mission-board-count">{tr("missionStrip.steps", done, total)}</span>
      <StepProgress done={done} total={total} label={missionLabel(mission)} />
      {blocked > 0 && <span className="mission-board-blocked">{tr("missionStrip.blocked", blocked)}</span>}
      <span className="mission-board-current">{current ? current.title : tr("missionStrip.allDone")}</span>
    </div>
  );
}

function MissionCard({ mission, project, technical, onOpenAgent }) {
  const { session, task, output } = mission;
  const openAgent = () => onOpenAgent?.(session.id);
  const git = useTaskGit(task, { enabled: Boolean(task) });
  const state = session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available";
  // A question on the card is answered there: the button then only opens the conversation.
  const asking = Boolean(session.mission?.features?.some((feature) => feature.question?.text));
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

      {session.mission && <BoardProgress mission={session.mission} showTitle={session.mission.title !== mission.title} />}
      {session.mission?.features && <MissionFeatures mission={session.mission} />}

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
        <button type="button" className={mission.status === "needs-you" && !asking ? "primary" : "ghost"} onClick={openAgent}>
          {mission.status === "needs-you" && !asking ? tr("common.reply") : asking ? tr("missions.openConversation") : tr("missions.openAgent")}
        </button>
      </footer>
    </article>
  );
}

export function MissionsView({ sessions = [], projects = [], onOpenAgent, onView }) {
  const { technical } = usePersona();
  const { todos, inbox } = useMissionSources();
  const [filter, setFilter] = useState("active");
  const missions = useMemo(() => buildMissions({ sessions, todos: todos || [], inbox: inbox || [] }), [sessions, todos, inbox]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([id]) => [id, missions.filter(MISSION_FILTERS[id]).length])), [missions]);
  const shown = missions.filter(MISSION_FILTERS[filter]);
  const projectOf = (id) => projects.find((item) => item.id === id) || null;
  const loading = todos === null && !missions.length;

  return (
    <div className="page missions-page">
      {onView && <PageActions><Button variant="secondary" icon={<AppIcon name="board" size={16} />} onClick={() => onView("todos")}>{tr("missions.openBoard")}</Button></PageActions>}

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
          {shown.map((mission) => <MissionCard key={mission.id} mission={mission} project={projectOf(mission.session.projectId)} technical={technical} onOpenAgent={onOpenAgent} />)}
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
    </div>
  );
}

export default MissionsView;
