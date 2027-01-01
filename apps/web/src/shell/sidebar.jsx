// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { useDismiss } from "../use-dismiss.js";
import { NewMenuList } from "../new-menu.jsx";
import { moduleEnabled } from "../app-modules.js";
import { useComputer } from "../screen-control/setup-store.js";
import { tr, trCount } from "../i18n.js";
import { HelpButton } from "../guide/help-center.jsx";
import { openRemoteControl } from "../remote-control/open.js";
import { useUpdateAvailability } from "../admin/update-store.js";
import { PluginGlyph, usePluginNav, usePluginNavKnown } from "../plugins/views.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { arrangeNav, moveNav, useNavLayout } from "./nav-layout.js";
import { AgentNavigator } from "./agent-navigator.jsx";
import { Modal } from "../ui/modal.jsx";
import { QuietMenu } from "./quiet-menu.jsx";
import { ResizeHandle } from "../ui/resize-handle.jsx";
import { SIDEBAR_WIDTH, resetSidebarWidth, setSidebarSide, setSidebarWidth, useSidebarLayout } from "./sidebar-layout.js";

const NAV_ICONS = {
  projects: <svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></svg>,
  calendar: <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>,
  settings: <svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10m4 0h2M4 17h2m4 0h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>,
};
const NAV_WAIT_MS = 3000;
const NAV_BADGE_MAX = 99;
// Widest "New" menu, so that it stays on screen when the navigation is docked on the right.
const NEW_MENU_WIDTH = 260;

