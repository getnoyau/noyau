// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setScreenSignHidden, useScreenHolder } from "../screen-control/screen-holder.js";
import { AppIcon } from "../app-icon.jsx";
import { Mark } from "../noyau-mark.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { tr, LOCALE } from "../i18n.js";
import { compactRelativeTime, sessionState, ATTENTION_STATES } from "./relative-time.js";
import { groupThreadLanes, workedTime } from "../../../../packages/shared/thread-lanes.js";
import { wakeLabel } from "../../../../packages/shared/snooze-time.js";
import { useThreadSettings, openThreadMenu, runThreadAction } from "../threads/thread-actions.js";
import { useThreadRowPrefs } from "../thread-row-prefs.js";
import { useMediaQuery } from "../use-phone.js";
import { ThreadRowActions } from "../threads/thread-row-actions.jsx";
import { isJustDone } from "./sidebar-status-model.js";
import { filterThreads } from "../mobile/thread-groups.js";
import { MissionBar, missionLabel } from "../missions/mission-bar.jsx";
import { lazyList } from "../lazy-mount.jsx";
import { QuietMenu } from "./quiet-menu.jsx";
import { agentTree, restingAgents } from "./agent-tree.js";
import "./calm-sidebar.css";
import "./agent-navigator.css";
import "../core-agent.css";

