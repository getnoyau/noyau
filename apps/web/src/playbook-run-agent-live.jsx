// SPDX-License-Identifier: AGPL-3.0-only
// A run agent, live and compact: its state in plain words, then its last messages, tool calls and output,
// read from the same conversation feed as the agent's own view.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { chipLabel } from "./tool-activity.jsx";

const FEED_LIMIT = 8;
const WORKING_POLL_MS = 3500;
const IDLE_POLL_MS = 10_000;
const MAX_ITEMS = 12;
const MESSAGE_CHARS = 220;
const LIVE_LINES = 3;

const oneLine = (text, max) => {
  const line = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const stamp = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);

// working, waiting for the founder (and what to do), or idle.
export function agentPhase(agent) {
  if (agent.takenOver) return { id: "held", label: tr("playbooks.youHaveControl") };
  // A site waiting for the founder's OK blocks every action: it is the first thing to do.
  if (agent.approval?.site) return { id: "waiting", label: tr("playbooks.waitingYou"), todo: tr("playbooks.siteNeedsOk", agent.approval.site.replace(/^https?:\/\//, "")), allowSite: agent.approval.site };
  if (agent.ask) return { id: "waiting", label: tr("playbooks.waitingYou"), todo: agent.ask.reason || "" };
  const state = agent.status?.state;
  if (state === "waiting") return { id: "waiting", label: tr("playbooks.waitingYou"), todo: agent.status.detail || agent.status.label || "" };
  if (state === "working") return { id: "working", label: tr("playbooks.agentWorking") };
  if (state === "error") return { id: "error", label: tr("playbooks.agentError") };
  return { id: "idle", label: tr("playbooks.agentIdle") };
}

// Messages and tool calls in time order, then the live output's last lines (thinking, command output).
export function feedLines(feed) {
  const messages = (feed?.messages || []).filter((message) => message.text && !message.kind).map((message) => ({
    id: `m-${message.stableId || message.at}`, at: stamp(message.at), kind: message.direction === "in" ? "in" : "out", text: oneLine(message.text, MESSAGE_CHARS),
  }));
  const tools = (feed?.tools || []).map((call, index) => ({
    id: `t-${call.id || index}`, at: stamp(call.at), kind: "tool", chip: chipLabel(call, false), text: oneLine(call.title || call.name, 120), status: call.status || "done",
  }));
  return [...messages, ...tools].filter((item) => item.text).sort((a, b) => a.at - b.at).slice(-MAX_ITEMS);
}

export function openConversation(sessionId) {
  window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?session=${encodeURIComponent(sessionId)}` } }));
}

export function AgentLive({ api, agent }) {
  const [feed, setFeed] = useState(null);
  const working = agent.status?.state === "working";
  useEffect(() => {
    let isAlive = true;
    let timer = null;
    const load = () => {
      if (document.visibilityState === "hidden") { timer = setTimeout(load, IDLE_POLL_MS); return; }
      api(`/api/sessions/${encodeURIComponent(agent.sessionId)}/conversation?limit=${FEED_LIMIT}`)
        .then((reply) => { if (isAlive) setFeed(reply); })
        .catch(() => {})
        .finally(() => { if (isAlive) timer = setTimeout(load, working ? WORKING_POLL_MS : IDLE_POLL_MS); });
    };
    load();
    return () => { isAlive = false; clearTimeout(timer); };
  }, [api, agent.sessionId, working]);

  const items = feedLines(feed);
  const live = working ? String(feed?.activity || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(-LIVE_LINES) : [];
  // Stuck to the bottom like the conversation, unless the founder scrolled up to read.
  const logRef = useRef(null);
  const stick = useRef(true);
  const key = `${items.at(-1)?.id || ""}:${live.join("|")}`;
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log && stick.current) log.scrollTop = log.scrollHeight;
  }, [key]);
  if (!feed) return <div className="pb-live pb-live-empty" aria-busy="true" />;
  if (!items.length && !live.length) return null;
  return <ol className="pb-live" ref={logRef} aria-live="polite" data-testid="playbook-agent-live"
    onScroll={(event) => { const log = event.currentTarget; stick.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24; }}>
    {items.map((item) => <li key={item.id} className={`pb-live-${item.kind}${item.status === "error" ? " is-failed" : ""}`}>
      {item.kind === "tool"
        ? <><span className="pb-live-chip">{item.status === "running" ? <i className="tool-chip-spin" aria-hidden="true" /> : null}{item.chip}</span><span className="pb-live-text">{item.text}</span></>
        : <><AppIcon name={item.kind === "in" ? "people" : "chat"} size={12} /><span className="pb-live-text">{item.text}</span></>}
    </li>)}
    {live.length > 0 && <li className="pb-live-now" data-testid="playbook-agent-now"><i className="tool-chip-spin" aria-hidden="true" /><span className="pb-live-text">{live.join(" · ")}</span></li>}
  </ol>;
}
