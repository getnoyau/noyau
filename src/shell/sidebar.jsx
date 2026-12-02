// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { useDismiss } from "../use-dismiss.js";
import { newMenuGroups } from "../new-menu.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { moduleEnabled } from "../app-modules.js";
import { tr, LOCALE, trCount } from "../i18n.js";
import { compactRelativeTime, sessionState, ATTENTION_STATES } from "./relative-time.js";
import { groupThreadLanes } from "../../shared/thread-lanes.js";
import { wakeLabel } from "../../shared/snooze-time.js";
import { useThreadSettings, openThreadMenu } from "../threads/thread-actions.js";
import { ThreadRowActions } from "../threads/thread-row-actions.jsx";
import { recentThreads } from "../mobile/thread-groups.js";
import { HelpButton } from "../guide/help-center.jsx";
import { useUpdateAvailability } from "../admin/update-store.js";
import { PluginGlyph, usePluginNav } from "../plugin-views.jsx";
import { arrangeNav, moveNav, useNavLayout } from "./nav-layout.js";
import { lazyList } from "../lazy-mount.jsx";

const NO_PROJECT = "__none__";
const timestamp = (session, interactions = {}) => Math.max(Number(interactions?.[session.id]) || 0, Date.parse(session.activityAt || "") || 0, Date.parse(session.createdAt || "") || 0);
const byName = (a, b) => (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" });
const UNITS = { now: tr("maintenant"), minute: tr("min"), hour: tr("h"), day: tr("j") };

// L'heure relative se rafraîchit seule chaque minute, sans re-rendre toute la barre.
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  return now;
}

function readCollapsed(storageKey) {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; }
}

const NAV_ICONS = {
  projects: <svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></svg>,
  groceries: <svg viewBox="0 0 24 24" fill="none"><path d="m3 4 3 1 2 12h10l3-10H6M9 21h.01M18 21h.01M10 8c0-4 6-4 6 0" /></svg>,
  calendar: <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>,
  settings: <svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10m4 0h2M4 17h2m4 0h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>,
};

// Barre latérale de bureau : fils groupés par projet avec statut et heure, actions en tête, profil en pied.
// Les classes historiques (.main-nav, .sidebar-agent-group, .sidebar-team…) restent : thèmes et tests s'y accrochent.
const ThreadRow = React.memo(function ThreadRow({ session, lane, active, now, at, live }) {
  const { onOpen, renderAgentIcon, agentLabel } = live.current;
  const sessionsById = useMemo(() => ({ get: (id) => live.current.sessionsById.get(id) }), [live]);
  const state = sessionState(session);
  const label = tr(session.agentStatus?.label || "Disponible");
  const owner = session.canEdit === false ? `${session.owner?.name || tr("Autre profil")} · ` : "";
  return (
      <div className={`ny-thread-row lane-${lane}`} data-thread-id={session.id} onContextMenu={(event) => openThreadMenu(session, event)}>
      <button type="button" className={`ny-thread ${state}${active ? " active" : ""}`} aria-current={active ? "page" : undefined} onClick={() => live.current.onOpen(session.id)} title={`${session.name} · ${label}`}>
        <span className="ny-thread-avatar">{renderAgentIcon(session)}<i className={`ny-state-dot ${state}`} aria-hidden="true" /></span>
        <span className="ny-thread-text">
          <strong>{session.favorite && <b className="favorite-star" aria-label={tr("Favori")}>★</b>}{session.name}{(session.shared || session.canEdit === false) && <b className="shared-star" title={session.canEdit === false ? tr("Partagé par {0}", session.owner?.name || "autre profil") : tr("Partagé avec les autres profils")}>⇄</b>}</strong>
          <small>{owner}{hasEngineLogo(session.assistant) ? <span className="ny-thread-engine" role="img" aria-label={agentLabel(session)} title={agentLabel(session)}><EngineLogo id={session.assistant} size={12}/></span> : <>{agentLabel(session)} · </>}<span className={`ny-state-text ${state}`}>{label}</span></small>
        </span>
        {lane === "snoozed"
          ? <time className="ny-thread-time ny-wake-time" dateTime={session.snoozedUntil} title={tr("Réveil {0}", wakeLabel(session.snoozedUntil, now, LOCALE, { tomorrow: tr("demain") }))}>{wakeLabel(session.snoozedUntil, now, LOCALE, { tomorrow: tr("demain") })}</time>
          : <time className="ny-thread-time" dateTime={session.activityAt || undefined}>{compactRelativeTime(at, now, LOCALE, UNITS)}</time>}
      </button>
      <ThreadRowActions session={session} lane={lane} sessionsById={sessionsById} />
      </div>
  );
});

