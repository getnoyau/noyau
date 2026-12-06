// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef } from "react";
import { tr } from "./i18n.js";
import { AutonomousBadge } from "./autonomous-badge.jsx";
export function agentsInSameProject(session, sessions) {
  if (!session?.projectId) return [];
  // Parent passes the exact order used by the sidebar, including favorites and chosen sort.
  return sessions.filter((item) => item.projectId === session.projectId && item.id);
}
export function TerminalAgentSwitcher({ session, sessions, onOpen, rightSlot = null }) {
  const list = agentsInSameProject(session, sessions); const nav = useRef(null);
  useEffect(() => {
    const parent = nav.current; const active = parent?.querySelector('[aria-current="page"]');
    if (!parent || !active) return;
    const left = active.offsetLeft - parent.offsetLeft;
    if (left < parent.scrollLeft || left + active.offsetWidth > parent.scrollLeft + parent.clientWidth) parent.scrollTo({ left: Math.max(0, left - parent.clientWidth / 3), behavior: "smooth" });
  }, [session.id]);
  if (list.length < 2 && !rightSlot) return null;
  return (
    <div className="terminal-switcher-row">
      {list.length >= 2 && <nav className="terminal-agent-switcher" ref={nav} aria-label={tr("terminal.projectAgents")}>{list.map((agent) => <button type="button" key={agent.id} aria-current={agent.id === session.id ? "page" : undefined} onClick={() => onOpen(agent.id)}><i className={`agent-state-dot ${agent.agentStatus?.state || "available"}`} /><span>{agent.name}</span><AutonomousBadge autonomous={agent.autonomous}/></button>)}</nav>}
      {rightSlot && <div className="terminal-switcher-right">{rightSlot}</div>}
    </div>
  );
}
