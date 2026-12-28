// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./workspace-navigation.css";
import "./mobile/mobile.css";
import { AppIcon } from "./app-icon.jsx";
import { useComputer } from "./screen-control/setup-store.js";
import { tr, trCount } from "./i18n.js";
import { useModules } from "./app-modules.js";
import { ATTENTION_STATES, sessionState } from "./shell/relative-time.js";
import { PhoneMenuStatus } from "./shell/use-sidebar-status.jsx";
import { BottomSheet } from "./mobile/bottom-sheet.jsx";
import { NewSheet } from "./mobile/new-sheet.jsx";
import { openHelp } from "./guide/help-center.jsx";
import { PREPARE_EVENT } from "./guide/guide-logic.js";
import { ThreadList } from "./mobile/thread-list.jsx";
import { NO_PROJECT } from "./mobile/thread-groups.js";
import { installViewportVars, subscribeKeyboard } from "./mobile/viewport.js";
import { backStack, listenBack } from "./mobile/back-stack.js";
import { installEdgeSwipe } from "./mobile/edge-swipe.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { PluginGlyph, usePluginNav } from "./plugins/views.jsx";
import { useUpdateAvailability } from "./admin/update-store.js";
import { SpaceScreen, SpaceGlyph, NyMark } from "./mobile/space-screen.jsx";
import { peakQuotaUsed, readLateTiles, readPins, togglePin, visiblePins, writeLateTiles, writePins, LATE_TILES_KEY, PIN_KEY } from "./mobile/nav-pins.js";
import { requestProjectSection } from "./mobile/project-section.js";
import { openAdminSection, openSettingsSection } from "./shell/settings-sections.jsx";
import "./threads/threads.css";

// Phone: < 760 px. Above that, the desktop shell (sidebar) takes over.
export const PHONE_QUERY = "(max-width: 759px)";

function usePhone() {
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined;
    const query = matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    query.addEventListener?.("change", update);
    update();
    return () => query.removeEventListener?.("change", update);
  }, []);
  return phone;
}

function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => { installViewportVars(); return subscribeKeyboard((state) => setOpen(state.open)); }, []);
  return open;
}

const SCREENS = ["threads", "space"];

