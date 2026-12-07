// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AgentConversation } from "../agent-conversation.jsx";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { profileCacheKey } from "../app/profile.js";
import { getCalendarProjectColor } from "./todos/todo-helpers.js";
import { agentChipStatus } from "../terminal-agent-switcher.jsx";
import { usePhone } from "../use-phone.js";
import { MULTICHAT_LAYOUTS, DEFAULT_LAYOUT, fitSlots, placeAgent } from "./multichat-layout.js";
import "./multichat-view.css";

// Shared with the sidebar: its agents drop into a slot too.
const DRAG_TYPE = "application/x-noyau-agent";

function readLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(profileCacheKey("multichat")) || "null");
    if (saved && MULTICHAT_LAYOUTS[saved.layout] && Array.isArray(saved.slots)) return saved;
  } catch { /* corrupted entry: start over */ }
  return { layout: DEFAULT_LAYOUT, slots: [] };
}

function useMultichatLayout(knownIds) {
  const [state, setState] = useState(readLayout);
  const slots = useMemo(() => fitSlots(state.slots, state.layout, knownIds), [state, knownIds]);
  const save = useCallback((next) => {
    setState(next);
    try { localStorage.setItem(profileCacheKey("multichat"), JSON.stringify(next)); } catch { /* private mode */ }
  }, []);
  return {
    layout: state.layout,
    slots,
    setLayout: (layout) => save({ layout, slots: fitSlots(slots, layout, knownIds) }),
    setSlots: (next) => save({ layout: state.layout, slots: next }),
  };
}

function AgentAvatar({ session, color }) {
  return <span className="multichat-avatar" style={{ "--project": color }}>{session.logoUrl ? <img src={session.logoUrl} alt="" /> : String(session.name || "A").trim().slice(0, 1).toUpperCase()}</span>;
}

