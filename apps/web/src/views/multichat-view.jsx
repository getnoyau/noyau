// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AgentConversation } from "../agent-conversation.jsx";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { profileCacheKey } from "../app/profile.js";
import { useModules } from "../app-modules.js";
import { usePersona } from "../use-persona.js";
import { usePluginContributions } from "../plugins/views.jsx";
import { getCalendarProjectColor } from "./todos/todo-helpers.js";
import { agentChipStatus, AgentStateLabel } from "../terminal-agent-switcher.jsx";
import { useMediaQuery } from "../use-phone.js";
import { useScrollEdges } from "../ui/scroll-edges.jsx";
import { MULTICHAT_LAYOUTS, DEFAULT_LAYOUT, fitSlots, itemKey, placeItem, updateSlot } from "./multichat-layout.js";
import { availableModules, moduleItem } from "./multichat-modules.js";
import { AGENT_DRAG, AgentAvatar, ModuleSlot, SlotFrame, SlotPicker, acceptsDrop, droppedItem, moduleLabel, startModuleDrag } from "./multichat-slots.jsx";
import "./multichat-view.css";

// What a list entry stands for: one agent, one plugin page, or every slot of a module kind.
const sourceKey = (item) => (item.kind === "agent" ? `agent:${item.id}` : item.kind === "plugin" ? `plugin:${item.view}` : item.kind);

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

