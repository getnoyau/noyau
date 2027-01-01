// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { LOCALE, tr, trKey } from "../i18n.js";
import { agentTree, restingAgents } from "../shell/agent-tree.js";
import { compactRelativeTime } from "../shell/relative-time.js";
import { isCalmState } from "../shell/state-words.js";
import { homeState, homeTime } from "./home-logic.js";
import { groupThreads, NO_PROJECT } from "./thread-groups.js";

const STATE_LABEL = { working: trKey("api.workingAgentState"), asleep: trKey("api.asleep") };

function AgentRow({ session, isChild = false, now, units, onOpen }) {
  const state = homeState(session);
  return <button type="button" className={`ny-home-row${isChild ? " is-child" : ""}`} data-state={state} onClick={() => onOpen(session.id)}>
    {state === "working" ? <i className="ny-state-dot working" aria-hidden="true" /> : <i aria-hidden="true" />}
    <span>{session.name}</span>
    {isCalmState(state) && STATE_LABEL[state] && <span className="ny-sr-only">{tr(STATE_LABEL[state])}</span>}
    <time>{compactRelativeTime(homeTime(session), now, LOCALE, units)}</time>
  </button>;
}

// Phone home: the agents by project, as in the sidebar. Each project shows those at work or pinned and its latest others.
export function HomeProjects({ sessions, projects, projectIcon, now, units, onOpen }) {
  const [openGroups, setOpenGroups] = useState({});
  return <div className="ny-home-projects">
    {groupThreads(sessions, projects).map((group) => {
      const resting = restingAgents(group.sessions, (session) => session.favorite || homeState(session) === "working");
      const hidden = group.sessions.length - resting.length;
      const isOpen = Boolean(openGroups[group.id]) || hidden <= 1;
      const project = projects.find((item) => item.id === group.id);
      const name = group.id === NO_PROJECT ? tr(group.name) : group.name;
      return <section key={group.id} className="ny-home-project" aria-label={name}>
        <h3>{project && projectIcon?.(project)}<span>{name}</span></h3>
        {agentTree(isOpen ? group.sessions : resting).map(({ session, children }) => <React.Fragment key={session.id}>
          <AgentRow session={session} now={now} units={units} onOpen={onOpen} />
          {children.map((child) => <AgentRow key={child.id} session={child} isChild now={now} units={units} onOpen={onOpen} />)}
        </React.Fragment>)}
        {hidden > 1 && <button type="button" className="ny-home-others" onClick={() => setOpenGroups((all) => ({ ...all, [group.id]: !all[group.id] }))}>{isOpen ? tr("nav.showLess") : tr("shell.others", hidden)}</button>}
      </section>;
    })}
  </div>;
}