function AgentList({ groups, placed, onPick }) {
  return (
    <aside className="multichat-agents" aria-label={tr("common.agents")}>
      <header><strong>{tr("common.agents")}</strong><small>{tr("multichat.dragHint")}</small></header>
      {groups.map((group) => (
        <section key={group.id} className="multichat-group" style={{ "--project": group.color }}>
          <h3><i aria-hidden="true" />{group.name}</h3>
          <ul>
            {group.agents.map((agent) => {
              const status = agentChipStatus(agent);
              return (
                // Browsers do not start a drag from a <button>: the list item carries it.
                <li key={agent.id} draggable onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, agent.id); event.dataTransfer.effectAllowed = "move"; }}>
                  <button type="button" className={placed.has(agent.id) ? "is-placed" : ""} aria-pressed={placed.has(agent.id)} title={tr("multichat.addAgent", agent.name)} onClick={() => onPick(agent.id)}>
                    <AgentAvatar session={agent} color={group.color} />
                    <span className="multichat-agent-name">{agent.name}<small><i className={`agent-state-dot ${status.state}`} aria-hidden="true" />{status.label}</small></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </aside>
  );
}

function Cell({ session, project, color, api, agents, expanded, onExpand, onClose, onOpen }) {
  const post = (path, body) => api(`/api/sessions/${encodeURIComponent(session.id)}/${path}`, { method: "POST", body: JSON.stringify(body || {}) });
  const submit = (text) => {
    void post("message", { text }).catch((error) => window.dispatchEvent(new CustomEvent("noyau:submit-failed", { detail: { sessionId: session.id, text, error: error.message } })));
  };
  return (
    <article className={`multichat-cell${expanded ? " is-expanded" : ""}`} style={{ "--project": color }} aria-label={session.name}>
      <header className="multichat-cell-head">
        <AgentAvatar session={session} color={color} />
        <strong>{session.name}</strong>
        {project && <small className="multichat-project-tag">{project.name}</small>}
        <span className="multichat-cell-actions">
          <button type="button" onClick={onOpen} title={tr("multichat.openFull")} aria-label={tr("multichat.openFull")}><AppIcon name="external" size={13} /></button>
          <button type="button" onClick={onExpand} title={expanded ? tr("multichat.restore") : tr("multichat.expand")} aria-label={expanded ? tr("multichat.restore") : tr("multichat.expand")} aria-pressed={expanded}><AppIcon name="expand" size={13} /></button>
          <button type="button" onClick={onClose} title={tr("multichat.removeFromGrid")} aria-label={tr("multichat.removeFromGrid")}><AppIcon name="close" size={13} /></button>
        </span>
      </header>
      <AgentConversation
        variant="cell"
        session={session}
        connected
        api={api}
        agents={agents}
        onSubmit={submit}
        onForceSubmit={submit}
        onStop={() => { void post("interrupt").catch(() => {}); }}
      />
    </article>
  );
}

function EmptySlot({ index, onDropAgent }) {
  const [over, setOver] = useState(false);
  return (
    <div className={`multichat-slot${over ? " is-over" : ""}`} onDragOver={(event) => { if ([...event.dataTransfer.types].includes(DRAG_TYPE)) { event.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); const id = event.dataTransfer.getData(DRAG_TYPE); if (id) onDropAgent(id, index); }}>
      <AppIcon name="plus" size={18} />
      <span>{tr("multichat.dropHere")}</span>
    </div>
  );
}

// Several live conversations side by side: pick a grid, drag agents into it.
export default function MultichatView({ api, sessions, projects, onOpenSession }) {
  const phone = usePhone();
  const agents = useMemo(() => sessions.filter((item) => item.id && item.assistant !== "shell"), [sessions]);
  const knownIds = useMemo(() => new Set(agents.map((item) => item.id)), [agents]);
  const { layout, slots, setLayout, setSlots } = useMultichatLayout(knownIds);
  const [expanded, setExpanded] = useState(null);
  const projectOf = (session) => projects.find((project) => project.id === session.projectId) || null;
  const colorOf = (session) => getCalendarProjectColor(session.projectId || session.id, projects);
  const groups = useMemo(() => {
    const byProject = new Map();
    for (const agent of agents) {
      const key = agent.projectId || "";
      if (!byProject.has(key)) byProject.set(key, []);
      byProject.get(key).push(agent);
    }
    return [...byProject.entries()].map(([id, list]) => {
      const project = projects.find((item) => item.id === id);
      return { id: id || "none", name: project?.name || tr("multichat.noProject"), color: getCalendarProjectColor(id || list[0].id, projects), agents: list };
    });
  }, [agents, projects]);
  const placed = useMemo(() => new Set(slots.filter(Boolean)), [slots]);
  const place = (id, index = null) => {
    const next = placeAgent(slots, id, index);
    if (next === slots && index === null) setSlots(placeAgent(slots, id, slots.length - 1));
    else setSlots(next);
  };
  const remove = (index) => { setSlots(slots.map((item, i) => (i === index ? null : item))); if (expanded === index) setExpanded(null); };
  useEffect(() => { if (expanded !== null && !slots[expanded]) setExpanded(null); }, [slots, expanded]);
  const [rows, cols] = MULTICHAT_LAYOUTS[layout];
  const filled = slots.map((id, index) => ({ id, index })).filter((item) => item.id);

  return (
    <div className={`multichat${phone ? " is-phone" : ""}`}>
      <div className="multichat-toolbar" role="toolbar" aria-label={tr("multichat.layout")}>
        {!phone && <span className="multichat-toolbar-label">{tr("multichat.layout")}</span>}
        {!phone && Object.keys(MULTICHAT_LAYOUTS).map((key) => (
          <button type="button" key={key} aria-pressed={layout === key} onClick={() => setLayout(key)}>{key.replace("x", "×")}</button>
        ))}
        <button type="button" className="multichat-clear" onClick={() => setSlots(slots.map(() => null))} disabled={!filled.length} title={tr("multichat.clear")} aria-label={tr("multichat.clear")}><AppIcon name="trash" size={14} /></button>
      </div>
      <div className="multichat-body">
        <AgentList groups={groups} placed={placed} onPick={(id) => (placed.has(id) ? remove(slots.indexOf(id)) : place(id))} />
        {phone ? (
          <div className="multichat-swipe" aria-label={tr("multichat.title")}>
            {filled.length === 0 && <p className="multichat-empty">{tr("multichat.phoneEmpty")}</p>}
            {filled.map(({ id, index }) => {
              const session = agents.find((item) => item.id === id);
              return <Cell key={id} session={session} project={projectOf(session)} color={colorOf(session)} api={api} agents={agents} expanded={false} onExpand={() => onOpenSession(id)} onClose={() => remove(index)} onOpen={() => onOpenSession(id)} />;
            })}
          </div>
        ) : (
          <div className="multichat-grid" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {slots.map((id, index) => {
              if (expanded !== null && expanded !== index) return null;
              const session = id && agents.find((item) => item.id === id);
              if (!session) return <EmptySlot key={`slot-${index}`} index={index} onDropAgent={place} />;
              return (
                <div key={id} className="multichat-slot-wrap" onDragOver={(event) => { if ([...event.dataTransfer.types].includes(DRAG_TYPE)) event.preventDefault(); }} onDrop={(event) => { const dropped = event.dataTransfer.getData(DRAG_TYPE); if (dropped) { event.preventDefault(); place(dropped, index); } }}>
                  <Cell session={session} project={projectOf(session)} color={colorOf(session)} api={api} agents={agents} expanded={expanded === index} onExpand={() => setExpanded(expanded === index ? null : index)} onClose={() => remove(index)} onOpen={() => onOpenSession(id)} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