export function ShellSidebar({ sessions, projects = [], activeId, view, onOpen, onView, onOpenMap, onNew, open, onClose, storageKey = "noyau:agents-collapsed-projects", todoUnread = 0, shareCount = 0, sortMode = "recent", onCycleSort, sortLabel, lastInteractedMap = {}, brand, profileSlot, footerSlot, isAdmin = false, renderAgentIcon, renderProjectIcon, renderTeamGroups, agentLabel, folded = false, onToggleFold }) {
  const now = useMinute();
  const [newMenu, setNewMenu] = useState(false);
  const newRef = useRef(null);
  const newMenuRef = useRef(null);
  const [newMenuAt, setNewMenuAt] = useState(null);
  useDismiss(newMenu, () => setNewMenu(false), newRef, newMenuRef);
  // The sidebar's backdrop blur traps fixed children, so the menu is drawn in <body>, anchored to the button.
  useLayoutEffect(() => {
    if (!newMenu) return undefined;
    const place = () => { const box = newRef.current?.getBoundingClientRect(); if (box) setNewMenuAt({ top: box.bottom + 6, left: box.left }); };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [newMenu]);
  const [navLayout, saveNavLayout] = useNavLayout();
  const [editingNav, setEditingNav] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey));
  useEffect(() => setCollapsed(readCollapsed(storageKey)), [storageKey]);
  const toggleGroup = useCallback((projectId, isOpen) => setCollapsed((previous) => {
    if (Boolean(previous[projectId]) === !isOpen) return previous;
    const next = { ...previous };
    if (isOpen) delete next[projectId]; else next[projectId] = true;
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch {}
    return next;
  }), [storageKey]);

  const { workingSection } = useThreadSettings();
  const lanes = useMemo(() => groupThreadLanes(sessions, { now, interactions: lastInteractedMap, workingSection }), [sessions, now, lastInteractedMap, workingSection]);
  const sessionsById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const laneOf = useMemo(() => new Map(Object.entries(lanes).flatMap(([lane, list]) => list.map((session) => [session.id, lane]))), [lanes]);
  // Sections repliables : « En pause » ouverte, « Réglés » fermée tant qu'on ne l'a pas ouverte.
  const toggleLane = useCallback((lane, isOpen) => setCollapsed((previous) => {
    const key = `lane:${lane}`;
    if (previous[key] === !isOpen) return previous;
    const next = { ...previous, [key]: !isOpen };
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch {}
    return next;
  }), [storageKey]);
  const attention = useMemo(() => sessions.filter((session) => ATTENTION_STATES.includes(sessionState(session))).slice(0, 6), [sessions]);
  // Shortcut to the 5 latest opened or active threads, working ones included: the thread in use is usually working.
  const recent = useMemo(() => recentThreads(sessions, { interactions: lastInteractedMap, now, exclude: new Set(attention.map((session) => session.id)) }), [sessions, lastInteractedMap, now, attention]);
  const workingRest = useMemo(() => { const shown = new Set(recent.map((session) => session.id)); return lanes.working.filter((session) => !shown.has(session.id)); }, [lanes.working, recent]);
  // « Sans projet » ne répète pas les fils déjà listés au-dessus ; les projets restent complets (équipes, structure).
  const shownAbove = useMemo(() => new Set([...attention, ...recent].map((session) => session.id)), [attention, recent]);
  const groups = useMemo(() => {
    const map = new Map();
    for (const session of lanes.active) {
      const id = session.projectId || NO_PROJECT;
      if (id === NO_PROJECT && shownAbove.has(session.id)) continue;
      if (!map.has(id)) {
        const project = id === NO_PROJECT ? null : projects.find((item) => item.id === id) || session.project || { id, name: tr("Projet") };
        map.set(id, { projectId: id, project, name: id === NO_PROJECT ? tr("Sans projet") : project?.name || session.project?.name || tr("Projet"), sessions: [], time: 0, favorite: false });
      }
      const group = map.get(id);
      group.sessions.push(session);
      group.time = Math.max(group.time, timestamp(session, lastInteractedMap));
      if (session.favorite) group.favorite = true;
    }
    const order = (a, b) => (Number(Boolean(b.favorite)) - Number(Boolean(a.favorite))) || (sortMode === "alpha" ? byName(a, b) : (timestamp(b, lastInteractedMap) - timestamp(a, lastInteractedMap)) || byName(a, b));
    const list = [...map.values()];
    list.forEach((group) => group.sessions.sort(order));
    list.sort((a, b) => (a.projectId === NO_PROJECT) - (b.projectId === NO_PROJECT) || (sortMode === "alpha" ? byName(a, b) : (Number(b.favorite) - Number(a.favorite)) || (b.time - a.time) || byName(a, b)));
    return list;
  }, [lanes.active, projects, sortMode, lastInteractedMap, shownAbove]);

  const open_ = (id) => { onOpen(id); onClose?.(); };
  const go = (target) => { onOpen(null); onView(target); onClose?.(); };

  // Callbacks and the id map change on every poll; rows read them through a ref so only changed rows re-render.
  const live = React.useRef(null);
  live.current = { onOpen: open_, renderAgentIcon, agentLabel, sessionsById };
  const renderThread = (session) => <ThreadRow key={session.id} session={session} lane={laneOf.get(session.id) || "active"} active={activeId === session.id} now={now} at={timestamp(session, lastInteractedMap)} live={live} />;

  const pluginNav = usePluginNav("sidebar");
  const navItem = (target, label, icon, extra = null, activeViews = [target]) => (
    <button type="button" data-nav-id={target} data-tour={target === "projects" ? "projects" : undefined} className={!activeId && activeViews.includes(view) ? "active" : ""} aria-current={!activeId && activeViews.includes(view) ? "page" : undefined} onClick={() => go(target)}>{icon}{label}{extra}</button>
  );

  const navItems = [
    { id: "dashboard", label: tr("Accueil"), icon: <span aria-hidden="true"><AppIcon name="home" size={16}/></span> },
    moduleEnabled("projects") && { id: "projects", label: tr("Projets"), icon: <span className="nav-icon" aria-hidden="true">{NAV_ICONS.projects}</span> },
    moduleEnabled("groceries") && { id: "groceries", label: tr("Courses"), icon: <span className="nav-icon" aria-hidden="true">{NAV_ICONS.groceries}</span> },
    moduleEnabled("calendar") && { id: "calendar", label: tr("Calendrier"), icon: <span className="nav-icon" aria-hidden="true">{NAV_ICONS.calendar}</span> },
    moduleEnabled("todos") && { id: "todos", label: tr("Tâches"), icon: <span aria-hidden="true"><AppIcon name="task" size={16}/></span>, extra: todoUnread > 0 ? <b className="nav-badge" title={trCount(todoUnread, "{0} changement non lu", "{0} changements non lus")}>{todoUnread > 99 ? "99+" : todoUnread}</b> : null },
    moduleEnabled("notes") && { id: "notes", label: tr("Notes"), icon: <span aria-hidden="true"><AppIcon name="note" size={16}/></span> },
    { id: "shared", label: tr("Partages"), icon: <span aria-hidden="true"><AppIcon name="people" size={16}/></span> },
    moduleEnabled("budget") && { id: "finances", label: tr("Budget"), icon: <span aria-hidden="true"><AppIcon name="budget" size={16}/></span>, activeViews: ["finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking"] },
    ...pluginNav.map((item) => ({ id: item.id, label: item.title, icon: <span aria-hidden="true"><PluginGlyph plugin={item.plugin} /></span> })),
  ].filter(Boolean).map((item) => ({ target: item.id, extra: null, activeViews: [item.id], ...item }));
  const arranged = arrangeNav(navItems, navLayout);
  const move = (id, delta) => saveNavLayout({ ...navLayout, order: moveNav(arranged.map((item) => item.id), id, delta) });
  const toggleHidden = (id) => saveNavLayout({ ...navLayout, hidden: navLayout.hidden.includes(id) ? navLayout.hidden.filter((other) => other !== id) : [...navLayout.hidden, id] });
  // Glisser au doigt ou à la souris : la rubrique prend la place de celle survolée.
  const startDrag = (event, id) => {
    if (event.button !== undefined && event.button !== 0) return;
    const list = event.currentTarget.closest(".ny-nav-edit");
    if (!list) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    let order = arranged.map((item) => item.id);
    setDragging(id);
    const onMove = (moveEvent) => {
      const rows = [...list.querySelectorAll("li[data-nav-id]")];
      const over = rows.find((row) => { const box = row.getBoundingClientRect(); return moveEvent.clientY >= box.top && moveEvent.clientY < box.bottom; });
      const overId = over?.dataset.navId;
      if (!overId || overId === id) return;
      const next = moveNav(order, id, order.indexOf(overId) - order.indexOf(id));
      if (next !== order) { order = next; saveNavLayout({ ...navLayout, order }); }
    };
    const onUp = () => { setDragging(null); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  useEffect(() => {
    if (!editingNav) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setEditingNav(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingNav]);

  return (
    <aside className={`sidebar ny-sidebar ${open ? "open" : ""}`} aria-label={tr("Barre latérale")}>
      <div className="brand ny-sidebar-brand">{brand}<span>{tr("Noyau")}</span>{onToggleFold && <button type="button" className="icon-button ny-sidebar-fold" onClick={onToggleFold} aria-pressed={folded} aria-label={folded ? tr("Garder la barre latérale ouverte") : tr("Replier la barre latérale")} title={folded ? tr("Garder la barre latérale ouverte") : tr("Replier la barre latérale")}><AppIcon name="sidebar" size={16}/></button>}<button type="button" className="icon-button close-menu" onClick={onClose} aria-label={tr("Fermer")}>×</button></div>
      <div className="ny-sidebar-actions">
        <span className="sidebar-new ny-new" ref={newRef}>
          <button type="button" className="ny-new-button" data-tour="new-agent" onClick={() => setNewMenu((value) => !value)} aria-label={tr("Créer un agent, une équipe, une tâche…")} aria-expanded={newMenu} aria-haspopup="menu"><AppIcon name="plus" size={15}/><span>{tr("Nouveau")}</span></button>
          {newMenu && newMenuAt && createPortal(<div className="sidebar-new-menu ny-new-pop" role="menu" ref={newMenuRef} style={{ top: newMenuAt.top, left: newMenuAt.left }} onKeyDown={(event) => { if (event.key === "Escape") newRef.current?.querySelector("button")?.focus(); }}>
            {newMenuGroups().map((group) => <React.Fragment key={group.id}>
              <p className="sidebar-new-title">{group.label}</p>
              {group.items.map((item) => <button type="button" role="menuitem" key={item.id} data-new={item.id} onClick={() => { setNewMenu(false); if (item.id === "agent") onNew(); else window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: item.id } })); onClose?.(); }}><span className="icon"><AppIcon name={item.icon} size={16}/></span><strong>{item.label}</strong><small>{item.hint}</small></button>)}
            </React.Fragment>)}
          </div>, document.body)}
        </span>
        <button type="button" className="sidebar-jump ny-search" data-tour="search" onClick={() => { window.dispatchEvent(new CustomEvent("noyau:palette")); onClose?.(); }} aria-label={tr("Rechercher · Ctrl+K")} title={tr("Agents, projets, actions, conversations ou Noyau AI (Ctrl+K)")}>
          <AppIcon name="search" size={15}/><kbd>Ctrl K</kbd>
        </button>
        <button type="button" className="ny-nav-customize" onClick={() => setEditingNav((value) => !value)} aria-pressed={editingNav} aria-label={tr("Réorganiser le menu")} title={tr("Réorganiser, masquer ou afficher les rubriques")}><AppIcon name="sliders" size={15}/></button>
      </div>
      <nav className={`main-nav ny-nav${editingNav ? " is-editing" : ""}`} aria-label={tr("Vues")}>
        {editingNav ? <>
          <p className="ny-nav-edit-hint" id="ny-nav-edit-hint">{tr("Glisse ou utilise les flèches pour réordonner ; l'œil masque une rubrique. Elle reste dans la recherche Ctrl K.")}</p>
          <ul className="ny-nav-edit" aria-describedby="ny-nav-edit-hint">
            {arranged.map((item) => {
              const hidden = navLayout.hidden.includes(item.id);
              return <li key={item.id} data-nav-id={item.id} className={`${hidden ? "is-hidden" : ""}${dragging === item.id ? " is-dragging" : ""}`}>
                <button type="button" className="ny-nav-grip" aria-label={tr("Déplacer « {0} »", item.label)} title={tr("Glisser, ou flèches haut et bas")} onPointerDown={(event) => startDrag(event, item.id)} onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); move(item.id, event.key === "ArrowUp" ? -1 : 1); } }}><AppIcon name="grip" size={14}/></button>
                {item.icon}<span className="ny-nav-edit-label">{item.label}</span>
                <button type="button" className="ny-nav-eye" aria-pressed={!hidden} aria-label={hidden ? tr("Afficher « {0} »", item.label) : tr("Masquer « {0} »", item.label)} title={hidden ? tr("Afficher") : tr("Masquer")} onClick={() => toggleHidden(item.id)}><AppIcon name={hidden ? "eyeOff" : "eye"} size={14}/></button>
              </li>;
            })}
          </ul>
          <div className="ny-nav-edit-foot">
            {(navLayout.order.length > 0 || navLayout.hidden.length > 0) && <button type="button" className="ny-nav-reset" onClick={() => saveNavLayout({ order: [], hidden: [] })}>{tr("Réinitialiser")}</button>}
            <button type="button" className="ny-nav-done" onClick={() => setEditingNav(false)}>{tr("Terminé")}</button>
          </div>
        </> : arranged.filter((item) => !navLayout.hidden.includes(item.id)).map((item) => <React.Fragment key={item.id}>{navItem(item.target, item.label, item.icon, item.extra, item.activeViews)}</React.Fragment>)}
      </nav>
      <div className="sidebar-title ny-section-head">
        <span>{tr("AGENTS")}</span>
        {onCycleSort && <button type="button" className="sidebar-sort-btn ny-sort" onClick={onCycleSort} title={sortLabel} aria-label={sortLabel}>{sortMode === "alpha" ? tr("A–Z") : sortMode === "project" ? tr("Projet") : tr("Récents")}</button>}
      </div>
      <div className="session-list ny-threads">
        {attention.length > 0 && <div className="sidebar-focus ny-attention" role="group" aria-label={tr("À traiter")}>
          <h4>{tr("À traiter")} <b>{attention.length}</b></h4>
          {attention.map(renderThread)}
        </div>}
        {lanes.pinned.length > 0 && <section className="ny-lane lane-pinned" data-thread-lane="pinned" aria-label={tr("Épinglés")}>
          <h4 className="ny-lane-head">{tr("Épinglés")}</h4>
          {lanes.pinned.map(renderThread)}
        </section>}
        {recent.length > 0 && <section className="ny-lane lane-recent" data-thread-lane="recent" aria-label={tr("Récents")}>
          <h4 className="ny-lane-head">{tr("Récents")}</h4>
          {recent.map(renderThread)}
        </section>}
        {workingRest.length > 0 && <section className="ny-lane lane-working" data-thread-lane="working" aria-label={tr("Au travail")}>
          <h4 className="ny-lane-head">{tr("Au travail")} <b>{workingRest.length}</b></h4>
          {lazyList(workingRest.map(renderThread), { name: "lane-working", keep: [activeId] })}
        </section>}
        {groups.map((group) => {
          const hasActive = activeId && group.sessions.some((session) => session.id === activeId);
          const isOpen = !collapsed[group.projectId] || Boolean(hasActive);
          const working = group.sessions.filter((session) => sessionState(session) === "working").length;
          const waiting = group.sessions.filter((session) => ATTENTION_STATES.includes(sessionState(session))).length;
          return (
            <details className="sidebar-agent-group ny-group" key={group.projectId} open={isOpen} onToggle={(event) => toggleGroup(group.projectId, event.currentTarget.open)}>
              <summary className="sidebar-group-summary ny-group-head">
                <span className="sidebar-group-chevron" aria-hidden="true">›</span>
                {group.project ? renderProjectIcon(group.project) : <span className="ny-group-folder"><AppIcon name="folder" size={14}/></span>}
                <span className="sidebar-group-name" title={group.name}>{group.name}</span>
                <span className="sidebar-group-meta">
                  {waiting > 0 && <i className="ny-state-dot waiting" title={tr("{0} à traiter", waiting)} />}
                  {working > 0 && <i className="live-dot working" title={tr("Un agent travaille")} />}
                  <small className="sidebar-group-count">{group.sessions.length}</small>
                  {group.projectId !== NO_PROJECT && <span className="sidebar-map-actions">
                    <button type="button" className="sidebar-map-btn" title={tr("Échanges {0}", group.name)} aria-label={tr("Échanges {0}", group.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpenMap?.(group.projectId, "room"); onClose?.(); }}><AppIcon name="people" size={14}/></button>
                    <button type="button" className="sidebar-map-btn" title={tr("Carte {0}", group.name)} aria-label={tr("Carte {0}", group.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpenMap?.(group.projectId); onClose?.(); }}><AppIcon name="map" size={14}/></button>
                  </span>}
                </span>
              </summary>
              <div className="sidebar-group-items" data-thread-lane="active">{lazyList(renderTeamGroups(group.sessions, renderThread), { name: `group-${group.projectId}`, keep: [activeId] })}</div>
            </details>
          );
        })}
        {["snoozed", "settled"].map((lane) => lanes[lane].length > 0 && (
          <details className={`ny-lane ny-lane-fold lane-${lane}`} key={lane} data-thread-lane={lane} open={!collapsed[`lane:${lane}`] && (lane !== "settled" || collapsed[`lane:${lane}`] === false)} onToggle={(event) => toggleLane(lane, event.currentTarget.open)}>
            <summary className="ny-lane-head"><span className="sidebar-group-chevron" aria-hidden="true">›</span>{lane === "snoozed" ? tr("En pause") : tr("Réglés")} <b>{lanes[lane].length}</b></summary>
            {lazyList(lanes[lane].map(renderThread), { name: `lane-${lane}`, keep: [activeId] })}
          </details>
        ))}
        {!sessions.length && <div className="ny-empty"><p>{tr("Aucun agent pour l'instant.")}</p><button type="button" className="ghost" onClick={onNew}>{tr("Nouvel agent")}</button></div>}
      </div>
      <footer className="ny-sidebar-foot">
        {footerSlot}
        <div className="ny-foot-row">
          {profileSlot}
          <HelpButton className="ny-foot-help" />
          {isAdmin && <AdminFootButton active={!activeId && view === "admin"} onClick={() => go("admin")} />}
          <button type="button" data-tour="settings" className={`ny-foot-settings${!activeId && view === "settings" ? " active" : ""}`} aria-label={tr("Réglages")} title={tr("Réglages")} aria-current={!activeId && view === "settings" ? "page" : undefined} onClick={() => go("settings")}><AppIcon name="settings" size={17}/></button>
        </div>
      </footer>
    </aside>
  );
}

function AdminFootButton({ active, onClick }) {
  const update = useUpdateAvailability();
  const label = update.available ? tr("Administration · Noyau {0} disponible", update.version) : tr("Administration");
  return <button type="button" className={`ny-foot-settings ny-foot-admin has-update-pin${active ? " active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined} onClick={onClick}>
    <AppIcon name="lock" size={17}/>{update.available && <i className="ny-update-pin" aria-hidden="true" />}
  </button>;
}
