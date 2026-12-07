// SPDX-License-Identifier: AGPL-3.0-only
import "./projects-view.css";
import React, { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { LOCALE, tr, trCount, trPlural } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { normalizeProjectLayout, tabShown, tabModuleId, setTabShown } from "../../../../packages/shared/project-layout.js";
import { projectStats, groupProjectModules } from "../../../../packages/shared/project-modules.js";
import { ModuleTabToggle, ProjectLayoutEditor } from "../project-layout-editor.jsx";
import { ProjectTeams, ProjectChat, TeamLaunchDialog } from "../project-chat.jsx";
import { ThreadMenu } from "../threads/thread-menu.jsx";
import { RemoteAccessDialog } from "../remote-access.jsx";
import { PROJECT_SECTION_EVENT, peekProjectSection, takeProjectSection } from "../mobile/project-section.js";
import { renderTeamGroups } from "../app/agent-list.jsx";
import { api } from "../app/api.js";
import { LazyViewLoading } from "../app/boot-screens.jsx";
import { assistantMeta } from "../app/engines.js";
import { ShareDialog } from "../app/lazy-views.jsx";
import { activeProfileId, profileCacheKey } from "../app/profile.js";
import { ProjectFilesSection } from "../app/project-files-section.jsx";
import { AgentIcon, ProjectIcon } from "../app/project-icons.jsx";
import { cachedView, storeView, useCachedView } from "../app/view-cache.js";
import { ProjectModule } from "./projects/project-module.jsx";
import { ProjectPlanning, ProjectReporting } from "./projects/project-planning.jsx";
import { projectMonthlyBudget, ProjectBudgetSection } from "./projects/project-budget.jsx";

const ProjectTracking = React.lazy(() => import("../project-tracking.jsx"));
const VaultView = React.lazy(() => import("../vault-view.jsx"));

// Scrolling tab bar: the bar always rests on a tab start (never mid-word) and the active tab clears the right fade.
const TAB_FADE_PX = 16;

function ProjectTabBar({ label, active, children }) {
  const bar = useRef(null);
  const [edges, setEdges] = useState("");
  const measure = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // A tab cut at the left edge (end of the scroll range) is covered whole by the fade instead of showing "ation 4".
    const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const next = [...el.children].find((item) => item.offsetLeft - inset >= el.scrollLeft - 1);
    el.style.setProperty("--pw-fade-start", `${Math.max(TAB_FADE_PX, next ? next.offsetLeft - el.scrollLeft + 4 : TAB_FADE_PX)}px`);
    setEdges(`${start ? " fade-start" : ""}${end ? " fade-end" : ""}`);
  }, []);

  useLayoutEffect(() => {
    const el = bar.current;
    const tab = el?.querySelector('[aria-pressed="true"]');
    if (el && tab && el.scrollWidth > el.clientWidth) {
      const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const need = tab.offsetLeft + tab.offsetWidth + TAB_FADE_PX - el.clientWidth;
      if (tab.offsetLeft - inset < el.scrollLeft) el.scrollLeft = tab.offsetLeft - inset;
      else if (need > el.scrollLeft) {
        const first = [...el.children].find((item) => item.offsetLeft - inset >= need);
        el.scrollLeft = Math.min(first ? first.offsetLeft - inset : need, tab.offsetLeft - inset);
      }
    }
    measure();
  }, [active, measure]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  return <nav ref={bar} className={`pw-tabs${edges}`} aria-label={label} onScroll={measure}>{children}</nav>;
}