// Desktop sidebar: actions at the top, views, agent navigator (agent-navigator.jsx), profile at the bottom.
// Legacy classes (.main-nav, .sidebar-agent-group, .sidebar-team...) stay: themes and tests hook onto them.
export function ShellSidebar({ missionQuestions = 0, playbookLeft = 0, sessions, projects = [], activeId, view, onOpen, onView, onOpenMap, onNew, open, onClose, storageKey = "noyau:agents-collapsed-projects", todoUnread = 0, shareCount = 0, profileCount = 1, sortMode = "recent", onCycleSort, sortLabel, lastInteractedMap = {}, brand, profileSlot, askedId, statusSlot, footerSlot, isAdmin = false, isOwner = false, renderAgentIcon, renderProjectIcon, renderTeamGroups, agentLabel, folded = false, onToggleFold, isCalm = false, askCard = null, renderArchives = null }) {
  const [newMenu, setNewMenu] = useState(false);
  const newRef = useRef(null);
  const newMenuRef = useRef(null);
  const [newMenuAt, setNewMenuAt] = useState(null);
  useDismiss(newMenu, () => setNewMenu(false), newRef, newMenuRef);
  // The sidebar's backdrop blur traps fixed children, so the menu is drawn in <body>, anchored to the button.
  useLayoutEffect(() => {
    if (!newMenu) return undefined;
    const place = () => { const box = newRef.current?.getBoundingClientRect(); if (box) setNewMenuAt({ top: box.bottom + 6, left: Math.max(8, Math.min(box.left, window.innerWidth - NEW_MENU_WIDTH - 8)) }); };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [newMenu]);
  const layout = useSidebarLayout();
  const dockedRight = layout.side === "right";
  const [navLayout, saveNavLayout] = useNavLayout();
  const [editingNav, setEditingNav] = useState(false);
  const [dragging, setDragging] = useState(null);
  const go = (target) => { onOpen(null); onView(target); onClose?.(); };

  const pluginNav = usePluginNav("sidebar");
  // First start on this device: plugin entries are unknown, so the views and agents wait as skeletons instead of being pushed down.
  const navKnown = usePluginNavKnown();
  const [navWaited, setNavWaited] = useState(false);
  useEffect(() => {
    if (navKnown) return undefined;
    const timer = setTimeout(() => setNavWaited(true), NAV_WAIT_MS);
    return () => clearTimeout(timer);
  }, [navKnown]);
  const navPending = !navKnown && !navWaited;
  // Desktop shows the icon alone (shell.css): the name and the badge stay in aria-label and in the tooltip.
  const navItem = ({ id, label, icon, badge }) => {
    const isActive = !activeId && view === id;
    const name = badge ? `${label}, ${badge.title}` : label;
    return <button key={id} type="button" data-nav-id={id} data-tour={id === "projects" ? "projects" : undefined} className={isActive ? "active" : ""} aria-current={isActive ? "page" : undefined} aria-label={name} data-tip={name} onClick={() => go(id)}>
      {icon}<bdi className="ny-nav-label">{label}</bdi>{badge && <b className="nav-badge" data-testid={`nav-${id}-badge`}>{badge.count > NAV_BADGE_MAX ? `${NAV_BADGE_MAX}+` : badge.count}</b>}
    </button>;
  };

  const navItems = [
    { id: "dashboard", label: tr("common.home"), icon: <span aria-hidden="true"><AppIcon name="home" size={16}/></span> },
    moduleEnabled("projects") && { id: "projects", label: tr("common.projects"), icon: <span className="nav-icon" aria-hidden="true">{NAV_ICONS.projects}</span> },
    moduleEnabled("todos") && { id: "todos", label: tr("common.tasks"), icon: <span aria-hidden="true"><AppIcon name="task" size={16}/></span>, badge: todoUnread > 0 && { count: todoUnread, title: trCount(todoUnread, "common.unreadChange", "common.unreadChanges") } },
    { id: "missions", label: tr("missions.title"), icon: <span aria-hidden="true"><AppIcon name="flag" size={16}/></span>, badge: missionQuestions > 0 && { count: missionQuestions, title: trCount(missionQuestions, "missions.questionsBadgeOne", "missions.questionsBadgeMany") } },
    { id: "multichat", label: tr("multichat.title"), icon: <span aria-hidden="true"><AppIcon name="grid" size={16}/></span> },
    moduleEnabled("notes") && { id: "notes", label: tr("common.notes"), icon: <span aria-hidden="true"><AppIcon name="note" size={16}/></span> },
    { id: "plans", label: tr("plans.navLabel"), icon: <span aria-hidden="true"><AppIcon name="list" size={16}/></span> },
    { id: "playbooks", label: tr("common.playbooks"), icon: <span aria-hidden="true"><AppIcon name="book" size={16}/></span>, badge: playbookLeft > 0 && { count: playbookLeft, title: tr("playbooks.toDoCount", playbookLeft) } },
    (profileCount > 1 || shareCount > 0) && { id: "shared", label: tr("common.shares"), icon: <span aria-hidden="true"><AppIcon name="people" size={16}/></span> },
    ...pluginNav.map((item) => ({ id: item.id, label: item.title, icon: <span aria-hidden="true"><PluginGlyph plugin={item.plugin} /></span> })),
  ].filter(Boolean);
  const arranged = arrangeNav(navItems, navLayout);
  const shownNav = arranged.filter((item) => !navLayout.hidden.includes(item.id));
  // Desktop icon row: when the views need a second line, both lines get the same number of icons (5 + 5, never 9 + 1).
  const navRef = useRef(null);
  const [navFit, setNavFit] = useState(Infinity);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav || editingNav || navPending) return undefined;
    const measure = () => {
      const style = getComputedStyle(nav);
      // --ny-nav-cell is only set while the views are an icon row (desktop, shell.css).
      const cell = parseFloat(style.getPropertyValue("--ny-nav-cell"));
      if (!cell) { setNavFit(Infinity); return; }
      const width = nav.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      setNavFit(Math.max(2, Math.floor(width / cell)));
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [editingNav, navPending]);
  const navLines = Number.isFinite(navFit) ? Math.ceil(shownNav.length / navFit) : 1;
  const navColumns = navLines > 1 ? Math.ceil(shownNav.length / navLines) : null;
  const move = (id, delta) => saveNavLayout({ ...navLayout, order: moveNav(arranged.map((item) => item.id), id, delta) });
  const toggleHidden = (id) => saveNavLayout({ ...navLayout, hidden: navLayout.hidden.includes(id) ? navLayout.hidden.filter((other) => other !== id) : [...navLayout.hidden, id] });
  // Drag by finger or mouse: the section takes the place of the hovered one.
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

  // The update pin of Administration shows on the button that now holds it.
  const update = useUpdateAvailability();
  const hasUpdate = isAdmin && (update.available || update.plugins > 0);
  const isViewsInMenu = isCalm && !editingNav;
  const currentNav = activeId ? null : arranged.find((item) => item.id === view);
  const navBadges = shownNav.reduce((sum, item) => sum + (item.badge ? item.badge.count : 0), 0);
  const viewsLabel = [currentNav ? `${tr("shell.views")}: ${currentNav.label}` : tr("shell.views"), ...shownNav.map((item) => item.badge?.title), hasUpdate && (update.available ? tr("common.administrationNoyauAvailable", update.version) : tr("common.administrationPluginUpdates"))].filter(Boolean).join(", ");
  const viewsMenu = <QuietMenu tour="projects" className={`nycl-views${currentNav ? " is-on" : ""}`} title={tr("shell.views")} label={viewsLabel} trigger={<>{currentNav?.icon || <span aria-hidden="true"><AppIcon name="grid" size={16}/></span>}<bdi>{currentNav?.label || tr("shell.views")}</bdi>{navBadges > 0 && <b className="nav-badge">{navBadges > NAV_BADGE_MAX ? `${NAV_BADGE_MAX}+` : navBadges}</b>}{hasUpdate && <i className="ny-unread-dot" role="img" aria-label={tr("common.administrationPluginUpdates")} />}<AppIcon name="chevron-down" size={14}/></>}>
    {(close) => <>
      {shownNav.map((item) => <button type="button" role="menuitem" key={item.id} data-nav-id={item.id} aria-current={currentNav === item ? "page" : undefined} title={item.badge?.title} onClick={() => { close(); go(item.id); }}>{item.icon}<span>{item.label}</span>{item.badge && <b className="nav-badge">{item.badge.count > NAV_BADGE_MAX ? `${NAV_BADGE_MAX}+` : item.badge.count}</b>}</button>)}
      <hr />
      {renderArchives && <button type="button" role="menuitem" onClick={() => { close(); setIsArchivesOpen(true); }}><span aria-hidden="true"><AppIcon name="archive" size={16}/></span><span>{tr("app.archivedAgents")}</span></button>}
      {isOwner && <button type="button" role="menuitem" onClick={() => { close(); openRemoteControl(); }}><span aria-hidden="true"><AppIcon name="screen" size={16}/></span><span>{tr("remoteControl.title")}</span></button>}
      {isAdmin && <button type="button" role="menuitem" aria-label={update.available ? tr("common.administrationNoyauAvailable", update.version) : undefined} onClick={() => { close(); go("admin"); }}><span aria-hidden="true"><AppIcon name="lock" size={16}/></span><span>{tr("common.administration")}</span>{update.available && <b className="nycl-version">{update.version}</b>}{hasUpdate && !update.available && <i className="ny-unread-dot" aria-hidden="true" />}</button>}
      <button type="button" role="menuitem" onClick={() => { close(); setEditingNav(true); }}><span aria-hidden="true"><AppIcon name="sliders" size={16}/></span><span>{tr("shell.customizeMenu")}</span></button>
    </>}
  </QuietMenu>;
  const [isArchivesOpen, setIsArchivesOpen] = useState(false);
  const openPalette = () => { window.dispatchEvent(new CustomEvent("noyau:palette")); onClose?.(); };
  const calmHead = (filterMenu) => <><div className="nycl-head">
    <button type="button" className="sidebar-jump nycl-search" data-tour="search" onClick={openPalette} aria-label={tr("shell.searchCtrlK")} data-tip={tr("shell.agentsProjectsActionsConversationsNoyau")} data-tip-kbd="Ctrl K"><AppIcon name="search" size={15}/><span>{tr("common.search")}</span></button>
    {filterMenu}
  </div>
    {isViewsInMenu && <nav className="nycl-nav" aria-label={tr("shell.views")}>{viewsMenu}</nav>}
  </>;
  const newButton = <span className="sidebar-new ny-new" ref={newRef}>
    <button type="button" className={isCalm ? "nycl-icon nycl-new" : "ny-new-button"} data-tour="new-agent" aria-label={isCalm ? tr("common.new") : undefined} onClick={() => setNewMenu((value) => !value)} data-tip={tr("common.createAgentTeamTask")} aria-expanded={newMenu} aria-haspopup="menu"><AppIcon name="plus" size={isCalm ? 17 : 15}/>{!isCalm && <span>{tr("common.new")}</span>}</button>
    {newMenu && newMenuAt && createPortal(<div className="sidebar-new-menu ny-new-pop" role="menu" ref={newMenuRef} style={{ top: newMenuAt.top, left: newMenuAt.left }} onKeyDown={(event) => { if (event.key === "Escape") newRef.current?.querySelector("button")?.focus(); }}>
      <NewMenuList onPick={(id) => { setNewMenu(false); if (id === "agent") onNew(); else window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: id } })); onClose?.(); }}/>
    </div>, document.body)}
  </span>;

  return (
    <aside className={`sidebar ny-sidebar ${isCalm ? "nycl " : ""}${open ? "open" : ""}`} aria-label={tr("shell.sidebar")}>
      <div className="brand ny-sidebar-brand">{brand}<span>{tr("common.noyau")}</span>{isCalm ? newButton : <button type="button" className="icon-button ny-nav-customize" onClick={() => setEditingNav((value) => !value)} aria-pressed={editingNav} aria-label={tr("shell.customizeMenu")} data-tip={tr("shell.customizeMenu")}><AppIcon name="sliders" size={15}/></button>}{onToggleFold && <button type="button" className="icon-button ny-sidebar-fold" onClick={onToggleFold} aria-pressed={folded} aria-label={folded ? tr("shell.keepSidebarOpen") : tr("shell.collapseSidebar")} data-tip={folded ? tr("shell.keepSidebarOpen") : tr("shell.collapseSidebar")}><AppIcon name="sidebar" size={16}/></button>}<button type="button" className="icon-button close-menu" onClick={onClose} aria-label={tr("common.close")}>×</button></div>
      {!isCalm && <div className="ny-sidebar-actions">
        {newButton}
        <button type="button" className="sidebar-jump ny-search" data-tour="search" onClick={() => { window.dispatchEvent(new CustomEvent("noyau:palette")); onClose?.(); }} aria-label={tr("shell.searchCtrlK")} data-tip={tr("shell.agentsProjectsActionsConversationsNoyau")} data-tip-kbd="Ctrl K">
          <AppIcon name="search" size={15}/><kbd>Ctrl K</kbd>
        </button>
      </div>}
      {!isViewsInMenu && <nav ref={navRef} className={`main-nav ny-nav${editingNav ? " is-editing" : ""}`} style={navColumns && !editingNav ? { gridTemplateColumns: `repeat(${navColumns}, minmax(0, 1fr))` } : undefined} aria-label={tr("shell.views")}>
        {editingNav ? <>
          <p className="ny-nav-edit-hint" id="ny-nav-edit-hint">{tr("shell.dragUseArrowKeysReorder")}</p>
          <ul className="ny-nav-edit" aria-describedby="ny-nav-edit-hint">
            {arranged.map((item) => {
              const hidden = navLayout.hidden.includes(item.id);
              return <li key={item.id} data-nav-id={item.id} className={`${hidden ? "is-hidden" : ""}${dragging === item.id ? " is-dragging" : ""}`}>
                <button type="button" className="ny-nav-grip" aria-label={tr("common.move2", item.label)} title={tr("shell.dragUseUpDownArrows")} onPointerDown={(event) => startDrag(event, item.id)} onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); move(item.id, event.key === "ArrowUp" ? -1 : 1); } }}><AppIcon name="grip" size={14}/></button>
                {item.icon}<span className="ny-nav-edit-label">{item.label}</span>
                <button type="button" className="ny-nav-eye" aria-pressed={!hidden} aria-label={hidden ? tr("shell.show", item.label) : tr("shell.hide", item.label)} title={hidden ? tr("common.show") : tr("common.hide")} onClick={() => toggleHidden(item.id)}><AppIcon name={hidden ? "eyeOff" : "eye"} size={14}/></button>
              </li>;
            })}
          </ul>
          <div className="ny-nav-edit-foot">
            {onToggleFold && <button type="button" className="ny-nav-dock" onClick={() => setSidebarSide(dockedRight ? "left" : "right")} aria-label={dockedRight ? tr("shell.dockSidebarLeft") : tr("shell.dockSidebarRight")}><AppIcon name="swap" size={14}/><bdi>{dockedRight ? tr("shell.dockLeftShort") : tr("shell.dockRightShort")}</bdi></button>}
            {(navLayout.order.length > 0 || navLayout.hidden.length > 0) && <button type="button" className="ny-nav-reset" onClick={() => saveNavLayout({ order: [], hidden: [] })}>{tr("shell.reset")}</button>}
            <button type="button" className="ny-nav-done" onClick={() => setEditingNav(false)}>{tr("common.done")}</button>
          </div>
        </> : navPending ? <Skeleton kind="nav" count={arranged.length} className="ny-nav-skeleton" label={tr("shell.loadingMenu")} /> : shownNav.map(navItem)}
      </nav>}
      {navPending && !isCalm ? <div className="ny-agents-skeleton" aria-hidden="true" /> : <AgentNavigator askedId={askedId} sessions={sessions} projects={projects} activeId={activeId} onOpen={onOpen} onOpenMap={onOpenMap} onNew={onNew} onClose={onClose} storageKey={storageKey} sortMode={sortMode} onCycleSort={onCycleSort} sortLabel={sortLabel} lastInteractedMap={lastInteractedMap} renderProjectIcon={renderProjectIcon} renderTeamGroups={renderTeamGroups} agentLabel={agentLabel} isCalm={isCalm} renderHead={calmHead} askCard={askCard} />}
      {onToggleFold && !folded && <ResizeHandle className="ny-sidebar-resize" width={layout.width} min={SIDEBAR_WIDTH.min} max={SIDEBAR_WIDTH.max} grow={dockedRight ? "left" : "right"} label={tr("shell.resizeSidebar")} onResize={setSidebarWidth} onReset={resetSidebarWidth} collapseBelow={SIDEBAR_WIDTH.collapseBelow} onCollapse={onToggleFold} />}
      {statusSlot}
      <footer className="ny-sidebar-foot">
        {footerSlot}
        <div className="ny-foot-row">
          {profileSlot}
          <HelpButton className="ny-foot-help" />
          {isOwner && !isCalm && <button type="button" className="ny-foot-remote" aria-label={tr("remoteControl.title")} title={tr("remoteControl.title")} onClick={() => { openRemoteControl(); onClose?.(); }}><AppIcon name="screen" size={17}/></button>}
          {isAdmin && !isCalm && <AdminFootButton active={!activeId && view === "admin"} onClick={() => go("admin")} />}
          <SettingsFootButton active={!activeId && view === "settings"} onClick={() => go("settings")} />
        </div>
      </footer>
      {isArchivesOpen && <Modal title={tr("app.archivedAgents")} size="md" onClose={() => setIsArchivesOpen(false)}>{renderArchives(() => setIsArchivesOpen(false))}</Modal>}
    </aside>
  );
}

// Red while computer control, wanted on this computer, misses something.
function SettingsFootButton({ active, onClick }) {
  const isMissing = Boolean(useComputer()?.need);
  const label = isMissing ? `${tr("common.settings")}: ${tr("computerSetup.marker")}` : tr("common.settings");
  return <button type="button" data-tour="settings" className={`ny-foot-settings has-update-pin${active ? " active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined} onClick={onClick}>
    <AppIcon name="settings" size={17}/>{isMissing && <i className="ny-update-pin alert" aria-hidden="true" />}
  </button>;
}

function AdminFootButton({ active, onClick }) {
  const update = useUpdateAvailability();
  const hasUpdate = update.available || update.plugins > 0;
  const label = update.available ? tr("common.administrationNoyauAvailable", update.version) : hasUpdate ? tr("common.administrationPluginUpdates") : tr("common.administration");
  return <button type="button" className={`ny-foot-settings ny-foot-admin has-update-pin${active ? " active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined} onClick={onClick}>
    <AppIcon name="lock" size={17}/>{hasUpdate && <i className="ny-update-pin" aria-hidden="true" />}
  </button>;
}

