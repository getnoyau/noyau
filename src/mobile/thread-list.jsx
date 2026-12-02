// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { tr, LOCALE } from "../i18n.js";
import { compactRelativeTime, sessionState, ATTENTION_STATES } from "../shell/relative-time.js";
import { filterThreads, threadTime, threadSections, THREAD_SORTS, NO_PROJECT } from "./thread-groups.js";
import { openThreadMenu, runThreadAction, getThreadSettings } from "../threads/thread-actions.js";
import { threadLane } from "../../shared/thread-lanes.js";
import { SwipeRow } from "./swipe-row.jsx";
import { useLongPress } from "./long-press.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { AppIcon } from "../app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";

export const THREAD_SORT_KEY = "noyau:fils-tri";
const SORT_LABELS = { project: "Par projet", recent: "Récents d'abord", name: "Par nom", state: "Par état" };
function readSort(key) {
  try { const value = localStorage.getItem(key); return THREAD_SORTS.includes(value) ? value : "project"; } catch { return "project"; }
}

const UNITS = { now: tr("maintenant"), minute: tr("min"), hour: tr("h"), day: tr("j") };
const STATE_LABEL = { working: "Travaille", waiting: "Attend ta réponse", limited: "Limite atteinte", error: "Erreur", asleep: "En veille", available: "Disponible" };

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  return now;
}

function ThreadRow({ session, active, now, agentIcon, onOpen, showProject, interactedAt }) {
  const press = useLongPress((point) => openThreadMenu(session, point));
  const state = sessionState(session);
  const loud = state === "working" || ATTENTION_STATES.includes(state);
  const label = tr(session.agentStatus?.label || STATE_LABEL[state] || "Disponible");
  const detail = [loud ? label : null, showProject ? session.project?.name || tr("Sans projet") : null, !loud ? session.description : null].filter(Boolean).join(" · ") || label;
  const lane = threadLane(session, { interactedAt, workingSection: getThreadSettings().workingSection });
  const settled = lane === "settled";
  const pinned = !!session.favorite;
  // Mêmes actions que le menu du fil (appui long) : régler ou remettre en cours à gauche, épingler à droite.
  return <SwipeRow className="ny-m-thread-swipe"
    leading={{ label: pinned ? tr("Désépingler") : tr("Épingler"), icon: "pin", tone: "accent", onAction: () => runThreadAction(session, { type: pinned ? "unpin" : "pin" }) }}
    trailing={pinned && !settled ? undefined : { label: settled ? tr("Remettre en cours") : tr("Régler"), icon: settled ? "refresh" : "check", tone: settled ? "info" : "success", dismiss: !settled, onAction: () => runThreadAction(session, { type: settled ? "unsettle" : "settle" }) }}>
  <button type="button" className={`ny-m-thread ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} data-thread-id={session.id} data-pinned={pinned || undefined} onClick={() => onOpen(session.id)}
    onPointerDown={press.onPointerDown} onPointerMove={press.onPointerMove} onPointerUp={press.onPointerUp} onPointerCancel={press.onPointerCancel} onClickCapture={press.onClickCapture}
    onContextMenu={(event) => press.onContextMenu(event, (native) => openThreadMenu(session, native))}>
    <span className="ny-m-thread-icon">{agentIcon?.(session)}<i className={`ny-state-dot ${state}`} aria-hidden="true" /></span>
    <span className="ny-m-thread-text">
      <strong>{pinned && <span className="ny-m-pin" role="img" aria-label={tr("Épinglé")}><AppIcon name="pin" size={13} /></span>}{session.name}</strong>
      <small className={loud ? `ny-state-text ${state}` : ""}>{session.logoUrl && hasEngineLogo(session.assistant) && <EngineLogo id={session.assistant} size={13} className="ny-m-thread-engine" />}<span>{detail}</span></small>
    </span>
    <time className="ny-m-thread-time">{compactRelativeTime(Math.max(threadTime(session), Number(interactedAt) || 0), now, LOCALE, UNITS)}</time>
  </button>
  </SwipeRow>;
}

// Écran « Fils » du téléphone : recherche, filtres, épinglés et récents en tête, puis tri mémorisé (projet, récent, nom, état). Remplace la feuille « Vos agents ».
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
  const chips = [["all", tr("Tous"), sessions.length], ["attention", tr("À traiter"), counts.attention], ["working", tr("Au travail"), counts.working]];
  const projectName = project ? projects.find((item) => item.id === project)?.name || tr("Sans projet") : "";
  return <section className="ny-m-screen ny-m-threads" aria-label={tr("Agents")}>
    <header className="ny-m-screen-head">
      <h1>{tr("Agents")}</h1>
      <MenuSelect className="ny-m-sort" label={tr("Trier les agents")} value={sort} onChange={setSort} options={THREAD_SORTS.map((id) => ({ value: id, label: tr(SORT_LABELS[id]) }))} />
      {onNew && <button type="button" className="ny-m-new" onClick={onNew} aria-label={tr("Nouvel agent")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>{tr("Nouveau")}</span></button>}
    </header>
    <div className="ny-m-toolbar">
      <div className="ny-m-search-row"><label className="ny-m-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Rechercher un fil")} aria-label={tr("Rechercher un fil")} enterKeyHint="search" /></label>{onCancel && <button type="button" className="ny-m-search-cancel" onClick={onCancel}>{tr("Annuler")}</button>}</div>
      <div className="ny-m-segments" role="group" aria-label={tr("Filtrer les fils")}>
        {chips.map(([id, label, count]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}{count > 0 && <b>{count}</b>}</button>)}
      </div>
      {project && <button type="button" className="ny-m-filter-pill" onClick={() => setProject("")} aria-label={tr("Retirer le filtre {0}", projectName)}>{projectName}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg></button>}
    </div>
    <div className="ny-m-list">
      {grouped
        ? sections.map((section) => {
            const name = section.kind === "project" && section.id !== NO_PROJECT ? section.name : tr(section.name);
            return <div className={`ny-m-group ny-m-group-${section.kind}`} key={section.id} role="group" aria-label={name} data-thread-section={section.id}>
              <h2>{name}{section.id !== "recent" && <span>{section.sessions.length}</span>}</h2>
              {section.sessions.map((session) => <ThreadRow key={session.id} session={session} active={session.id === activeId} now={now} agentIcon={agentIcon} onOpen={onOpen} showProject={section.kind !== "project"} interactedAt={interactions?.[session.id]} />)}
            </div>;
          })
        : visible.map((session) => <ThreadRow key={session.id} session={session} active={session.id === activeId} now={now} agentIcon={agentIcon} onOpen={onOpen} showProject={!project} interactedAt={interactions?.[session.id]} />)}
      {!visible.length && <p className="ny-m-empty">{query.trim() ? tr("Aucun fil ne correspond.") : filter === "attention" ? tr("Rien à traiter.") : filter === "working" ? tr("Aucun agent au travail.") : tr("Aucun fil pour l'instant.")}</p>}
    </div>
  </section>;
}