export function ProjectsView({ projects, onNewAgent, selectedProjectId = null, onShowAllProjects, onSelectProject, sessions, modules, moduleProposals, onModuleEnvironment, onModuleRemove, onOpenAgent, onNew, onEdit, onDelete, onInstallModule, onModuleToggle, onModuleAction, onModuleSchedule, onModuleBuild, onModuleBuildRefresh, onOpenTodos, onOpenMap, onReorder, onRefresh }) {
  // The todos cache stores { todos, folders } since the folder redesign; accept both shapes for older caches.
  const [todos, setTodos] = useState(() => {
    const cached = cachedView("todos");
    return (Array.isArray(cached) ? cached : cached?.todos) || [];
  });
  // Espace > Fichiers opens a project straight on its files.
  // Read, then consumed once mounted: a first render can be thrown away (a lazy child suspends) and run the initializer again.
  const [mobileProjectSections, setMobileProjectSections] = useState(() => { const asked = peekProjectSection(); return asked ? { [asked.projectId]: asked.section } : {}; });
  useEffect(() => { takeProjectSection(); }, []);
  useEffect(() => {
    const open = (event) => { takeProjectSection(); const { projectId, section } = event.detail || {}; if (projectId && section) setMobileProjectSections((old) => ({ ...old, [projectId]: section })); };
    window.addEventListener(PROJECT_SECTION_EVENT, open);
    return () => window.removeEventListener(PROJECT_SECTION_EVENT, open);
  }, []);

  const [layoutDrafts, setLayoutDrafts] = useState({});
  const [organizing, setOrganizing] = useState(null);
  const [layoutError, setLayoutError] = useState("");
  const [teamProject, setTeamProject] = useState(null);
  const [shareProject, setShareProject] = useState(null);
  const [headMenu, setHeadMenu] = useState(null);
  const [remoteProject, setRemoteProject] = useState(null);
  const [draggedProject, setDraggedProject] = useState("");
  const cardRefs = useRef(new Map());
  const dragRef = useRef(null);

  const projectShareDialog = shareProject && (
    <React.Suspense fallback={null}>
      <ShareDialog api={api} title={shareProject.name} kindLabel={tr("projects.wholeProjectAgentsTodoFiles")} sharing={shareProject.sharing} ownerId={activeProfileId()}
        onSave={async (sharing) => { await api(`/api/projects/${encodeURIComponent(shareProject.id)}`, { method: "PATCH", body: JSON.stringify({ sharing }) }); await onRefresh?.(); }}
        onClose={() => setShareProject(null)} />
    </React.Suspense>
  );

  function saveLayout(projectId, layout) {
    const next = normalizeProjectLayout(layout);
    setLayoutDrafts((current) => ({ ...current, [projectId]: next }));
    setLayoutError("");
    api(`/api/projects/${encodeURIComponent(projectId)}/layout`, { method: "PUT", body: JSON.stringify(next) })
      .catch((error) => setLayoutError(tr("projects.layoutNotSaved", error.message)));
  }

  function openMobileProjectSection(projectId, section) {
    setMobileProjectSections((old) => ({ ...old, [projectId]: section }));
  }

  // Last known counts first: a card that grows a "to decide" badge after loading pushes the next ones down.
  const [waitingDecisions, setWaitingDecisions] = useCachedView("project-decisions", {});
  const [trackingBoards, setTrackingBoards] = useCachedView("project-boards", {});
  const projectIds = projects.map((project) => project.id).join();
  useEffect(() => {
    let active = true;
    for (const id of projectIds.split(",").filter(Boolean)) {
      api(`/api/projects/${encodeURIComponent(id)}/tracking`).then((data) => {
        if (!active) return;
        const waiting = data?.waiting?.length || 0;
        const boards = data?.boards?.length || 0;
        setWaitingDecisions((old) => (old[id] === waiting ? old : { ...old, [id]: waiting }));
        setTrackingBoards((old) => (old[id] === boards ? old : { ...old, [id]: boards }));
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [projectIds]);

  const loadTodos = useCallback(async () => {
    try {
      const result = await api("/api/todos");
      setTodos(result.todos || []);
      storeView("todos", { todos: result.todos || [], folders: result.folders || [] });
    } catch { /* keep the last known list */ }
  }, []);

  useEffect(() => { loadTodos(); }, [loadTodos]);

  function startDrag(event, project) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const order = projects.map((item) => item.id);
    dragRef.current = { pointerId: event.pointerId, id: project.id, order, initialOrder: [...order] };
    setDraggedProject(project.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const currentIndex = drag.order.indexOf(drag.id);
    if (currentIndex < 0) return;

    for (let i = 0; i < drag.order.length; i++) {
      if (i === currentIndex) continue;
      const cardId = drag.order[i];
      const node = cardRefs.current.get(cardId);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        const midY = rect.top + rect.height / 2;
        if ((i > currentIndex && event.clientY > midY) || (i < currentIndex && event.clientY < midY)) {
          const nextOrder = drag.order.filter((id) => id !== drag.id);
          nextOrder.splice(i, 0, drag.id);
          drag.order = nextOrder;
          onReorder?.(nextOrder, false);
          break;
        }
      }
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const finalOrder = [...drag.order];
    const initialOrder = drag.initialOrder || [];
    dragRef.current = null;
    setDraggedProject("");
    if (finalOrder.join() !== initialOrder.join()) {
      await onReorder?.(finalOrder, true);
    }
  }

  const moduleProps = { onEnvironment: onModuleEnvironment, onRemove: onModuleRemove, onToggle: onModuleToggle, onAction: onModuleAction, onSchedule: onModuleSchedule, onBuild: onModuleBuild, onRefreshBuilds: onModuleBuildRefresh, onRefresh };
  const proposalButton = (module) => <button className="module-proposal" key={module.id} onClick={() => onInstallModule(module.id)} style={{ "--module-accent": module.accent }}><span>{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span><div><strong>{tr("common.add")}{" "}{module.name}</strong><small>{module.executionHost ? `${module.executionHost} · ` : ""}{module.description}</small></div><b>＋</b></button>;
  const moduleGroup = (title, list, pin) => list.length > 0 && <section className="pw-module-group" key={title}><h3>{title}<small>{list.length}</small></h3><div className="project-module-list">{list.map((module) => <ProjectModule key={module.id} module={module} settingsExtra={pin?.(module)} {...moduleProps} />)}</div></section>;
  const shown = projects.filter((project) => !selectedProjectId || project.id === selectedProjectId);

  if (!selectedProjectId) return (
    <div className="page projects-page workspace-index-page">
      <section className="pw-list-head"><h1>{tr("common.projects")}</h1><small>{projects.length} · {tr("projects.agentsTasksModulesProject")}</small></section>
      <div className="pw-grid">
        {shown.map((project) => {
          const agents = sessions.filter((session) => session.projectId === project.id);
          const stats = projectStats({ agents, todos: todos.filter((todo) => todo.projectId === project.id), modules: modules.filter((module) => module.projectId === project.id) });
          const decisions = waitingDecisions[project.id] ?? project.tracking?.waiting ?? 0;
          return (
            <article
              className={`panel project-card pw-card ${draggedProject === project.id ? "dragging" : ""}`}
              key={project.id}
              ref={(node) => { if (node) cardRefs.current.set(project.id, node); else cardRefs.current.delete(project.id); }}
            >
              <button type="button" className="project-drag" onPointerDown={(event) => startDrag(event, project)} onPointerMove={dragOver} onPointerUp={endDrag} onPointerCancel={endDrag} title={tr("projects.dragReorderOrder")} aria-label={tr("common.move", project.name)}>⠿</button>
              <button type="button" className="pw-card-open" onClick={() => onSelectProject?.(project.id)}>
                <span className="pw-card-title"><ProjectIcon project={project} /><strong>{project.name}</strong></span>
                <span className="pw-card-stats">
                  <span className={stats.working ? "live" : ""}><b>{stats.agents}</b> {trPlural(stats.agents, "common.agent2", "common.agents2")}{stats.working > 0 && <> · <i>{stats.working} {tr("common.progress2")}</i></>}</span>
                  <span><b>{stats.modules}</b> {trPlural(stats.modules, "projects.module", "projects.modules")}</span>
                  {/* Open tasks arrive with /api/todos after the first paint: kept last so a longer count moves nothing. */}
                  <span><b>{stats.openTodos}</b> {trPlural(stats.openTodos, "projects.task", "projects.tasks")}</span>
                </span>
                {(decisions > 0 || stats.alerts > 0 || stats.waiting > 0) && <span className="pw-card-alerts">
                  {decisions > 0 && <em>{tr("projects.decide2", decisions)}</em>}
                  {stats.alerts > 0 && <em className="bad">{trCount(stats.alerts, "projects.moduleCheck", "projects.modulesCheck")}</em>}
                  {stats.waiting > 0 && <em>{trCount(stats.waiting, "projects.agentWaiting", "projects.agentsWaiting")}</em>}
                </span>}
              </button>
            </article>
          );
        })}
        {!projects.length && <button className="panel empty-project-card" onClick={onNew}><span>＋</span><strong>{tr("common.createFirstProject")}</strong><small>{tr("projects.nameOnly")}</small></button>}
      </div>
    </div>
  );

  return (
    <div className="page projects-page single-project pw-page">
      {shown.map((project) => {
        const agents = sessions.filter((session) => session.projectId === project.id);
        const ownModules = modules.filter((module) => module.projectId === project.id);
        const ownProposals = moduleProposals.filter((module) => module.projectId === project.id);
        const groups = groupProjectModules(ownModules, ownProposals);
        const projectTodos = todos.filter((todo) => todo.projectId === project.id);
        const stats = projectStats({ agents, todos: projectTodos, modules: ownModules });
        const hasPlanning = ownModules.some((module) => module.hasPlanning);
        const decisions = waitingDecisions[project.id] ?? project.tracking?.waiting ?? 0;
        const savedTab = mobileProjectSections[project.id] || "overview";
        const busyAgents = agents.filter((session) => ["working", "waiting"].includes(session.agentStatus?.state));
        const tabInfo = { overview: [tr("projects.overviewCurlyApostrophe")], agents: [tr("common.agents"), stats.agents], modules: [tr("common.modules"), stats.alerts ? `!${stats.alerts}` : stats.modules], planning: [tr("projects.planning"), decisions || null], budget: [tr("common.budget")], files: [tr("common.files")], ...(project.canEdit !== false ? { vault: [tr("common.vault")] } : {}), chat: [tr("projects.chat")] };
        const layout = layoutDrafts[project.id] || normalizeProjectLayout(project.layout);
        // Hide Planning, Budget, and Modules by default when the project does not use them.
        const used = { modules: ownModules.length + ownProposals.length > 0, planning: hasPlanning || decisions > 0 || (trackingBoards[project.id] ?? project.tracking?.boards ?? 0) > 0, budget: (project.budget?.items || []).length > 0 };
        const shownTab = (id) => tabShown(layout, id, used[id]);
        const activeTab = (tabModuleId(savedTab) && !ownModules.some((module) => module.id === tabModuleId(savedTab))) || !shownTab(savedTab) ? "overview" : savedTab;
        // Organizing is a mode of its own: no tab is current and the editor takes the panel's place.
        const tab = organizing === project.id ? "" : activeTab;
        const tabLabels = Object.fromEntries(Object.entries(tabInfo).map(([id, [label]]) => [id, label]));
        const moduleOf = (id) => ownModules.find((module) => module.id === tabModuleId(id));
        const tabs = layout.order.filter((id) => (tabInfo[id] && shownTab(id)) || moduleOf(id)).map((id) => tabInfo[id] ? [id, ...tabInfo[id]] : [id, moduleOf(id).name, null, true]);
        const pinSelect = (module) => <ModuleTabToggle layout={layout} moduleId={module.id} onChange={(next) => saveLayout(project.id, next)} />;
        const tabModule = moduleOf(tab);
        return (
          <article className="project-card pw-workspace" key={project.id}>
            <header className="pw-head">
              <ProjectIcon project={project} />
              <span className="pw-head-title"><strong>{project.name}{project.canEdit === false ? <b className="shared-chip" title={tr("projects.projectShared", project.owner?.name || "autre profil")}>⇄ {project.owner?.name || tr("common.shared3")}</b> : null}</strong><small>{project.rootPath || tr("projects.agentSpecificFolders")}</small></span>
              <span className="pw-head-actions">
                <button type="button" className="ghost" onClick={onShowAllProjects}>{tr("projects.allProjects")}</button>
                <button type="button" className="ghost mobile-project-switch" onClick={() => window.dispatchEvent(new Event("noyau:choose-project"))}>{tr("common.switchProject")}</button>
                <button type="button" className="ghost pw-head-tool" onClick={() => onOpenMap?.(project.id, "room")}><AppIcon name="people" size={14}/>{tr("common.exchanges")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" onClick={() => onOpenMap?.(project.id)}><AppIcon name="map" size={14}/>{tr("common.map")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" title={tr("common.editorSshClone")} onClick={() => setRemoteProject(project.id)}><AppIcon name="external" size={14}/>{tr("common.work")}</button>
                {project.canEdit !== false && <button type="button" className={`ghost pw-head-tool pw-head-desk pw-share${project.shared ? " is-shared" : ""}`} aria-label={tr("projects.shareProject2", project.name)} title={project.shared ? tr("projects.projectSharedOtherUsers") : tr("projects.shareProject")} onClick={() => setShareProject(project)}><AppIcon name={project.shared ? "people" : "share"} size={14}/>{project.shared ? tr("common.shared") : tr("common.share")}</button>}
                {project.canEdit !== false && <button type="button" className="ghost pw-head-desk" onClick={() => onEdit(project.id)}>{tr("common.editVerbEdit")}</button>}
                {/* Delete lives in the menu, never as a bare glyph; on phone the menu also takes Map, Share and Edit. */}
                <button type="button" className={`ghost pw-head-more${project.canEdit === false ? " pw-head-phone" : ""}`} aria-label={tr("common.moreActions")} title={tr("common.moreActions")} aria-haspopup="menu" aria-expanded={headMenu?.projectId === project.id} onClick={(event) => setHeadMenu({ projectId: project.id, anchor: event.currentTarget })}><AppIcon name="more" size={16}/></button>
              </span>
            </header>
            <ProjectTabBar label={tr("projects.sections", project.name)} active={tab}>{tabs.map(([id, label, badge, isModule]) => <button type="button" key={id} className={isModule ? "pw-tab-module" : undefined} aria-pressed={tab === id} onClick={() => { setOrganizing(null); openMobileProjectSection(project.id, id); }}>{label}{badge ? <b className={String(badge).startsWith("!") ? "bad" : ""}>{String(badge).replace("!", "")}</b> : null}</button>)}<button type="button" className="pw-tabs-organize" aria-pressed={organizing === project.id} onClick={() => setOrganizing((current) => current === project.id ? null : project.id)} title={tr("projects.arrangeTabs")} aria-label={tr("projects.arrangeTabs")}><AppIcon name="settings" size={14}/></button></ProjectTabBar>
            {layoutError && <p className="form-error">{layoutError}</p>}
            {organizing === project.id && <ProjectLayoutEditor layout={layout} labels={tabLabels} modules={ownModules} shown={shownTab} onToggleSection={(id, on) => saveLayout(project.id, setTabShown(layout, id, on))} onChange={(next) => saveLayout(project.id, next)} onReset={() => saveLayout(project.id, {})} onClose={() => setOrganizing(null)} />}
            {tabModule && <ProjectTabPanel key={tab}><div className="project-module-list pw-module-tab"><ProjectModule module={tabModule} {...moduleProps} /></div></ProjectTabPanel>}
            {tab === "overview" && <ProjectTabPanel key="overview">
              <div className="pw-tiles">
                <button type="button" onClick={() => openMobileProjectSection(project.id, "agents")}><b>{stats.agents}</b><span>{trPlural(stats.agents, "common.agent2", "common.agents2")}</span><small>{stats.working ? `${stats.working} ${tr("common.progress2")}` : tr("common.idle")}</small></button>
                <button type="button" onClick={() => onOpenTodos?.(project.id)}><b>{stats.openTodos}</b><span>{trPlural(stats.openTodos, "projects.task", "projects.tasks")}</span><small>{tr("common.do2")}</small></button>
                {shownTab("modules") && <button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}><b>{stats.activeModules}/{stats.modules}</b><span>{tr("projects.activeModules")}</span><small className={stats.alerts ? "bad" : ""}>{stats.alerts ? tr("projects.check", stats.alerts) : tr("projects.allGood")}</small></button>}
                {shownTab("budget") && <button type="button" onClick={() => openMobileProjectSection(project.id, "budget")}><b>{projectMonthlyBudget(project).toLocaleString(LOCALE, { maximumFractionDigits: 0 })} €</b><span>{tr("projects.budget")}</span><small>{tr("projects.perMonth")}</small></button>}
                {shownTab("planning") && <button type="button" onClick={() => openMobileProjectSection(project.id, "planning")}><b>{decisions}</b><span>{trPlural(decisions, "projects.decision", "projects.decisions")}</span><small className={decisions ? "warn" : ""}>{decisions ? tr("projects.pendingToTake") : tr("projects.nothingDecide")}</small></button>}
              </div>
              {groups.attention.length > 0 && <section className="pw-now">
                <h3>{tr("common.checkReset")}</h3>
                {groups.attention.map((module) => <button type="button" key={module.id} className="bad" onClick={() => openMobileProjectSection(project.id, "modules")}><i /><span>{module.name}</span><small>{module.setup?.status === "required" ? tr("projects.setupRequired") : tr("common.failedState")}</small></button>)}
              </section>}
              <div className={`pw-overview${shownTab("modules") ? "" : " single"}`}>
                <section className="pw-overview-box">
                  <header><h3>{tr("common.agents")}</h3>{project.access !== "read" && <span className="pw-overview-actions"><button type="button" onClick={() => setTeamProject(project)}><AppIcon name="people" size={13}/>{tr("common.team")}</button><button type="button" onClick={() => onNewAgent?.(project.id)}><AppIcon name="plus" size={13}/>{tr("common.agent")}</button></span>}</header>
                  <div className="pw-overview-agents">
                    {renderTeamGroups([...busyAgents, ...agents.filter((session) => !busyAgents.includes(session))], (session) => <button type="button" key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span>{session.favorite && <i className="favorite-star">★</i>}{session.name}</span><small><i className={`agent-state-dot ${session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available"}`} />{tr(session.agentStatus?.label || "Available")}</small></button>)}
                    {!agents.length && <p className="project-empty">{tr("projects.noAttachedAgent")}</p>}
                  </div>
                </section>
                {shownTab("modules") && <section className="pw-overview-box">
                  <header><h3>{tr("common.modules")}</h3><button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}>{ownModules.length ? tr("common.seeAll") : tr("projects.addModule")}</button></header>
                  <div className="pw-overview-modules">
                    {ownModules.map((module) => <button type="button" key={module.id} onClick={() => openMobileProjectSection(project.id, "modules")}><i className={`module-card-dot ${module.state || (module.setup?.status === "required" ? "failed" : "ready")}`} /><span>{module.name}</span><small>{module.environment === "production" ? { active: tr("common.active"), inactive: tr("common.stopped"), failed: tr("common.failedState") }[module.state] || "" : tr("common.tool")}</small></button>)}
                    {!ownModules.length && <p className="project-empty">{tr("projects.noModuleInstalledProject")}</p>}
                  </div>
                </section>}
              </div>
              <ProjectTeams project={project} api={api} />
            </ProjectTabPanel>}
            {tab === "agents" && <ProjectTabPanel key="agents"><div className="project-agents">
              {renderTeamGroups(agents, (session) => <button key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span><strong>{session.favorite && <i className="favorite-star">★</i>}{session.name}</strong><small><i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} /> {assistantMeta[session.assistant]?.label} · {tr(session.agentStatus?.label || "Available")}</small></span><b>›</b></button>)}
              {!agents.length && <span className="project-empty">{tr("projects.noAttachedAgent")}</span>}
            </div><div className="pw-secondary"><ProjectReporting project={project} agents={agents} todos={projectTodos} onRefresh={onRefresh} /></div></ProjectTabPanel>}
            {tab === "modules" && <ProjectTabPanel key="modules">
              {moduleGroup(tr("common.checkReset"), groups.attention, pinSelect)}
              {moduleGroup(tr("common.production"), groups.production, pinSelect)}
              {moduleGroup(tr("projects.tools"), groups.tools, pinSelect)}
              {groups.proposals.length > 0 && <section className="pw-module-group"><h3>{tr("projects.add")}</h3><div className="project-module-list">{groups.proposals.map(proposalButton)}</div></section>}
              {!ownModules.length && !ownProposals.length && <div className="pw-section-empty"><strong>{tr("projects.noModulesProject")}</strong><p>{tr("projects.moduleDescribesServiceProjectSite")}</p></div>}
            </ProjectTabPanel>}
            {tab === "planning" && <ProjectTabPanel key="planning"><React.Suspense fallback={<LazyViewLoading />}><ProjectTracking project={project} api={api} onOpenAgent={onOpenAgent} storageKey={profileCacheKey(`planification-open-${project.id}`)} publications={hasPlanning ? <ProjectPlanning project={project} nested /> : null} /></React.Suspense></ProjectTabPanel>}
            {tab === "budget" && <ProjectTabPanel key="budget"><ProjectBudgetSection project={project} onRefresh={onRefresh} /></ProjectTabPanel>}
            {tab === "files" && <ProjectTabPanel key="files"><ProjectFilesSection project={project} agents={agents} onOpenAgent={onOpenAgent} startOpen /></ProjectTabPanel>}
            {tab === "vault" && <ProjectTabPanel key="vault"><React.Suspense fallback={<LazyViewLoading />}><VaultView api={api} project={project} /></React.Suspense></ProjectTabPanel>}
            {tab === "chat" && <ProjectTabPanel key="chat"><ProjectChat project={project} api={api} /></ProjectTabPanel>}
          </article>
        );
      })}
      {headMenu && (() => {
        const project = projects.find((item) => item.id === headMenu.projectId);
        if (!project) return null;
        const editable = project.canEdit !== false;
        const groups = [
          { id: "tools", items: [
            { id: "map", icon: "map", label: tr("common.map"), phoneOnly: true, onSelect: () => onOpenMap?.(project.id) },
            { id: "remote", icon: "external", label: tr("common.work"), detail: tr("common.editorSshClone"), phoneOnly: true, onSelect: () => setRemoteProject(project.id) },
            editable && { id: "share", icon: project.shared ? "people" : "share", label: project.shared ? tr("common.shared") : tr("common.share"), detail: project.shared ? tr("projects.projectSharedOtherUsers") : null, phoneOnly: true, onSelect: () => setShareProject(project) },
            editable && { id: "edit", icon: "edit", label: tr("common.editVerbEdit"), phoneOnly: true, onSelect: () => onEdit(project.id) },
          ] },
          { id: "danger", items: [editable && { id: "delete", icon: "trash", label: tr("projects.deleteProject"), tone: "danger", onSelect: () => onDelete(project) }] },
        ];
        return <ThreadMenu open anchor={headMenu.anchor} onClose={() => setHeadMenu(null)} label={tr("projects.projectActions", project.name)} title={project.name} subtitle={project.rootPath || null} groups={groups} />;
      })()}
      {teamProject && <TeamLaunchDialog renderProjectIcon={(project) => <ProjectIcon project={project} small />} project={teamProject} api={api} onClose={() => setTeamProject(null)} onCreated={() => onRefresh?.()} />}
      {projectShareDialog}
      {remoteProject && <RemoteAccessDialog api={api} kind="project" id={remoteProject} onClose={() => setRemoteProject(null)} />}
    </div>
  );
}

// A tab shows one section at a time, so its accordion has nothing left to hide.
function ProjectTabPanel({ children }) {
  const node = useRef(null);
  useLayoutEffect(() => { node.current?.querySelectorAll(":scope > details").forEach((detail) => { detail.open = true; }); });
  return <div className="pw-panel" ref={node}>{children}</div>;
}