const NO_PROJECT = "__none__";
const DRAG_TYPE = "application/x-noyau-agent";
const time = (value) => Date.parse(value || "") || 0;
const timestamp = (session, interactions = {}) => Math.max(Number(interactions?.[session.id]) || 0, workedTime(session), time(session.createdAt));
const byName = (a, b) => (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" });
const UNITS = { now: tr("common.now"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") };
const PILLS = { waiting: tr("shell.waiting"), limited: tr("common.limit"), error: tr("common.error") };

// Short screens: the lanes above the projects fold to a few rows, so the projects stay on screen (same height as sidebar-status.css).
const SHORT_SCREEN = "(min-width: 760px) and (max-height: 800px)";
const SHORT_LANE_ROWS = { attention: 3, working: 2 };

// Refreshes relative times every minute without re-rendering the whole sidebar.
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  return now;
}

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

// Last time each agent was on screen: an agent with activity after that has something new to read.
function useSeen(storageKey, activeId, sessions) {
  const key = `${storageKey}:seen`;
  const [seen, setSeen] = useState(() => readJson(key));
  useEffect(() => setSeen(readJson(key)), [key]);
  const mark = useCallback((id) => setSeen((previous) => {
    const at = Date.now();
    if (!id || at - (previous[id] || 0) < 5000) return previous;
    const next = Object.fromEntries(Object.entries({ ...previous, [id]: at }).sort((a, b) => b[1] - a[1]).slice(0, 300));
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
    return next;
  }), [key]);
  const previous = useRef(activeId);
  useEffect(() => { if (previous.current && previous.current !== activeId) mark(previous.current); previous.current = activeId; }, [activeId, mark]);
  useEffect(() => { if (activeId) mark(activeId); }, [activeId, sessions, mark]);
  return seen;
}

// Rows inside a closed <details> keep an offsetParent in Chromium: ask the engine instead.
const isShown = (item) => (item.checkVisibility ? item.checkVisibility() : item.offsetParent !== null);

function isUnread(session, { seen, interactions, activeId }) {
  if (session.id === activeId || sessionState(session) === "working") return false;
  const last = Math.max(Number(seen[session.id]) || 0, Number(interactions?.[session.id]) || 0);
  return last > 0 && workedTime(session) > last + 2000;
}

// One line per agent: state dot, optional project mark, name, unread dot, engine, time or attention pill.
const ThreadRow = React.memo(function ThreadRow({ session, lane, active, now, at, unread, showProject, rowPrefs, live }) {
  const { agentLabel, renderProjectIcon, projectOf } = live.current;
  const sessionsById = useMemo(() => ({ get: (id) => live.current.sessionsById.get(id) }), [live]);
  const state = sessionState(session);
  const done = isJustDone(session, now);
  const label = done ? tr("shell.justFinished") : tr(session.agentStatus?.label || "Available");
  const engine = agentLabel(session);
  const hasScreen = useScreenHolder().sessionId === session.id;
  const showProj = showProject && rowPrefs.showProject;
  const project = showProj ? projectOf(session) : null;
  const foreign = session.canEdit === false;
  const sharedTitle = foreign ? tr("common.shared2", session.owner?.name || "autre profil") : tr("shell.sharedOtherProfiles");
  const wake = lane === "snoozed" ? wakeLabel(session.snoozedUntil, now, LOCALE, { tomorrow: tr("common.tomorrow") }) : "";
  return (
    <div className={`ny-thread-row lane-${lane}${session.core ? " is-core" : ""}`} data-thread-id={session.id} onContextMenu={(event) => openThreadMenu(session, event)}>
      <button type="button" className={`ny-thread ny-nav-row ${state}${active ? " active" : ""}${unread ? " unread" : ""}`} aria-current={active ? "page" : undefined}
        draggable={!foreign} onDragStart={(event) => live.current.onDragStart(event, session)} onDragEnd={live.current.onDragEnd}
        onClick={() => { if (hasScreen) setScreenSignHidden(false); live.current.onOpen(session.id); }} title={[hasScreen && tr("screenControl.onScreen"), session.name, label, engine, project?.name, missionLabel(session.mission)].filter(Boolean).join(" · ")}>
        <i className={`ny-state-dot ${done ? "done" : state}`} role="img" aria-label={label} />
        {session.core && <Mark />}
        {showProj && <span className="ny-row-project" aria-hidden="true">{project ? renderProjectIcon(project) : <AppIcon name="folder" size={12}/>}</span>}
        <span className="ny-row-name">
          <strong>{session.favorite && lane !== "pinned" && !session.core && <b className="favorite-star" aria-label={tr("common.favourite")}>★</b>}{session.name}</strong>
          {(session.shared || foreign) && <b className="shared-star" title={sharedTitle}>⇄{foreign && session.owner?.name ? ` ${session.owner.name}` : ""}</b>}
          <MissionBar mission={session.mission} />
        </span>
        {session.favorite && !showProject && !session.core && <span className="nycl-pin" role="img" aria-label={tr("shell.pinned")} title={tr("shell.pinned")}><AppIcon name="pin" size={12}/></span>}
        {session.autonomous?.isManager && <span className="ny-row-manager" role="img" aria-label={tr("manager.role")} title={tr("manager.role")}><AppIcon name="manager" size={13}/></span>}
        {hasScreen && <span className="ny-row-screen" role="img" aria-label={tr("screenControl.onScreen")} data-testid="screen-control-row-sign"><AppIcon name="eye" size={13} /></span>}
        {unread && <i className="ny-unread-dot" role="img" aria-label={tr("shell.newActivity")} />}
        {rowPrefs.showEngine && hasEngineLogo(session.assistant) && (
          <span className={`ny-thread-engine${rowPrefs.showPrevEngine && session.switchedFrom && session.switchedFrom !== session.assistant && hasEngineLogo(session.switchedFrom) ? " has-stack" : ""}`} aria-hidden="true">
            {rowPrefs.showPrevEngine && session.switchedFrom && session.switchedFrom !== session.assistant && hasEngineLogo(session.switchedFrom) && (
              <span className="ny-thread-engine-prev" data-engine={session.switchedFrom}><EngineLogo id={session.switchedFrom} size={8} /></span>
            )}
            <EngineLogo id={session.assistant} size={12} />
          </span>
        )}
        {PILLS[state]
          ? <span className={`ny-row-pill ${state}`}>{PILLS[state]}</span>
          : rowPrefs.showTime && (lane === "snoozed"
            ? <time className="ny-thread-time ny-wake-time" dateTime={session.snoozedUntil} title={tr("common.wakes", wake)}>{wake}</time>
            : <time className="ny-thread-time" dateTime={session.workedAt || session.activityAt || undefined}>{compactRelativeTime(at, now, LOCALE, UNITS)}</time>)}
      </button>
      <ThreadRowActions session={session} lane={lane} sessionsById={sessionsById} />
    </div>
  );
});

// Desktop agent list: « Pour toi » and pinned first, then flat collapsible project headers; filters and keyboard navigation.
// askedId: the agent of the "Waiting for you" card, the single place to answer it; "For you" does not repeat it.
export function AgentNavigator({ askedId, sessions, projects = [], activeId, onOpen, onOpenMap, onNew, onClose, storageKey, sortMode = "recent", onCycleSort, sortLabel, lastInteractedMap = {}, renderProjectIcon, renderTeamGroups, agentLabel, isCalm = false, renderHead = null, onOpenArchives = null, askCard = null }) {
  const now = useMinute();
  const shortScreen = useMediaQuery(SHORT_SCREEN) && !isCalm;
  const [rowPrefs] = useThreadRowPrefs();
  const seen = useSeen(storageKey, activeId, sessions);
  const [collapsed, setCollapsed] = useState(() => readJson(storageKey));
  const [expandedGroups, setExpandedGroups] = useState({});
  useEffect(() => setCollapsed(readJson(storageKey)), [storageKey]);
  const saveCollapsed = useCallback((update) => setCollapsed((previous) => {
    const next = update(previous);
    if (next !== previous) try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch {}
    return next;
  }), [storageKey]);
  const toggleGroup = useCallback((projectId, isOpen) => saveCollapsed((previous) => {
    if (Boolean(previous[projectId]) === !isOpen) return previous;
    const next = { ...previous };
    if (isOpen) delete next[projectId]; else next[projectId] = true;
    return next;
  }), [saveCollapsed]);
  // « En pause » starts open, « Réglés » closed until opened once.
  const toggleLane = useCallback((lane, isOpen) => saveCollapsed((previous) => (previous[`lane:${lane}`] === !isOpen ? previous : { ...previous, [`lane:${lane}`]: !isOpen })), [saveCollapsed]);

  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [dragging, setDragging] = useState(null);
  const queryRef = useRef(null);
  const listRef = useRef(null);
  const toggleSearch = () => { if (searching) setQuery(""); setSearching(!searching); };
  useEffect(() => { if (searching) queryRef.current?.focus(); }, [searching]);

  const { workingSection } = useThreadSettings();
  // The core Noyau agent drives the platform: it always sits alone above every lane.
  const core = useMemo(() => sessions.find((session) => session.core) || null, [sessions]);
  const laneSessions = useMemo(() => (core ? sessions.filter((session) => session !== core) : sessions), [sessions, core]);
  const lanes = useMemo(() => groupThreadLanes(laneSessions, { now, interactions: lastInteractedMap, workingSection }), [laneSessions, now, lastInteractedMap, workingSection]);
  const sessionsById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const laneOf = useMemo(() => new Map(Object.entries(lanes).flatMap(([lane, list]) => list.map((session) => [session.id, lane]))), [lanes]);
  const unreadIds = useMemo(() => new Set(sessions.filter((session) => isUnread(session, { seen, interactions: lastInteractedMap, activeId })).map((session) => session.id)), [sessions, seen, lastInteractedMap, activeId]);
  // Snoozed and settled agents that need an answer are woken by threadLane, so they land here too.
  const attention = useMemo(() => [...lanes.pinned, ...lanes.working, ...lanes.active].filter((session) => ATTENTION_STATES.includes(sessionState(session))).sort((a, b) => timestamp(b, lastInteractedMap) - timestamp(a, lastInteractedMap)), [lanes, lastInteractedMap]);
  const attentionIds = useMemo(() => new Set(attention.map((session) => session.id)), [attention]);
  const pinned = useMemo(() => lanes.pinned.filter((session) => !attentionIds.has(session.id)), [lanes.pinned, attentionIds]);
  const working = useMemo(() => lanes.working.filter((session) => !attentionIds.has(session.id)), [lanes.working, attentionIds]);
  const workingCount = useMemo(() => sessions.filter((session) => sessionState(session) === "working").length, [sessions]);

  const groups = useMemo(() => {
    const map = new Map();
    // Calm sidebar: one list per project, pinned agents first, no "Pinned" nor "Working" group beside it.
    for (const session of isCalm ? [...lanes.pinned, ...lanes.working, ...lanes.active] : lanes.active) {
      if (attentionIds.has(session.id)) continue;
      const id = session.projectId || NO_PROJECT;
      if (!map.has(id)) {
        const project = id === NO_PROJECT ? null : projectsById.get(id) || session.project || { id, name: tr("common.project") };
        map.set(id, { projectId: id, project, name: id === NO_PROJECT ? tr("common.noProject") : project?.name || tr("common.project"), sessions: [], time: 0 });
      }
      const group = map.get(id);
      group.sessions.push(session);
      group.time = Math.max(group.time, timestamp(session, lastInteractedMap));
    }
    // Agents of a project that live elsewhere (working lane, « Pour toi ») still light the project header.
    for (const session of [...working, ...attention]) {
      const group = map.get(session.projectId || NO_PROJECT);
      if (group) group.time = Math.max(group.time, timestamp(session, lastInteractedMap));
    }
    const order = (a, b) => (sortMode === "alpha" ? byName(a, b) : (timestamp(b, lastInteractedMap) - timestamp(a, lastInteractedMap)) || byName(a, b));
    const list = [...map.values()];
    // Calm sidebar: pinned, then at work, then the latest.
    const rankOf = (session) => (!isCalm ? 0 : session.favorite ? 0 : sessionState(session) === "working" ? 1 : 2);
    list.forEach((group) => group.sessions.sort((a, b) => (rankOf(a) - rankOf(b)) || order(a, b)));
    list.sort((a, b) => (a.projectId === NO_PROJECT) - (b.projectId === NO_PROJECT) || (sortMode === "alpha" ? byName(a, b) : (b.time - a.time) || byName(a, b)));
    return list;
  }, [isCalm, lanes, working, attention, attentionIds, projectsById, sortMode, lastInteractedMap]);

  const filtering = filter !== "all" || query.trim().length > 0;
  const filtered = useMemo(() => {
    if (!filtering) return [];
    const base = filter === "unread" ? sessions.filter((session) => unreadIds.has(session.id)) : sessions;
    return filterThreads(base, { query, filter: filter === "unread" ? "all" : filter, locale: LOCALE });
  }, [filtering, sessions, unreadIds, query, filter]);

  const open = (id) => { onOpen(id); onClose?.(); };
  // Callbacks and maps change on every poll; rows read them through a ref so only changed rows re-render.
  const live = useRef(null);
  live.current = {
    onOpen: open, agentLabel, renderProjectIcon, sessionsById,
    projectOf: (session) => (session.projectId ? projectsById.get(session.projectId) || session.project || null : null),
    onDragStart: (event, session) => { event.dataTransfer.setData(DRAG_TYPE, session.id); event.dataTransfer.setData("text/plain", session.name || ""); event.dataTransfer.effectAllowed = "copyMove"; setDragging(session.id); },
    onDragEnd: () => setDragging(null),
  };
  const renderRow = (showProject) => (session) => <ThreadRow key={session.id} session={session} lane={laneOf.get(session.id) || "active"} active={activeId === session.id} now={now} at={timestamp(session, lastInteractedMap)} unread={unreadIds.has(session.id)} showProject={showProject} rowPrefs={rowPrefs} live={live} />;
  const renderFlat = renderRow(true);
  const renderInGroup = renderRow(false);

  const renderTree = (list) => {
    const branches = new Map(agentTree(list).map((branch) => [branch.session.id, branch]));
    return renderTeamGroups([...branches.values()].map((branch) => branch.session), (session) => {
      const { children } = branches.get(session.id);
      if (!children.length) return renderInGroup(session);
      return <div className="nycl-branch" key={`branch-${session.id}`}>{renderInGroup(session)}<div className="nycl-children" role="group" aria-label={tr("shell.openedBy", session.name)}>{children.map(renderInGroup)}</div></div>;
    });
  };

  const pinDrop = {
    onDragOver: (event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } },
    onDrop: (event) => {
      const session = sessionsById.get(event.dataTransfer.getData(DRAG_TYPE));
      setDragging(null);
      if (!session || session.favorite) return;
      event.preventDefault();
      runThreadAction(session, { type: "pin" });
    },
  };

  // Arrow keys walk the visible rows and headers; P pins, E settles, Shift+F10 opens the menu.
  const onListKey = (event) => {
    if (event.target.closest("input")) return;
    const items = [...(listRef.current?.querySelectorAll("button.ny-thread, summary") || [])].filter(isShown);
    const index = items.indexOf(document.activeElement);
    const move = (next) => { event.preventDefault(); items[Math.max(0, Math.min(items.length - 1, next))]?.focus(); };
    if (event.key === "ArrowDown") return move(index + 1);
    if (event.key === "ArrowUp") return move(index < 0 ? items.length - 1 : index - 1);
    if (event.key === "Home") return move(0);
    if (event.key === "End") return move(items.length - 1);
    const row = document.activeElement?.closest?.("[data-thread-id]");
    const session = row && sessionsById.get(row.dataset.threadId);
    if (!session || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") { event.preventDefault(); openThreadMenu(session, { currentTarget: document.activeElement, preventDefault() {}, stopPropagation() {} }); return; }
    if (session.canEdit === false) return;
    const key = event.key.toLowerCase();
    if (key === "p") { event.preventDefault(); runThreadAction(session, { type: session.favorite ? "unpin" : "pin" }); }
    else if (key === "e") { event.preventDefault(); runThreadAction(session, { type: laneOf.get(session.id) === "settled" ? "unsettle" : "settle" }); }
  };

  const chips = [
    { id: "all", label: tr("common.all"), count: sessions.length },
    { id: "working", label: tr("common.workingLane"), count: workingCount, dot: "working" },
    unreadIds.size > 0 && { id: "unread", label: tr("common.unread"), count: unreadIds.size, dot: "unread" },
  ].filter(Boolean);
  useEffect(() => { if (filter === "unread" && unreadIds.size === 0) setFilter("all"); }, [filter, unreadIds.size]);

  const laneRows = (lane, list) => {
    const limit = shortScreen && groups.length > 0 && !expandedGroups[`lane:${lane}`] ? SHORT_LANE_ROWS[lane] : Infinity;
    // One row too many stays: the "Show more" line would take its place.
    if (list.length <= limit + 1) return list;
    const rows = list.slice(0, limit);
    const active = list.find((session) => session.id === activeId);
    return active && !rows.includes(active) ? [...rows.slice(0, -1), active] : rows;
  };
  const section = (lane, title, list, extra = {}) => list.length > 0 && (
    <section className={`ny-lane ny-nav-section lane-${lane}`} data-thread-lane={lane} aria-label={title} {...extra}>
      <h4 className="ny-lane-head">{title}{lane !== "pinned" && <b>{list.length}</b>}</h4>
      {lazyList(laneRows(lane, list).map(renderFlat), { name: `lane-${lane}`, keep: [activeId] })}
      {shortScreen && groups.length > 0 && list.length > SHORT_LANE_ROWS[lane] + 1 && <button type="button" className="ny-group-more" onClick={() => setExpandedGroups((previous) => ({ ...previous, [`lane:${lane}`]: !previous[`lane:${lane}`] }))}>{expandedGroups[`lane:${lane}`] ? tr("nav.showLess") : tr("nav.showMore", list.length - laneRows(lane, list).length)}</button>}
    </section>
  );

  const filterMenu = isCalm && <QuietMenu className={`nycl-icon${filtering ? " is-on" : ""}`} width={208} label={tr("shell.agentFilters")} trigger={<><AppIcon name="sliders" size={15}/>{filter === "all" && unreadIds.size > 0 && <i className="ny-unread-dot" aria-hidden="true" />}</>}>
    {(close) => <>
      {chips.map((chip) => <button type="button" role="menuitemradio" key={chip.id} aria-checked={filter === chip.id} onClick={() => { setFilter(chip.id); close(); }}><span>{chip.label}</span><small>{chip.count}</small></button>)}
      <hr />
      <button type="button" role="menuitem" onClick={() => { toggleSearch(); close(); }}><span>{tr("shell.filterAgents")}</span></button>
      {onCycleSort && <button type="button" role="menuitem" title={sortLabel} onClick={onCycleSort}><span>{tr("common.sort")}</span><small>{sortMode === "alpha" ? tr("shell.z") : sortMode === "project" ? tr("common.project") : tr("common.recent")}</small></button>}
      {onOpenArchives && <button type="button" role="menuitem" onClick={() => { close(); onOpenArchives(); }}><span>{tr("app.archivedAgents")}</span></button>}
    </>}
  </QuietMenu>;

  return (
    <>
      {isCalm ? renderHead(filterMenu) : <div className="sidebar-title ny-section-head ny-agents-head">
        <span>{tr("common.agents")}</span>
        <span className="ny-agents-tools">
          <button type="button" className="ny-agents-tool" aria-pressed={searching} aria-label={tr("shell.filterAgents")} title={tr("shell.filterAgents")} onClick={toggleSearch}><AppIcon name="search" size={14}/></button>
          {onCycleSort && <button type="button" className="sidebar-sort-btn ny-sort ny-agents-tool" onClick={onCycleSort} title={sortLabel}><AppIcon name={sortMode === "alpha" ? "list" : "swap"} size={14}/><span className="ny-sort-label">{sortMode === "alpha" ? tr("shell.z") : sortMode === "project" ? tr("common.project") : tr("common.recent")}</span></button>}
          <button type="button" className="nysb-add" aria-label={tr("common.newAgent")} title={tr("common.newAgent")} onClick={() => { onNew(); onClose?.(); }}><AppIcon name="plus" size={14}/></button>
        </span>
      </div>}
      {searching && <div className="ny-agents-query">
        <AppIcon name="search" size={13}/>
        <input ref={queryRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("shell.nameProjectDescription")} aria-label={tr("shell.filterAgents")}
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); if (query) setQuery(""); else setSearching(false); }
            if (event.key === "ArrowDown") { event.preventDefault(); listRef.current?.querySelector("button.ny-thread")?.focus(); }
            if (event.key === "Enter" && filtered[0]) { event.preventDefault(); open(filtered[0].id); }
          }} />
      </div>}
      {!isCalm && <div className="ny-agent-chips" role="toolbar" aria-label={tr("shell.agentFilters")}>
        {chips.map((chip) => <button type="button" key={chip.id} className={`ny-agent-chip${filter === chip.id ? " active" : ""}`} aria-pressed={filter === chip.id} onClick={() => setFilter(chip.id)}>
          {chip.dot && <i className={chip.dot === "unread" ? "ny-unread-dot" : `ny-state-dot ${chip.dot}`} aria-hidden="true" />}{chip.label}<small>{chip.count}</small>
        </button>)}
      </div>}
      <div className={`session-list ny-threads ny-agent-nav${isCalm ? " nycl-list" : ""}${dragging ? " is-dragging" : ""}`} ref={listRef} onKeyDown={onListKey}>
        {filtering ? <section className="ny-lane ny-nav-section lane-filtered" data-thread-lane="filtered" aria-label={tr("shell.results")}>
          {filtered.length ? filtered.map(renderFlat) : <p className="ny-agents-none">{tr("shell.noAgentMatches")}</p>}
        </section> : <>
          {core && <section className="ny-lane ny-nav-section lane-core" data-thread-lane="core" aria-label={core.name}>
            <ThreadRow session={core} lane="core" active={activeId === core.id} now={now} at={timestamp(core, lastInteractedMap)} unread={unreadIds.has(core.id)} showProject={false} rowPrefs={rowPrefs} live={live} />
          </section>}
          {isCalm && askCard ? <section className="ny-lane ny-nav-section lane-attention" data-thread-lane="attention" role="group" aria-label={tr("shell.forYou")}>
            <h4 className="ny-lane-head">{tr("shell.forYou")}<b>{attention.filter((session) => session.id !== askedId).length + 1}</b></h4>
            {askCard}
            {attention.filter((session) => session.id !== askedId).map(renderFlat)}
          </section> : section("attention", tr("shell.forYou"), attention.filter((session) => session.id !== askedId), { role: "group" })}
          {!isCalm && pinned.length > 0
            ? <section className={`ny-lane ny-nav-section lane-pinned${dragging ? " is-drop" : ""}`} data-thread-lane="pinned" aria-label={tr("shell.pinned")} {...pinDrop}>
                <h4 className="ny-lane-head">{tr("shell.pinned")}</h4>
                {pinned.map(renderFlat)}
              </section>
            : dragging && <div className="ny-pin-drop" {...pinDrop}><AppIcon name="pin" size={13}/>{tr("shell.dropHerePin")}</div>}
          {!isCalm && section("working", tr("common.workingLane"), working)}
          {!isCalm && groups.length > 0 && <h4 className="ny-lane-head ny-projects-head">{tr("common.projects")}<button type="button" className="nysb-add" aria-label={tr("shell.newProject")} title={tr("shell.newProject")} onClick={() => { window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: "project" } })); onClose?.(); }}><AppIcon name="plus" size={14}/></button></h4>}
          {groups.map((group) => {
            const hasActive = activeId && group.sessions.some((session) => session.id === activeId);
            const isOpen = !collapsed[group.projectId] || Boolean(hasActive);
            const projectSessions = sessions.filter((session) => (session.projectId || NO_PROJECT) === group.projectId);
            const busy = projectSessions.filter((session) => sessionState(session) === "working").length;
            const waiting = projectSessions.filter((session) => ATTENTION_STATES.includes(sessionState(session))).length;
            const fresh = group.sessions.some((session) => unreadIds.has(session.id));
            return (
              <details className="sidebar-agent-group ny-group" key={group.projectId} open={isOpen} onToggle={(event) => toggleGroup(group.projectId, event.currentTarget.open)}>
                <summary className="sidebar-group-summary ny-group-head">
                  <svg className="sidebar-group-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
                  {group.project ? renderProjectIcon(group.project) : <span className="ny-group-folder"><AppIcon name="folder" size={14}/></span>}
                  <span className="sidebar-group-name" title={group.name}>{group.name}</span>
                  <span className="sidebar-group-meta">
                    {waiting > 0 && <i className="ny-state-dot waiting" title={tr("shell.review", waiting)} />}
                    {busy > 0 && <i className="ny-state-dot working" title={tr("shell.agentWorking")} />}
                    {!isOpen && fresh && <i className="ny-unread-dot" title={tr("shell.newActivity")} />}
                    <small className="sidebar-group-count">{group.sessions.length}</small>
                  </span>
                </summary>
                {group.projectId !== NO_PROJECT && <span className="sidebar-map-actions">
                  <button type="button" className="sidebar-map-btn" title={tr("shell.exchanges", group.name)} aria-label={tr("shell.exchanges", group.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpenMap?.(group.projectId, "room"); onClose?.(); }}><AppIcon name="people" size={14}/></button>
                  <button type="button" className="sidebar-map-btn" title={tr("shell.map", group.name)} aria-label={tr("shell.map", group.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpenMap?.(group.projectId); onClose?.(); }}><AppIcon name="map" size={14}/></button>
                </span>}
                {(() => {
                  const resting = isCalm ? restingAgents(group.sessions, (session) => session.favorite || session.id === activeId || sessionState(session) === "working") : null;
                  // One agent too many stays: the "others" line would take its place.
                  const limit = isCalm ? (group.sessions.length - resting.length <= 1 ? group.sessions.length : resting.length) : 6;
                  const showAll = Boolean(expandedGroups[group.projectId]) || group.sessions.length <= limit;
                  let visible = showAll ? group.sessions : resting || group.sessions.slice(0, limit);
                  if (!showAll && activeId && !visible.some((s) => s.id === activeId)) {
                    const activeItem = group.sessions.find((s) => s.id === activeId);
                    if (activeItem) visible = [...visible.slice(0, limit - 1), activeItem];
                  }
                  const hiddenCount = group.sessions.length - visible.length;
                  return (
                    <div className="sidebar-group-items" data-thread-lane="active">
                      {lazyList(isCalm ? renderTree(visible) : renderTeamGroups(visible, renderInGroup), { name: `group-${group.projectId}`, keep: [activeId] })}
                      {group.sessions.length > limit && (
                        <button type="button" className="ny-group-more" onClick={() => setExpandedGroups((prev) => ({ ...prev, [group.projectId]: !prev[group.projectId] }))}>
                          {showAll ? tr("nav.showLess") : isCalm ? tr("shell.others", hiddenCount) : tr("nav.showMore", hiddenCount)}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </details>
            );
          })}
          {["snoozed", "settled"].map((lane) => lanes[lane].length > 0 && (
            <details className={`ny-lane ny-lane-fold lane-${lane}`} key={lane} data-thread-lane={lane} open={!collapsed[`lane:${lane}`] && (lane !== "settled" || collapsed[`lane:${lane}`] === false)} onToggle={(event) => toggleLane(lane, event.currentTarget.open)}>
              <summary className="ny-lane-head"><svg className="sidebar-group-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>{lane === "snoozed" ? tr("common.paused") : tr("shell.settled")} <b>{lanes[lane].length}</b></summary>
              {lazyList(lanes[lane].map(renderFlat), { name: `lane-${lane}`, keep: [activeId] })}
            </details>
          ))}
        </>}
        {!sessions.length && <div className="ny-empty"><p>{tr("shell.noAgentsYet")}</p><button type="button" className="ghost" onClick={onNew}>{tr("common.newAgent")}</button></div>}
      </div>
    </>
  );
}
