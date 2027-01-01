// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { tr, LOCALE, trKey } from "../i18n.js";
import { MissionBar } from "../missions/mission-bar.jsx";
import { compactRelativeTime, sessionState, ATTENTION_STATES } from "../shell/relative-time.js";
import { visibleStateLabel } from "../shell/state-words.js";
import { filterThreads, threadTime, threadSections, THREAD_SORTS, NO_PROJECT } from "./thread-groups.js";
import { openThreadMenu, runThreadAction, getThreadSettings } from "../threads/thread-actions.js";
import { threadLane } from "../../../../packages/shared/thread-lanes.js";
import { SwipeRow } from "./swipe-row.jsx";
import { useLongPress } from "./long-press.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { AppIcon } from "../app-icon.jsx";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import { Mark } from "../noyau-mark.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { ArchivesButton } from "../archives/archives-button.jsx";

export const THREAD_SORT_KEY = "noyau:fils-tri";
const SORT_LABELS = { project: trKey("app.perProject"), recent: trKey("misc.recentFirst"), name: trKey("misc.name"), state: trKey("misc.status") };
function readSort(key) {
  try { const value = localStorage.getItem(key); return THREAD_SORTS.includes(value) ? value : "project"; } catch { return "project"; }
}

const UNITS = { now: tr("common.now"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") };
const STATE_LABEL = { working: trKey("api.workingAgentState"), waiting: trKey("native.waiting"), limited: trKey("api.limitReached"), error: trKey("toast.error"), asleep: trKey("api.asleep"), available: trKey("common.available") };

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  return now;
}

function ThreadRow({ session, active, now, agentIcon, onOpen, showProject, interactedAt }) {
  const press = useLongPress((point) => openThreadMenu(session, point));
  const state = sessionState(session);
  const loud = state === "working" || ATTENTION_STATES.includes(state);
  const rawLabel = session.agentStatus?.label || STATE_LABEL[state] || trKey("common.available");
  const label = tr(rawLabel);
  const shownLabel = visibleStateLabel(state, rawLabel);
  // The Noyau agent's own mark already says what it is: no project or engine line under it.
  const detail = [loud && shownLabel ? tr(shownLabel) : null, showProject && !session.core ? session.project?.name || tr("common.noProject") : null, !loud ? session.description : null].filter(Boolean).join(" · ") || (shownLabel ? label : "");
  const lane = threadLane(session, { interactedAt, workingSection: getThreadSettings().workingSection });
  const settled = lane === "settled";
  const pinned = !!session.favorite && !session.core;
  // Same actions as the thread menu (long press): resolve or reopen on the left, pin on the right.
  return <SwipeRow className="ny-m-thread-swipe"
    leading={session.core ? undefined : { label: pinned ? tr("common.unpin") : tr("common.pin"), icon: "pin", tone: "accent", onAction: () => runThreadAction(session, { type: pinned ? "unpin" : "pin" }) }}
    trailing={pinned && !settled ? undefined : { label: settled ? tr("common.reopenBackInProgress") : tr("common.settle"), icon: settled ? "refresh" : "check", tone: settled ? "info" : "success", dismiss: !settled, onAction: () => runThreadAction(session, { type: settled ? "unsettle" : "settle" }) }}>
  <button type="button" className={`ny-m-thread ${active ? "active" : ""}${session.core ? " is-core" : ""}`} aria-current={active ? "page" : undefined} data-thread-id={session.id} data-pinned={pinned || undefined} onClick={() => onOpen(session.id)}
    onPointerDown={press.onPointerDown} onPointerMove={press.onPointerMove} onPointerUp={press.onPointerUp} onPointerCancel={press.onPointerCancel} onClickCapture={press.onClickCapture}
    onContextMenu={(event) => press.onContextMenu(event, (native) => openThreadMenu(session, native))}>
    <span className="ny-m-thread-icon">{session.core ? <span className="ny-core-mark"><Mark /></span> : agentIcon?.(session)}<i className={`ny-state-dot ${state}`} aria-hidden="true" /></span>
    <span className="ny-m-thread-text">
      <strong>{pinned && <span className="ny-m-pin" role="img" aria-label={tr("common.pinnedSingular")}><AppIcon name="pin" size={13} /></span>}{session.name}</strong>
      <small className={loud ? `ny-state-text ${state}` : ""}>{(session.core || session.logoUrl) && hasEngineLogo(session.assistant) && <EngineLogo id={session.assistant} size={13} className="ny-m-thread-engine" />}{!shownLabel && <span className="ny-sr-only">{label} </span>}<span>{detail}</span></small>
      <MissionBar mission={session.mission} />
    </span>
    <time className="ny-m-thread-time">{compactRelativeTime(Math.max(threadTime(session), Number(interactedAt) || 0), now, LOCALE, UNITS)}</time>
  </button>
  </SwipeRow>;
}

// Phone "Threads" screen: search, filters, pinned and recent first, then the saved sort (project, recent, name, status). Replaces the "Your agents" sheet.
export function ThreadList({ sessions = [], projects = [], activeId, onOpen, onNew, agentIcon, initialProject = "", onCancel = null, interactions = {}, sortKey = THREAD_SORT_KEY }) {
  const now = useMinute();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [project, setProject] = useState(initialProject);
  const [sort, setSortState] = useState(() => readSort(sortKey));
  const setSort = (next) => { setSortState(next); try { localStorage.setItem(sortKey, next); } catch {} };
  useEffect(() => setProject(initialProject), [initialProject]);
  const counts = useMemo(() => ({
    attention: sessions.filter((item) => ATTENTION_STATES.includes(sessionState(item))).length,
    working: sessions.filter((item) => sessionState(item) === "working").length,
  }), [sessions]);
  const visible = useMemo(() => filterThreads(sessions, { query, filter, project, locale: "fr" }), [sessions, query, filter, project]);
  const grouped = filter === "all" && !query.trim() && !project;
  const sections = useMemo(() => grouped ? threadSections(visible, { sort, projects, interactions, now }) : [], [grouped, visible, sort, projects, interactions, now]);
  const chips = [["all", tr("common.all"), sessions.length], ["attention", tr("inbox.needsYou"), counts.attention], ["working", tr("common.workingLane"), counts.working]];
  const projectName = project ? projects.find((item) => item.id === project)?.name || tr("common.noProject") : "";
  return <section className="ny-m-screen ny-m-threads" aria-label={tr("common.agents")}>
    <header className="ny-m-screen-head">
      <h1>{tr("common.agents")}</h1>
      <ScreenPillSlot />
      <MenuSelect className="ny-m-sort" listClassName="ny-m-sort-list" label={tr("common.sortAgents")} value={sort} onChange={setSort} options={THREAD_SORTS.map((id) => ({ value: id, label: tr(SORT_LABELS[id]) }))} />
      {onNew && <button type="button" className="ny-m-new" onClick={onNew} aria-label={tr("common.newAgent")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>{tr("common.new")}</span></button>}
    </header>
    <div className="ny-m-toolbar">
      <div className="ny-m-search-row"><label className="ny-m-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("mobile.searchThreads")} aria-label={tr("mobile.searchThreads")} enterKeyHint="search" /></label>{onCancel && <button type="button" className="ny-m-search-cancel" onClick={onCancel}>{tr("common.cancel")}</button>}</div>
      <div className="ny-m-segments" role="group" aria-label={tr("mobile.filterThreads")}>
        {chips.map(([id, label, count]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}{count > 0 && <b>{count}</b>}</button>)}
      </div>
      {project && <button type="button" className="ny-m-filter-pill" onClick={() => setProject("")} aria-label={tr("mobile.removeFilter", projectName)}>{projectName}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg></button>}
    </div>
    <div className="ny-m-list">
      {grouped
        ? sections.map((section) => {
            const name = (section.kind === "project" && section.id !== NO_PROJECT) || section.kind === "core" ? section.name : tr(section.name);
            return <div className={`ny-m-group ny-m-group-${section.kind}`} key={section.id} role="group" aria-label={name} data-thread-section={section.id}>
              {section.kind !== "core" && <h2>{name}{section.id !== "recent" && <span>{section.sessions.length}</span>}</h2>}
              {section.sessions.map((session) => <ThreadRow key={session.id} session={session} active={session.id === activeId} now={now} agentIcon={agentIcon} onOpen={onOpen} showProject={section.kind !== "project"} interactedAt={interactions?.[session.id]} />)}
            </div>;
          })
        : visible.map((session) => <ThreadRow key={session.id} session={session} active={session.id === activeId} now={now} agentIcon={agentIcon} onOpen={onOpen} showProject={!project} interactedAt={interactions?.[session.id]} />)}
      {!visible.length && <p className="ny-m-empty">{query.trim() ? tr("mobile.noThreadMatches") : filter === "attention" ? tr("mobile.nothingReview") : filter === "working" ? tr("mobile.noAgentWorking") : tr("mobile.noThreadsYet")}</p>}
      {!query.trim() && <div className="ny-m-group ny-m-group-archives" data-thread-section="archives"><ArchivesButton projects={projects} onOpen={onOpen} /></div>}
    </div>
  </section>;
}
