// SPDX-License-Identifier: AGPL-3.0-only
// Who carries a task: the agent's avatar, its name (opens it) and what it is doing right now.
import React from "react";
import { tr } from "../../i18n.js";
import { relativeTime } from "../../git-utils.js";
import { AgentIcon } from "../../app/project-icons.jsx";

const STATE_LABEL = {
  working: () => tr("board.agentWorking"),
  waiting: () => tr("board.agentWaiting"),
  limited: () => tr("board.agentLimited"),
};

export function agentState(session, archived) {
  if (archived) return "archived";
  const state = session?.agentStatus?.subagents ? "working" : session?.agentStatus?.state;
  return state || (session ? "available" : "unknown");
}

export function agentStateLabel(state, session) {
  if (STATE_LABEL[state]) return STATE_LABEL[state]();
  if (state === "archived") return tr("board.agentArchived");
  const at = session?.activityAt;
  return at ? tr("board.agentIdleSince", relativeTime(at)) : tr("board.agentIdle");
}

export function TaskAgentLine({ todo, session, onOpenAgent, corner = null }) {
  const name = session?.name || todo.sessionName || todo.takenBy || tr("common.agent");
  const state = agentState(session, todo.sessionArchived);
  const canOpen = Boolean(onOpenAgent && todo.sessionId && !todo.sessionArchived);
  const identity = (
    <>
      <span className="task-agent-avatar">
        <AgentIcon assistant={session?.assistant || "claude"} logoUrl={session?.logoUrl || null} small />
        <i className={`agent-state-dot ${state}`} aria-hidden="true" />
      </span>
      <span className="task-agent-text">
        <span className="task-agent-name">{name}</span>
        <small>{agentStateLabel(state, session)}</small>
      </span>
    </>
  );
  return (
    <div className="task-agent-line" data-state={state}>
      {canOpen
        ? <button type="button" className="task-agent-open" onClick={(event) => { event.stopPropagation(); onOpenAgent(todo.sessionId); }} title={tr("task.openAgent", name)}>{identity}</button>
        : <span className="task-agent-open">{identity}</span>}
      {corner && <span className="task-agent-corner">{corner}</span>}
    </div>
  );
}
