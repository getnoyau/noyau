// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { AutonomousBadge } from "./autonomous-badge.jsx";
import { matchesKeybinding } from "./keybindings.js";

export function agentsInSameProject(session, sessions) {
  if (!session?.projectId) return [];
  // Parent passes the exact order used by the sidebar, including favorites and chosen sort.
  return sessions.filter((item) => item.projectId === session.projectId && item.id);
}

// Compact age for a chip: "12s", "4m", "2h".
export function compactElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds >= 3600) return tr("cockpit.hours", Math.floor(seconds / 3600));
  if (seconds >= 60) return tr("cockpit.minutes", Math.floor(seconds / 60));
  return tr("cockpit.seconds", seconds);
}

// `word` names the state; `label` is what shows next to the dot. Calm states (working, done)
// show no word: the dot already says it, so the word only reaches screen readers and the tooltip.
export function agentChipStatus(agent, now = Date.now()) {
  const { state, since } = agent.agentStatus || {};
  if (state === "working") {
    const start = Date.parse(since || "") || Number(since) || 0;
    return { state, word: tr("cockpit.working"), label: start ? compactElapsed(now - start) : "" };
  }
  if (state === "waiting") return { state, word: tr("cockpit.needsYou"), label: tr("cockpit.needsYou") };
  if (state === "limited") return { state, word: tr("cockpit.limited"), label: tr("cockpit.limited") };
  return { state: "available", word: tr("cockpit.done"), label: "" };
}

export function statusTitle(status) {
  return status.label && status.label !== status.word ? `${status.word} · ${status.label}` : status.word;
}

// Visible label next to the dot; the state word stays in the accessible name when the label omits it.
export function AgentStateLabel({ status, className }) {
  return <>
    {status.label !== status.word && <span className="ny-sr-only">{status.word}</span>}
    {status.label && <small className={className}>{status.label}</small>}
  </>;
}

export function stepAgent(list, currentId, direction) {
  const index = list.findIndex((agent) => agent.id === currentId);
  if (index < 0 || list.length < 2) return null;
  return list[(index + direction + list.length) % list.length].id;
}

// isListHidden: the calm sidebar already lists the agents; the shortcuts and the pinned messages stay.
export function TerminalAgentSwitcher({ session, sessions, onOpen, rightSlot = null, isListHidden = false }) {
  const list = agentsInSameProject(session, sessions);
  const nav = useRef(null);
  const [now, setNow] = useState(Date.now);
  const working = list.length > 1 && list.some((agent) => agent.agentStatus?.state === "working");
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [working]);

  useEffect(() => {
    const parent = nav.current; const active = parent?.querySelector('[aria-current="page"]');
    if (!parent || !active) return;
    const left = active.offsetLeft - parent.offsetLeft;
    if (left < parent.scrollLeft || left + active.offsetWidth > parent.scrollLeft + parent.clientWidth) parent.scrollTo({ left: Math.max(0, left - parent.clientWidth / 3), behavior: "smooth" });
  }, [session.id]);

  // Alt+Shift+←/→ (or the customizable thread.next/previous) cycles through the project's agents.
  const listRef = useRef(list); listRef.current = list;
  useEffect(() => {
    const onKey = (event) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const direction = matchesKeybinding(event, "agent.next") || matchesKeybinding(event, "thread.next") ? 1
        : matchesKeybinding(event, "agent.previous") || matchesKeybinding(event, "thread.previous") ? -1 : 0;
      if (!direction) return;
      const next = stepAgent(listRef.current, session.id, direction);
      if (!next) return;
      event.preventDefault();
      onOpen(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session.id, onOpen]);

  if (list.length < 2 && !rightSlot) return null;
  return (
    <div className={`terminal-switcher-row${isListHidden ? " is-list-hidden" : ""}`}>
      {list.length >= 2 && !isListHidden && <nav className="terminal-agent-switcher" ref={nav} aria-label={tr("terminal.projectAgents")} aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight">
        {list.map((agent) => {
          const status = agentChipStatus(agent, now);
          return <button type="button" key={agent.id} className={`agent-chip is-${status.state}`} aria-current={agent.id === session.id ? "page" : undefined} title={`${agent.name} · ${statusTitle(status)}`} onClick={() => { if (agent.id !== session.id) onOpen(agent.id); }}>
            <i aria-hidden="true" className={`agent-state-dot ${status.state}`} />
            <span className="agent-chip-name">{agent.name}</span>
            <AgentStateLabel status={status} className="agent-chip-status" />
            <AutonomousBadge autonomous={agent.autonomous}/>
          </button>;
        })}
      </nav>}
      {rightSlot && <div className="terminal-switcher-right">{rightSlot}</div>}
    </div>
  );
}