export function WorkspaceNavigation({ missionQuestions = 0, playbookLeft = 0, api, isAdmin = false, interactions = {}, projects = [], sessions = [], activeId, lastAgentId, view, projectId, onCloseProject, onAgent, onView, onProject, onNewAgent, onLogout, onCloseThread, onUsage, projectIcon, agentIcon, quotas = null, todoUnread = 0, shareCount = 0, profileCount = 1, profileId = "", onWarmSettings }) {
  const isComputerMissing = Boolean(useComputer()?.need);
  const modules = useModules();
  const pluginNav = usePluginNav("more");
  const update = useUpdateAvailability();
  const updateDot = isAdmin && (update.available || update.plugins > 0);
  const phone = usePhone();
  const keyboard = useKeyboardOpen();
  const [screen, setScreen] = useState("");
  const [sheet, setSheet] = useState("");
  const [listProject, setListProject] = useState("");
  // "Files" from Space: the project sheet then opens the chosen project on its files.
  const [projectIntent, setProjectIntent] = useState("");
  const pinKey = profileId ? `${PIN_KEY}:${profileId}` : PIN_KEY;
  // Until rights, plugins and projects land, the tiles seen last time hold their place (no grid jump, no pin vanishing).
  const lateKey = profileId ? `${LATE_TILES_KEY}:${profileId}` : LATE_TILES_KEY;
  const [lateCache, setLateCache] = useState(() => ({ key: lateKey, ids: readLateTiles(undefined, lateKey) }));
  const [warming, setWarming] = useState(true);
  useEffect(() => { const timer = setTimeout(() => setWarming(false), 4000); return () => clearTimeout(timer); }, []);
  if (lateCache.key !== lateKey) setLateCache({ key: lateKey, ids: readLateTiles(undefined, lateKey) });
  const [pins, setPins] = useState(() => readPins(undefined, pinKey));
  useEffect(() => setPins(readPins(undefined, pinKey)), [pinKey]);
  const [pinToast, setPinToast] = useState(null);
  useEffect(() => { if (!pinToast) return undefined; const timer = setTimeout(() => setPinToast(null), 5000); return () => clearTimeout(timer); }, [pinToast]);
  const [scheduledCount, setScheduledCount] = useState(null);
  const returnTo = useRef("");
  const directProject = useRef(false);

  const attention = useMemo(() => sessions.filter((item) => ATTENTION_STATES.includes(sessionState(item))).length, [sessions]);
  const closeSheet = useCallback(() => setSheet(""), []);
  // Agents opened from Espace: back shows Espace again.
  const screenFrom = useRef("");
  const closeScreen = useCallback(() => setScreen((current) => { const from = current === "threads" ? screenFrom.current : ""; screenFrom.current = ""; return from; }), []);
  // Agent search opened from a thread: "Cancel" returns to that thread.
  const [fromThread, setFromThread] = useState(false);
  useEffect(() => { if (screen !== "threads") setFromThread(false); }, [screen]);
  const openThreads = useCallback((project = "") => { setSheet(""); setListProject(project); setScreen((current) => { screenFrom.current = current === "space" ? "space" : ""; return "threads"; }); }, []);
  // Opened from Espace (tile, Menu sheet, gear): back returns to Espace, not to Home.
  const origin = useRef("");
  const leaving = () => { origin.current = screen === "space" ? "space" : ""; };
  const goView = (name) => { leaving(); setSheet(""); setScreen(""); returnTo.current = ""; onView(name); };
  const backToOrigin = useCallback(() => {
    const from = origin.current;
    origin.current = "";
    onView("dashboard");
    if (from) setScreen(from);
  }, [onView]);
  const openThread = (id) => { returnTo.current = screen === "threads" ? "threads" : ""; setScreen(""); setSheet(""); onAgent(id); };

  // Back from a thread opened from the list: you land on the list again, like in a messaging app.
  const previousActive = useRef(activeId);
  useEffect(() => {
    if (previousActive.current && !activeId && returnTo.current === "threads") setScreen("threads");
    if (!activeId) returnTo.current = "";
    previousActive.current = activeId;
  }, [activeId]);
  useEffect(() => { if (activeId) setScreen(""); }, [activeId]);
  // The Agents screen covers the page: it leaves the tab order and the screen reader while it is open.
  useEffect(() => {
    const content = phone && SCREENS.includes(screen) ? document.querySelector("main.content") : null;
    if (!content) return undefined;
    content.inert = true;
    return () => { content.inert = false; };
  }, [phone, screen]);

  // Back (browser, Android, iOS swipe) at every width: view → project → thread, most recent to oldest;
  // it never leaves Noyau while one of these layers is open.
  useEffect(() => { if (view === "dashboard") origin.current = ""; }, [view]);
  useEffect(() => { if (!projectId) directProject.current = false; }, [projectId]);
  useBackLayer(view !== "dashboard", backToOrigin);
  // A project opened straight from Espace (Fichiers tile) goes back to Espace, not to the project list.
  useBackLayer(view === "projects" && Boolean(projectId), () => (origin.current && directProject.current ? backToOrigin() : onCloseProject?.()));
  useBackLayer(phone && Boolean(sheet), closeSheet);
  useBackLayer(phone && SCREENS.includes(screen), closeScreen);
  useBackLayer(Boolean(activeId), () => onCloseThread?.());

  // Android back button: open layer, otherwise home, otherwise the app goes to the background.
  useEffect(() => {
    const stack = backStack();
    stack.setFallback(() => { if (view !== "dashboard") { onView("dashboard"); return true; } return false; });
    const stopListening = listenBack();
    let remove = null; let stopped = false;
    if (globalThis.Capacitor?.isNativePlatform?.()) {
      // A cleanup that runs before the listener is attached must still remove it, or each view change adds one more.
      import("@capacitor/app").then(({ App }) => App.addListener("backButton", () => { if (!stack.back()) App.minimizeApp?.(); })).then((handle) => { if (stopped) handle?.remove?.(); else remove = handle; }).catch(() => {});
    }
    // Native iOS: no back button or history, back goes through the swipe from the left edge.
    const removeEdge = globalThis.Capacitor?.getPlatform?.() === "ios" ? installEdgeSwipe(() => stack.back()) : null;
    return () => { stopped = true; stopListening(); remove?.remove?.(); removeEdge?.(); };
  }, [phone, view, onView]);

  useEffect(() => {
    const chooseAgent = () => { openThreads(); setFromThread(true); setTimeout(() => document.querySelector(".ny-m-search input")?.focus(), 60); };
    const chooseProject = () => { setScreen(""); setSheet("projects"); };
    // Guided tour: phone screens and sheets must not hide the highlighted element.
    const prepare = () => { setScreen(""); setSheet(""); };
    // A settings section opened straight from outside (Scheduled tile): its back leaves the view.
    const viewBack = () => backToOrigin();
    // Phone home: its menu and "+" buttons open the bar's sheets, "See all" the thread list.
    const mobileMenu = (event) => { setScreen(""); setSheet(event.detail?.sheet === "new" && onNewAgent ? "new" : "more"); };
    const mobileThreads = () => openThreads();
    // "Manage skills" from the Agents list or Espace: the screen covers the skills page, so close it and come back to it.
    // From a thread opened from the list, leaving the thread must not bring the list back over the skills page.
    const openSkills = () => {
      const fromList = returnTo.current === "threads";
      returnTo.current = "";
      setSheet("");
      setScreen((current) => { origin.current = SCREENS.includes(current) ? current : fromList ? "threads" : ""; return ""; });
    };
    const events = [["noyau:view-back", viewBack], ["noyau:open-skills", openSkills], [PREPARE_EVENT, prepare], ["noyau:choose-agent", chooseAgent], ["noyau:choose-project", chooseProject], ["noyau:mobile-menu", mobileMenu], ["noyau:mobile-threads", mobileThreads]];
    for (const [name, handler] of events) window.addEventListener(name, handler);
    return () => { for (const [name, handler] of events) window.removeEventListener(name, handler); };
  }, [openThreads, backToOrigin, onNewAgent]);

  useEffect(() => { document.documentElement.classList.toggle("ny-phone-screen", phone && Boolean(screen)); }, [phone, screen]);
  // Espace and Menu lead to the settings: fetch them now so they open without a loading frame.
  useEffect(() => { if (phone && (screen === "space" || sheet === "more")) onWarmSettings?.(); }, [phone, screen, sheet]);
  // Live counter of the Scheduled tile, read each time the Space view opens.
  useEffect(() => {
    if (!phone || screen !== "space" || !api) return undefined;
    let live = true;
    api("/api/automations").then((value) => { if (live) setScheduledCount((value?.tasks || []).filter((task) => task.enabled !== false && !task.paused).length); }).catch(() => {});
    return () => { live = false; };
  }, [phone, screen, api]);
  useEffect(() => () => document.documentElement.classList.remove("ny-phone-screen"), []);

  const liveLate = [projects.length > 0 && "files", (pluginNav.length > 0 || isAdmin) && "plugins", isAdmin && "admin"].filter(Boolean).join(",");
  useEffect(() => {
    // While warming only add (data still arriving); once settled, the live set replaces the memory.
    const ids = liveLate ? liveLate.split(",") : [];
    if (warming && ids.every((id) => lateCache.ids.includes(id))) return;
    writeLateTiles(warming ? [...new Set([...lateCache.ids, ...ids])] : ids, undefined, lateKey);
  }, [liveLate, warming, lateKey]);

  if (!phone) return null;

  const here = (name) => !activeId && !screen && view === name ? "page" : undefined;
  const contextProject = () => {
    const agent = sessions.find((item) => item.id === (activeId || lastAgentId));
    if (view === "projects" && projectId) return projectId;
    if (agent?.projectId && projects.some((item) => item.id === agent.projectId)) return agent.projectId;
    return projects.length === 1 ? projects[0].id : "";
  };
  const openFiles = () => {
    const id = contextProject();
    if (id) { leaving(); directProject.current = true; requestProjectSection(id, "files"); setScreen(""); setSheet(""); onProject(id); return; }
    setProjectIntent("files"); setSheet("projects");
  };
  const openProject = (id) => {
    if (projectIntent) requestProjectSection(id, projectIntent);
    leaving(); directProject.current = Boolean(projectIntent);
    setProjectIntent(""); setSheet(""); setScreen(""); onProject(id);
  };
  const busy = sessions.filter((item) => ["working", ...ATTENTION_STATES].includes(sessionState(item))).length;
  const quotaPeak = peakQuotaUsed(quotas);
  const late = (id, live) => live || (warming && lateCache.ids.includes(id));
  const tiles = [
    modules.projects !== false && { id: "projects", label: tr("common.projects"), count: projects.length || null, view: "projects", onOpen: () => goView("projects") },
    { id: "agents", label: tr("common.agents"), count: busy ? tr(busy === 1 ? "{0} active" : "native.activePlural", busy) : null, onOpen: () => openThreads(), keywords: [tr("common.threads")] },
    modules.todos !== false && { id: "todos", label: tr("common.tasks"), count: todoUnread || null, view: "todos", onOpen: () => goView("todos") },
    { id: "missions", label: tr("missions.title"), count: missionQuestions || null, waiting: missionQuestions > 0, view: "missions", onOpen: () => goView("missions") },
    { id: "multichat", label: tr("multichat.title"), view: "multichat", glyph: <AppIcon name="grid" size={20} />, onOpen: () => goView("multichat") },
    modules.notes !== false && { id: "notes", label: tr("common.notes"), view: "notes", onOpen: () => goView("notes") },
    modules.projects !== false && late("files", projects.length > 0) && { id: "files", label: tr("common.files"), onOpen: openFiles },
    { id: "scheduled", label: tr("workspace.scheduled"), count: scheduledCount || null, keywords: [tr("common.automations")], onOpen: () => { openSettingsSection("automations"); goView("settings"); } },
    late("plugins", pluginNav.length > 0 || isAdmin) && { id: "plugins", label: tr("common.plugins"), count: pluginNav.length || null, onOpen: () => { setSheet("plugins"); } },
    (profileCount > 1 || shareCount > 0) && { id: "shared", label: tr("common.shares"), count: shareCount || null, view: "shared", onOpen: () => goView("shared") },
    onUsage && { id: "quotas", label: tr("common.quotas"), count: quotaPeak == null ? null : `${quotaPeak} %`, onOpen: () => { setSheet(""); onUsage(); } },
    late("admin", isAdmin) && { id: "admin", label: tr("common.administration"), view: "admin", dot: updateDot, onOpen: () => goView("admin") },
  ].filter(Boolean);
  const entries = [
    { id: "playbooks", label: tr("common.playbooks"), count: playbookLeft || null, glyph: <SpaceGlyph name="playbooks" />, onOpen: () => goView("playbooks") },
    { id: "plans", label: tr("plans.navLabel"), glyph: <AppIcon name="list" size={18} />, onOpen: () => goView("plans") },
    { id: "skills", label: tr("common.skills"), glyph: <SpaceGlyph name="skills" />, onOpen: () => goView("skills") },
    { id: "settings", label: tr("common.settings"), dot: isComputerMissing, glyph: <AppIcon name="settings" size={18} />, onOpen: () => goView("settings") },
    { id: "help", label: tr("common.helpGettingStarted"), glyph: <AppIcon name="help" size={18} />, onOpen: () => { setScreen(""); openHelp(); } },
    ...pluginNav.map((item) => ({ id: item.id, label: item.title, keywords: [tr("common.plugins")], glyph: <PluginGlyph plugin={item.plugin} size={18} />, onOpen: () => goView(item.id) })),
  ];
  const pinned = visiblePins(pins, tiles).map((id) => tiles.find((tile) => tile.id === id));
  const pinTile = (tile) => {
    const next = togglePin(pins, tile.id);
    const previous = pins;
    setPins(next); writePins(next, undefined, pinKey);
    setPinToast({ key: Date.now(), label: tile.label, on: next.includes(tile.id), undo: () => { setPins(previous); writePins(previous, undefined, pinKey); setPinToast(null); } });
  };

  const tabs = [
    { id: "home", label: tr("common.home"), current: here("dashboard"), onClick: () => goView("dashboard"), glyph: <SpaceGlyph name="home" /> },
    { id: "threads", label: attention ? tr("workspace.agentsHandle", attention) : tr("common.agents"), current: screen === "threads" ? "page" : undefined, onClick: () => (screen === "threads" ? setScreen("") : openThreads()), glyph: <NyMark />, dot: attention > 0 },
    ...pinned.map((tile) => ({ id: `pin-${tile.id}`, pin: tile.id, label: tile.label, dot: tile.waiting, current: tile.view ? here(tile.view) : undefined, onClick: tile.onOpen, glyph: <SpaceGlyph name={tile.id} /> })),
    { id: "space", label: !updateDot ? tr("common.space") : update.available ? tr("workspace.spaceNoyauAvailable", update.version) : tr("workspace.spacePluginUpdates"), current: screen === "space" ? "page" : undefined, onClick: () => { setSheet(""); setScreen(screen === "space" ? "" : "space"); }, glyph: <SpaceGlyph name="space" />, update: updateDot },
  ];
  const looseCount = sessions.filter((item) => !projects.some((project) => project.id === item.projectId)).length;
  const row = (key, icon, title, hint, onClick, extra = {}) => <button type="button" className="ny-sheet-row" key={key} onClick={onClick} {...extra}>
    <span className="ny-sheet-row-icon">{icon}</span><span className="ny-sheet-row-text"><b>{title}</b>{hint && <small>{hint}</small>}</span>
    <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
  </button>;

  return <>
    {screen === "threads" && <ThreadList sessions={sessions} projects={projects} activeId={activeId || lastAgentId} onOpen={openThread} onNew={onNewAgent ? () => { setScreen(""); onNewAgent(); } : null} agentIcon={agentIcon} initialProject={listProject} interactions={interactions} onCancel={fromThread ? closeScreen : null} />}
    {screen === "space" && <SpaceScreen tiles={tiles} entries={entries} pins={pins} onPin={pinTile} onMenu={() => setSheet("more")} onSettings={() => goView("settings")} />}
    <nav className={`workspace-dock ny-dock ny-pill-bar ${keyboard ? "keyboard-hidden" : ""} ${activeId && !screen ? "in-thread" : ""}`} aria-label={tr("workspace.mainNavigation")} data-count={tabs.length}>
      {tabs.map((tab) => <button type="button" key={tab.id} data-tab={tab.id} data-pin={tab.pin} data-tour={tab.id === "space" ? "more" : undefined} aria-label={tab.label} aria-current={tab.current} onClick={tab.onClick}>
        {tab.glyph}{tab.dot && <i className="ny-pill-dot" aria-hidden="true" />}{tab.update && !tab.dot && <i className="ny-pill-dot update" aria-hidden="true" />}
      </button>)}
    </nav>
    {pinToast && <div className="ny-undo-toast ny-pin-toast" role="status" aria-live="polite" key={pinToast.key}>
      <SpaceGlyph name="pin" /><span>{pinToast.on ? tr("workspace.pinnedBar", pinToast.label) : tr("workspace.removedBar", pinToast.label)}</span>
      <button type="button" onClick={pinToast.undo}>{tr("common.cancel")}</button>
    </div>}
    <BottomSheet open={sheet === "projects"} onClose={() => { setProjectIntent(""); closeSheet(); }} title={projectIntent === "files" ? tr("workspace.filesWhichProject") : tr("common.projects")}>
      <div className="ny-sheet-list">
        {projects.map((project) => { const count = sessions.filter((item) => item.projectId === project.id).length; return row(project.id, projectIcon ? projectIcon(project) : project.name?.slice(0, 1), project.name, tr(count === 1 ? "{0} thread" : "{0} threads", count), () => openProject(project.id)); })}
        {looseCount > 0 && !projectIntent && row("loose", <AppIcon name="terminal" size={18} />, tr("common.noProject"), tr(looseCount === 1 ? "{0} thread" : "{0} threads", looseCount), () => openThreads(NO_PROJECT))}
        {!projects.length && <p className="ny-m-empty">{tr("workspace.noProjectsAvailable")}</p>}
      </div>
      {!projectIntent && <button type="button" className="ny-sheet-secondary" onClick={() => goView("projects")}>{tr("workspace.allProjectsFiles")}</button>}
    </BottomSheet>
    <BottomSheet open={sheet === "more"} onClose={closeSheet} title={tr("common.menu")}>
      {sheet === "more" && <PhoneMenuStatus api={api} sessions={sessions} activeId={activeId} onOpen={openThread} />}
      <div className="ny-sheet-list">
        {onNewAgent && <button type="button" className="ny-sheet-row" onClick={() => setSheet("new")}><span className="ny-sheet-row-icon accent"><AppIcon name="plus" size={18} /></span><span className="ny-sheet-row-text"><b>{tr("common.new")}</b><small>{tr("workspace.agentTeamPlaybookTask")}</small></span><svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>}
        {row("missions", <SpaceGlyph name="missions" />, tr("missions.title"), missionQuestions ? trCount(missionQuestions, "missions.questionsBadgeOne", "missions.questionsBadgeMany") : null, () => goView("missions"), { "aria-current": here("missions") })}
        {row("playbooks", <SpaceGlyph name="playbooks" />, tr("common.playbooks"), playbookLeft ? tr("playbooks.toDoCount", playbookLeft) : null, () => goView("playbooks"), { "aria-current": here("playbooks") })}
        {row("plans", <AppIcon name="list" size={18} />, tr("plans.navLabel"), null, () => goView("plans"), { "aria-current": here("plans") })}
        {row("skills", <SpaceGlyph name="skills" />, tr("common.skills"), null, () => goView("skills"), { "aria-current": here("skills") })}
        {row("settings", <AppIcon name="settings" size={18} />, tr("common.settings"), null, () => goView("settings"), { "aria-current": here("settings") })}
        {row("help", <AppIcon name="help" size={18} />, tr("common.helpGettingStarted"), null, () => { setSheet(""); openHelp(); }, { "data-tour": "help" })}
      </div>
      {onLogout && <button type="button" className="ny-sheet-secondary danger" onClick={() => { setSheet(""); onLogout(); }}>{tr("common.signOut")}</button>}
    </BottomSheet>
    <BottomSheet open={sheet === "plugins"} onClose={closeSheet} title={tr("common.plugins")}>
      <div className="ny-sheet-list">
        {pluginNav.map((item) => row(item.id, <PluginGlyph plugin={item.plugin} size={18} />, item.title, null, () => goView(item.id), { "aria-current": here(item.id) }))}
        {!pluginNav.length && <p className="ny-m-empty">{tr("workspace.noPluginAddsPage")}</p>}
      </div>
      {isAdmin && <button type="button" className="ny-sheet-secondary" onClick={() => { openAdminSection("modules"); goView("admin"); }}>{tr("workspace.managePlugins")}</button>}
    </BottomSheet>
    <NewSheet open={sheet === "new"} onClose={closeSheet} onPick={(kind) => { setSheet(""); setScreen(""); if (kind === "agent") onNewAgent?.(); else window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind } })); }} />
  </>;
}
