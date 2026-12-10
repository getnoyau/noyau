// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { useDismiss } from "../use-dismiss.js";
import { NewMenuList } from "../new-menu.jsx";
import { moduleEnabled } from "../app-modules.js";
import { tr, trCount } from "../i18n.js";
import { HelpButton } from "../guide/help-center.jsx";
import { useUpdateAvailability } from "../admin/update-store.js";
import { PluginGlyph, usePluginNav, usePluginNavKnown } from "../plugins/views.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { arrangeNav, moveNav, useNavLayout } from "./nav-layout.js";
import { AgentNavigator } from "./agent-navigator.jsx";
import { ResizeHandle } from "../ui/resize-handle.jsx";
import { SIDEBAR_WIDTH, resetSidebarWidth, setSidebarSide, setSidebarWidth, useSidebarLayout } from "./sidebar-layout.js";

const NAV_ICONS = {
  projects: <svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></svg>,
  calendar: <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>,
  settings: <svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10m4 0h2M4 17h2m4 0h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>,
};
const NAV_WAIT_MS = 3000;
// Widest "New" menu, so that it stays on screen when the navigation is docked on the right.
const NEW_MENU_WIDTH = 260;

// Desktop sidebar: actions at the top, views, agent navigator (agent-navigator.jsx), profile at the bottom.
// Legacy classes (.main-nav, .sidebar-agent-group, .sidebar-team...) stay: themes and tests hook onto them.
export function ShellSidebar({ playbookLeft = 0, sessions, projects = [], activeId, view, onOpen, onView, onOpenMap, onNew, open, onClose, storageKey = "noyau:agents-collapsed-projects", todoUnread = 0, shareCount = 0, profileCount = 1, sortMode = "recent", onCycleSort, sortLabel, lastInteractedMap = {}, brand, profileSlot, footerSlot, isAdmin = false, renderAgentIcon, renderProjectIcon, renderTeamGroups, agentLabel, folded = false, onToggleFold }) {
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
  const navItem = (target, label, icon, extra = null, activeViews = [target]) => (
    <button type="button" data-nav-id={target} data-tour={target === "projects" ? "projects" : undefined} className={!activeId && activeViews.includes(view) ? "active" : ""} aria-current={!activeId && activeViews.includes(view) ? "page" : undefined} onClick={() => go(target)}>{icon}{label}{extra}</button>
  );

  const navItems = [
    { id: "dashboard", label: tr("common.home"), icon: <span aria-hidden="true"><AppIcon name="home" size={16}/></span> },
    moduleEnabled("projects") && { id: "projects", label: tr("common.projects"), icon: <span className="nav-icon" aria-hidden="true">{NAV_ICONS.projects}</span> },
    moduleEnabled("todos") && { id: "todos", label: tr("common.tasks"), icon: <span aria-hidden="true"><AppIcon name="task" size={16}/></span>, extra: todoUnread > 0 ? <b className="nav-badge" title={trCount(todoUnread, "common.unreadChange", "common.unreadChanges")}>{todoUnread > 99 ? "99+" : todoUnread}</b> : null },
    { id: "multichat", label: tr("multichat.title"), icon: <span aria-hidden="true"><AppIcon name="grid" size={16}/></span> },
    moduleEnabled("notes") && { id: "notes", label: tr("common.notes"), icon: <span aria-hidden="true"><AppIcon name="note" size={16}/></span> },
    { id: "plans", label: tr("plans.navLabel"), icon: <span aria-hidden="true"><AppIcon name="list" size={16}/></span> },
    { id: "playbooks", label: tr("common.playbooks"), icon: <span aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4.5h10.5L19 8v11.5H5z" /><path d="M9 10h6M9 13.5h6M9 17h3" /></svg></span>, extra: playbookLeft > 0 ? <b className="nav-badge" data-testid="nav-playbooks-badge" title={tr("playbooks.toDoCount", playbookLeft)}>{playbookLeft > 99 ? "99+" : playbookLeft}</b> : null },
    (profileCount > 1 || shareCount > 0) && { id: "shared", label: tr("common.shares"), icon: <span aria-hidden="true"><AppIcon name="people" size={16}/></span> },
    ...pluginNav.map((item) => ({ id: item.id, label: item.title, icon: <span aria-hidden="true"><PluginGlyph plugin={item.plugin} /></span> })),
  ].filter(Boolean).map((item) => ({ target: item.id, extra: null, activeViews: [item.id], ...item }));
  const arranged = arrangeNav(navItems, navLayout);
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

  return (
    <aside className={`sidebar ny-sidebar ${open ? "open" : ""}`} aria-label={tr("shell.sidebar")}>
      <div className="brand ny-sidebar-brand">{brand}<span>{tr("common.noyau")}</span>{onToggleFold && <button type="button" className="icon-button ny-sidebar-fold" onClick={onToggleFold} aria-pressed={folded} aria-label={folded ? tr("shell.keepSidebarOpen") : tr("shell.collapseSidebar")} title={folded ? tr("shell.keepSidebarOpen") : tr("shell.collapseSidebar")}><AppIcon name="sidebar" size={16}/></button>}{onToggleFold && <button type="button" className="icon-button ny-sidebar-dock" onClick={() => setSidebarSide(dockedRight ? "left" : "right")} aria-label={dockedRight ? tr("shell.dockSidebarLeft") : tr("shell.dockSidebarRight")} title={dockedRight ? tr("shell.dockSidebarLeft") : tr("shell.dockSidebarRight")}><AppIcon name="swap" size={15}/></button>}<button type="button" className="icon-button close-menu" onClick={onClose} aria-label={tr("common.close")}>×</button></div>
      <div className="ny-sidebar-actions">
        <span className="sidebar-new ny-new" ref={newRef}>
          <button type="button" className="ny-new-button" data-tour="new-agent" onClick={() => setNewMenu((value) => !value)} title={tr("common.createAgentTeamTask")} aria-expanded={newMenu} aria-haspopup="menu"><AppIcon name="plus" size={15}/><span>{tr("common.new")}</span></button>
          {newMenu && newMenuAt && createPortal(<div className="sidebar-new-menu ny-new-pop" role="menu" ref={newMenuRef} style={{ top: newMenuAt.top, left: newMenuAt.left }} onKeyDown={(event) => { if (event.key === "Escape") newRef.current?.querySelector("button")?.focus(); }}>
            <NewMenuList onPick={(id) => { setNewMenu(false); if (id === "agent") onNew(); else window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: id } })); onClose?.(); }}/>
          </div>, document.body)}
        </span>
        <button type="button" className="sidebar-jump ny-search" data-tour="search" onClick={() => { window.dispatchEvent(new CustomEvent("noyau:palette")); onClose?.(); }} aria-label={tr("shell.searchCtrlK")} title={tr("shell.agentsProjectsActionsConversationsNoyau")}>
          <AppIcon name="search" size={15}/><kbd>Ctrl K</kbd>
        </button>
        <button type="button" className="ny-nav-customize" onClick={() => setEditingNav((value) => !value)} aria-pressed={editingNav} aria-label={tr("shell.customizeMenu")} title={tr("shell.reorderHideShowSections")}><AppIcon name="sliders" size={15}/></button>
      </div>
      <nav className={`main-nav ny-nav${editingNav ? " is-editing" : ""}`} aria-label={tr("shell.views")}>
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
            {(navLayout.order.length > 0 || navLayout.hidden.length > 0) && <button type="button" className="ny-nav-reset" onClick={() => saveNavLayout({ order: [], hidden: [] })}>{tr("shell.reset")}</button>}
            <button type="button" className="ny-nav-done" onClick={() => setEditingNav(false)}>{tr("common.done")}</button>
          </div>
        </> : navPending ? <Skeleton kind="nav" count={arranged.length} className="ny-nav-skeleton" label={tr("shell.loadingMenu")} /> : arranged.filter((item) => !navLayout.hidden.includes(item.id)).map((item) => <React.Fragment key={item.id}>{navItem(item.target, item.label, item.icon, item.extra, item.activeViews)}</React.Fragment>)}
      </nav>
      {navPending ? <div className="ny-agents-skeleton" aria-hidden="true" /> : <AgentNavigator sessions={sessions} projects={projects} activeId={activeId} onOpen={onOpen} onOpenMap={onOpenMap} onNew={onNew} onClose={onClose} storageKey={storageKey} sortMode={sortMode} onCycleSort={onCycleSort} sortLabel={sortLabel} lastInteractedMap={lastInteractedMap} renderProjectIcon={renderProjectIcon} renderTeamGroups={renderTeamGroups} agentLabel={agentLabel} />}
      {onToggleFold && !folded && <ResizeHandle className="ny-sidebar-resize" width={layout.width} min={SIDEBAR_WIDTH.min} max={SIDEBAR_WIDTH.max} grow={dockedRight ? "left" : "right"} label={tr("shell.resizeSidebar")} onResize={setSidebarWidth} onReset={resetSidebarWidth} collapseBelow={SIDEBAR_WIDTH.collapseBelow} onCollapse={onToggleFold} />}
      <footer className="ny-sidebar-foot">
        {footerSlot}
        <div className="ny-foot-row">
          {profileSlot}
          <HelpButton className="ny-foot-help" />
          {isAdmin && <AdminFootButton active={!activeId && view === "admin"} onClick={() => go("admin")} />}
          <button type="button" data-tour="settings" className={`ny-foot-settings${!activeId && view === "settings" ? " active" : ""}`} aria-label={tr("common.settings")} title={tr("common.settings")} aria-current={!activeId && view === "settings" ? "page" : undefined} onClick={() => go("settings")}><AppIcon name="settings" size={17}/></button>
        </div>
      </footer>
    </aside>
  );
}

function AdminFootButton({ active, onClick }) {
  const update = useUpdateAvailability();
  const label = update.available ? tr("common.administrationNoyauAvailable", update.version) : tr("common.administration");
  return <button type="button" className={`ny-foot-settings ny-foot-admin has-update-pin${active ? " active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined} onClick={onClick}>
    <AppIcon name="lock" size={17}/>{update.available && <i className="ny-update-pin" aria-hidden="true" />}
  </button>;
}