function SourceList({ groups, modules, placedKeys, onPick }) {
  // Single slot: the list is a horizontal strip, faded on the side that hides more.
  const [stripRef] = useScrollEdges();
  return (
    <aside className="multichat-agents ny-scroll-fade" ref={stripRef} aria-label={tr("multichat.sources")}>
      <header><strong>{tr("multichat.modules")}</strong><small>{tr("multichat.dragHint")}</small></header>
      <ul className="multichat-modules">
        {modules.map((entry) => {
          const item = moduleItem(entry);
          const placed = placedKeys.has(sourceKey(item));
          return (
            // Browsers do not start a drag from a <button>: the list item carries it.
            <li key={entry.view || entry.kind} draggable onDragStart={(event) => startModuleDrag(event, item)}>
              <button type="button" className={placed ? "is-placed" : ""} aria-pressed={placed} title={tr("multichat.addAgent", moduleLabel(entry))} onClick={() => onPick(item)}>
                <span className="multichat-avatar is-module" aria-hidden="true"><AppIcon name={entry.icon} size={13} /></span>
                <span className="multichat-agent-name"><span>{moduleLabel(entry)}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      <header className="multichat-agents-head"><strong>{tr("common.agents")}</strong></header>
      {groups.map((group) => (
        <section key={group.id} className="multichat-group" style={{ "--project": group.color }}>
          <h3><i aria-hidden="true" />{group.name}</h3>
          <ul>
            {group.agents.map((agent) => {
              const status = agentChipStatus(agent);
              const placed = placedKeys.has(`agent:${agent.id}`);
              return (
                <li key={agent.id} draggable onDragStart={(event) => { event.dataTransfer.setData(AGENT_DRAG, agent.id); event.dataTransfer.effectAllowed = "move"; }}>
                  <button type="button" className={placed ? "is-placed" : ""} aria-pressed={placed} title={tr("multichat.addAgent", agent.name)} onClick={() => onPick({ kind: "agent", id: agent.id })}>
                    <AgentAvatar session={agent} color={group.color} />
                    <span className="multichat-agent-name"><span>{agent.name}</span><small><i className={`agent-state-dot ${status.state}`} aria-hidden="true" /><AgentStateLabel status={status} /></small></span>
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

function AgentCell({ session, project, color, api, agents, expanded, onExpand, onClose, onOpen }) {
  const post = (path, body) => api(`/api/sessions/${encodeURIComponent(session.id)}/${path}`, { method: "POST", body: JSON.stringify(body || {}) });
  const submit = (text) => {
    void post("message", { text }).catch((error) => window.dispatchEvent(new CustomEvent("noyau:submit-failed", { detail: { sessionId: session.id, text, error: error.message } })));
  };
  return (
    <SlotFrame label={session.name} avatar={<AgentAvatar session={session} color={color} />} tag={project?.name} color={color} expanded={expanded} onExpand={onExpand} onClose={onClose} onOpen={onOpen} openLabel={tr("multichat.openFull")}>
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
    </SlotFrame>
  );
}

// Accepts an agent or a module dropped from the lists (or an agent from the sidebar).
function useDropTarget(onDrop) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (event) => { if (acceptsDrop(event)) { event.preventDefault(); setOver(true); } },
      onDragLeave: () => setOver(false),
      onDrop: (event) => { const item = droppedItem(event); setOver(false); if (item) { event.preventDefault(); onDrop(item); } },
    },
  };
}

function EmptySlot({ onDrop, picker }) {
  const [picking, setPicking] = useState(false);
  const { over, handlers } = useDropTarget(onDrop);
  return (
    <div className={`multichat-slot${over ? " is-over" : ""}${picking ? " is-picking" : ""}`} {...handlers}>
      {picking ? picker(() => setPicking(false)) : (
        <button type="button" className="multichat-slot-add" onClick={() => setPicking(true)}>
          <AppIcon name="plus" size={18} />
          <span>{tr("multichat.dropHere")}</span>
        </button>
      )}
    </div>
  );
}

function FilledSlot({ onDrop, children }) {
  const { over, handlers } = useDropTarget(onDrop);
  return <div className={`multichat-slot-wrap${over ? " is-over" : ""}`} {...handlers}>{children}</div>;
}

const SINGLE_QUERY = "(max-width: 899px)";

// Several live conversations and workspace modules side by side: pick a grid, drop agents or modules into it.
export default function MultichatView({ api, sessions, projects, onOpenSession, onView = () => {}, quotas = {}, assistants = [] }) {
  // Under 900 px the grid cells get too narrow to read: one slot at a time, picked from tabs.
  const single = useMediaQuery(SINGLE_QUERY);
  const workspaceModules = useModules();
  const { technical } = usePersona();
  const { plugins = [] } = usePluginContributions();
  const modules = useMemo(() => availableModules({ modules: workspaceModules, technical, plugins }), [workspaceModules, technical, plugins]);
  const allowedKinds = useMemo(() => new Set(modules.map((entry) => entry.view || entry.kind)), [modules]);
  const agents = useMemo(() => sessions.filter((item) => item.id && item.assistant !== "shell"), [sessions]);
  const knownIds = useMemo(() => new Set(agents.map((item) => item.id)), [agents]);
  const { layout, slots, setLayout, setSlots } = useMultichatLayout(knownIds);
  const [expanded, setExpanded] = useState(null);
  const [current, setCurrent] = useState(0);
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
  // A module turned off (or a profile change) hides its slots without forgetting them.
  const visible = (item) => item && (item.kind === "agent" || allowedKinds.has(item.kind === "plugin" ? item.view : item.kind));
  const placedKeys = useMemo(() => new Set(slots.filter(visible).map(sourceKey)), [slots, allowedKinds]);
  const place = (item, index = null) => {
    const next = placeItem(slots, item, index);
    // Grid full: the newest pick replaces the last slot.
    const placed = next === slots && index === null ? placeItem(slots, item, slots.length - 1) : next;
    setSlots(placed);
    // Phone: show what was just placed.
    const changed = placed.findIndex((entry, i) => entry && entry !== slots[i]);
    if (single && changed >= 0) setCurrent(changed);
  };
  const remove = (index) => { setSlots(slots.map((item, i) => (i === index ? null : item))); if (expanded === index) setExpanded(null); };
  const toggle = (item) => {
    const index = slots.findIndex((entry) => visible(entry) && sourceKey(entry) === sourceKey(item));
    if (index >= 0 && !single) remove(index);
    else if (index >= 0) setCurrent(index);
    else place(item);
  };
  useEffect(() => { if (expanded !== null && !visible(slots[expanded])) setExpanded(null); }, [slots, expanded]);
  const [rows, cols] = MULTICHAT_LAYOUTS[layout];
  const filled = slots.map((item, index) => ({ item, index })).filter(({ item }) => visible(item));
  const titleOf = (item) => {
    if (item.kind === "agent") return agents.find((agent) => agent.id === item.id)?.name || "";
    return moduleLabel(modules.find((entry) => (entry.view || entry.kind) === (item.view || item.kind)) || item);
  };
  const picker = (index) => (close) => <SlotPicker modules={modules} groups={groups} onCancel={close} onPick={(item) => { close(); place(item.kind === "agent" ? item : moduleItem(item), index); }} />;

  const renderSlot = (item, index, { isExpanded, onExpand }) => {
    if (item.kind === "agent") {
      const session = agents.find((agent) => agent.id === item.id);
      return <AgentCell session={session} project={projectOf(session)} color={colorOf(session)} api={api} agents={agents} expanded={isExpanded} onExpand={onExpand} onClose={() => remove(index)} onOpen={() => onOpenSession(item.id)} />;
    }
    return <ModuleSlot item={item} title={titleOf(item)} expanded={isExpanded} onExpand={onExpand} onClose={() => remove(index)} onUpdate={(changes) => setSlots(updateSlot(slots, index, changes))} onView={onView} onOpenSession={onOpenSession} api={api} sessions={sessions} agents={agents} projects={projects} colorOf={colorOf} quotas={quotas} assistants={assistants} />;
  };

  const shown = filled.find((entry) => entry.index === current) || filled[0];
  const [switcherRef] = useScrollEdges();
  return (
    <div className={`multichat${single ? " is-single" : ""}`}>
      <div className="multichat-toolbar" role="toolbar" aria-label={tr("multichat.layout")}>
        {!single && <span className="multichat-toolbar-label">{tr("multichat.layout")}</span>}
        {!single && Object.keys(MULTICHAT_LAYOUTS).map((key) => (
          <button type="button" key={key} aria-pressed={layout === key} onClick={() => setLayout(key)}>{key.replace("x", "×")}</button>
        ))}
        {single && (
          <div className="multichat-switcher ny-scroll-fade" ref={switcherRef} role="tablist" aria-label={tr("multichat.switcher")}>
            {filled.map(({ item, index }) => (
              <button type="button" role="tab" key={`${index}:${itemKey(item)}`} aria-selected={shown?.index === index} onClick={() => setCurrent(index)}>{titleOf(item)}</button>
            ))}
          </div>
        )}
        <button type="button" className="multichat-clear" onClick={() => setSlots(slots.map(() => null))} disabled={!filled.length} title={tr("multichat.clear")} aria-label={tr("multichat.clear")}><AppIcon name="trash" size={14} /></button>
      </div>
      <div className="multichat-body">
        <SourceList groups={groups} modules={modules} placedKeys={placedKeys} onPick={toggle} />
        {single ? (
          <div className="multichat-single">
            {shown ? <React.Fragment key={shown.index}>{renderSlot(shown.item, shown.index, { isExpanded: false, onExpand: null })}</React.Fragment>
              : <p className="multichat-empty">{tr("multichat.phoneEmpty")}</p>}
          </div>
        ) : (
          <div className="multichat-grid" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {slots.map((item, index) => {
              if (expanded !== null && expanded !== index) return null;
              // Keyed by position: binding a module to a note or a project never remounts it.
              if (!visible(item)) return <EmptySlot key={`empty-${index}`} onDrop={(dropped) => place(dropped, index)} picker={picker(index)} />;
              return (
                <FilledSlot key={`slot-${index}-${item.kind}-${item.id || item.view || ""}`} onDrop={(dropped) => place(dropped, index)}>
                  {renderSlot(item, index, { isExpanded: expanded === index, onExpand: () => setExpanded(expanded === index ? null : index) })}
                </FilledSlot>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
