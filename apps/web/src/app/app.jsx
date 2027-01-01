// SPDX-License-Identifier: AGPL-3.0-only
import { HoverTipHost } from "../ui/hover-tip.jsx";
import { followServerGroup } from "../group-follow.js";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { registerNativeOfflineShell } from "../native-offline-shell.js";
import { ThreadsHost } from "../threads/threads-host.jsx";
import { openSettingsSection, openAdminSection } from "../shell/settings-sections.jsx";
import { WorkspaceNavigation } from "../workspace-navigation.jsx";
import { RemoteControlHost } from "../remote-control/remote-control-host.jsx";
import { AppIcon } from "../app-icon.jsx";
import { NewTaskDialog } from "../new-menu.jsx";
import { requestCreate } from "../create-intents.js";
import { CommandPalette } from "../command-palette.jsx";
import { GuideHost } from "../guide/help-center.jsx";
import { startTour } from "../guide/tour.jsx";
import { NotificationToasts } from "../notification-toasts.jsx";
import { publishQuotaState } from "../quota-store.js";
import { DialogHost, noyauAlert } from "../dialog-host.jsx";
import { isNative, nativeServer, forgetNativeSession, nativeNetworkStatus, openWireGuard, nativeWireGuardConfigured, wireGuardOpensStore } from "../native-mobile.js";
import { networkLabel } from "../native-connection.js";
import { clearNativeNavigation } from "../native-navigation-state.js";
import { NativeAppPrompts } from "../native-app-prompts.jsx";
import { OPEN_NOYAU_HOME_EVENT } from "../noyau-home-offer.js";
import { STORE_APP } from "../native-app-store.js";
import { nativeDemoActive, stopNativeDemo } from "../native-store.js";
import { NativeDemoBar } from "../mobile/native-demo-bar.jsx";
import { disableBiometric } from "../native-biometric.js";
import { loginNavigation } from "../login-navigation.js";
import { OfflineHome, OfflineBar } from "../offline/offline-home.jsx";
import { groceriesStorageKey, latestSync, pendingChanges, todosSummary } from "../offline/offline-data.js";
import { allTexts, englishReady, tr } from "../i18n.js";
import { ServerLostBanner } from "./server-lost-banner.jsx";
import { useModules, setModules as setFeatureModules, setAllowedWidgets, useAllowedWidgets } from "../app-modules.js";
import { effectiveHomeWidgets } from "../../../../packages/shared/home-widgets.js";
import { ShareHost } from "../share-host.jsx";
import { PhoneApproval } from "../phone-approval.jsx";
import { DeviceApproval } from "../device-approval.jsx";
import { openScreenPane } from "../screen-control/screen-steps.js";
import { isPluginView, offlinePluginViews, PluginGlyph, ReinstallBanner, PluginViews, pluginViewTitle, purgePluginCaches, refreshPluginContributions, usePluginContributions } from "../plugins/views.jsx";
import { SettingsView } from "../views/settings-view-lazy.js";
import { NativeDownloads, NativeServerSetup, TeamLaunchDialog, WorkflowsModal, NotesView, MultichatView, AdminPanel, AgentMapView, SharedView, SkillsManagerView, PlaybooksView, PlansView, SetupGuide, MissionsView, TodosView, ProjectsView, ProjectModal, NewSessionModal, EditSessionModal, TerminalView, ScreenControlBanner, CommentActionBanner } from "./lazy-views.jsx";
import { TOUCH_MODE } from "./preferences.js";
import { cachedView, cachedAt, notesCache } from "./view-cache.js";
import { PROFILE_KEY, activeProfileId, SIGNED_IN_KEY, profileCacheKey, deviceId, isAdminProfile } from "./profile.js";
import { offline, api, setNativeOffline } from "./api.js";
import { appPath, hardReset, reloadLatest } from "./client-reload.js";
import { Boot, LazyViewLoading } from "./boot-screens.jsx";
import { authServerHost, Login } from "./auth-screens.jsx";
import { ProjectFilesSection } from "./project-files-section.jsx";
import { CloseAgentHost } from "./close-agent.jsx";
import { AgentIcon, ProjectIcon } from "./project-icons.jsx";
import { engineCardStatus } from "./quotas.js";
import { Dashboard } from "./dashboard.jsx";
import { sortAgents } from "./agent-list.jsx";
import { UpdateAvailabilityWatch, Sidebar, Header, TouchSystemBar } from "./shell.jsx";
import { ViewScrollReset, ViewBoundary } from "./view-boundary.jsx";
import { VoiceAnswerCard, VoiceConfirmCard, VoiceOverlay } from "./voice-overlay.jsx";
import { knownProjectId } from "./project-address.js";
import { sessionByAnyId } from "./session-identity.js";
import { showProjectTasks } from "./voice-project-tasks.js";
import { createAgentActions } from "./agent-actions.js";
import { createModuleActions } from "./module-actions.js";
import { useAgentSort } from "./hooks/use-agent-sort.js";
import { useAppData, useNativeLiveWidgetSync } from "./hooks/use-app-data.js";
import { useMissionQuestions, usePlaybookAttention, useShareCount, useTodoUnread } from "./hooks/use-badge-counts.js";
import { useBootAuth } from "./hooks/use-boot-auth.js";
import { useClientUpdates, useBundledHomeReturn } from "./hooks/use-client-updates.js";
import { usePhysicalKeyboardDetection, useUsageRequest } from "./hooks/use-keyboard.js";
import { useConversationLinks } from "./hooks/use-conversation-links.js";
import { useNavigation } from "./hooks/use-navigation.js";
import { useNotifications } from "./hooks/use-notifications.js";
import { useReconnect } from "./hooks/use-reconnect.js";
import { useServiceWorker } from "./hooks/use-service-worker.js";
import { useSystemPower } from "./hooks/use-system-power.js";
import { useVoice } from "./hooks/use-voice.js";
import { useWidgetRouting } from "./hooks/use-widget-routing.js";
import { useSidebarLayout } from "../shell/sidebar-layout.js";
import { setStopKeyName } from "../screen-control/stop-keys.js";
import { localDay } from "../../../../packages/shared/local-day.js";

const SETUP_DONE_KEY = "noyau:setup-done";

function readInitialAuth() {
  // The sign-in flag and cached projects are enough to paint the last known state; the network corrects it next.
  try { return localStorage.getItem(SIGNED_IN_KEY) === "1" && cachedView("projects") ? true : null; } catch { return null; }
}

function readInitialSetupCompleted() {
  // Remembered across visits: on first launch, Home waits for the server reply instead of flashing before Setup.
  try { return localStorage.getItem(SETUP_DONE_KEY) === "1" ? true : null; } catch { return null; }
}

export function App() {
  const [vpnError, setVpnError] = useState("");
  // Server messages in English find their translation once the English table is there.
  const [, setTextsLoaded] = useState(0);
  useEffect(() => { for (const ready of [allTexts(), englishReady]) ready.then(() => setTextsLoaded((count) => count + 1), () => {}); }, []);
  const [auth, setAuth] = useState(readInitialAuth);
  const [profileId, setProfileId] = useState(() => activeProfileId());
  const [offlineMode, setOfflineMode] = useState(false);
  const [menu, setMenu] = useState(false);
  // Folded sidebar (tablet, small screen): page takes full width, Menu reopens it on top.
  // Folded for one page visit only: persisting it made the sidebar seem to vanish on its own.
  const [sidebarFolded, setSidebarFolded] = useState(false);
  const sidebarLayout = useSidebarLayout();
  useEffect(() => {
    const onFold = (event) => setSidebarFolded(Boolean(event?.detail));
    window.addEventListener("noyau:sidebar-fold", onFold);
    return () => window.removeEventListener("noyau:sidebar-fold", onFold);
  }, []);
  const [setupCompleted, setSetupCompleted] = useState(readInitialSetupCompleted);
  const [setupStep, setSetupStep] = useState(null);
  const [modal, setModal] = useState(false);
  const [newAgentProject, setNewAgentProject] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [projectModalId, setProjectModalId] = useState(null);
  // Project created from the setup assistant: preselected for the first agent.
  const [createdProjectId, setCreatedProjectId] = useState(null);
  const [teamLaunch, setTeamLaunch] = useState(null);
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const [newTask, setNewTask] = useState(null);
  const [nativeSetupSkipped, setNativeSetupSkipped] = useState(() => Boolean(isNative && (activeProfileId() || nativeDemoActive())));
  const [nativeSetupOpen, setNativeSetupOpen] = useState(false);
  const [nativeSetupHome, setNativeSetupHome] = useState(false);
  const [nativeNetwork, setNativeNetwork] = useState(null);
  const [, setOfflineQueueTick] = useState(0);

  const startupInteractedRef = useRef(false);
  const nativeOfflineExplicitRef = useRef(false);

  const enabledModules = useModules();
  const pluginContributions = usePluginContributions();
  const allowedWidgets = useAllowedWidgets();

  const {
    activeId, activeIdRef, setActiveId, view, setView, openAgentSession,
    selectedProjectId: wantedProjectId, setSelectedProjectId,
    mapProjectId, setMapProjectId, mapMode, mapScope, mapFocus, openProjectMap,
    skillsBackLabel, leaveSkills, skillsInitialScope, skillsInitialSkill,
    playbooksProject, setPlaybooksProject, playbookFocus,
  } = useNavigation({ auth, offlineMode, enabledModules, pluginContributions, setMenu });

  const {
    sessions, setSessions, projects, setProjects, modules, moduleProposals,
    quotas, assistants, profiles, lastAgentId, conversationDrafts,
    refresh, refreshQuotas, refreshProfiles,
  } = useAppData({ auth, setAuth, offlineMode, profileId, setProfileId, activeId, setSelectedProjectId });
  const selectedProjectId = knownProjectId(projects, wantedProjectId);

  const {
    bootPercent, bootStep, bootOffline, bootDetail, bootAttempts, bootNextRetry,
    setBootOffline, retryBoot, bumpBootNonce, signInReason,
  } = useBootAuth({ setAuth, setOfflineMode, setProfileId, setView, startupInteractedRef, nativeOfflineExplicitRef });

  const { agentSortMode, lastInteractedMap, registerAgentInteraction, changeAgentSortMode, cycleAgentSort } = useAgentSort();
  const { shareCount, setShareCount } = useShareCount({ auth, offlineMode, profileId });
  const todoUnread = useTodoUnread({ auth, profileId });
  const playbookLeft = usePlaybookAttention({ auth, profileId });
  const missionQuestions = useMissionQuestions({ auth, profileId });
  const { power, isPowerBusy, togglePower } = useSystemPower();
  const { voice, setVoice, muted, toggleVoice, toggleMuted } = useVoice({
    auth, activeIdRef, setActiveId, setView, refresh, registerAgentInteraction, drafts: conversationDrafts,
    openProject: (id) => { setActiveId(null); setSelectedProjectId(id); setView("projects"); },
    openProjectTasks: (id) => { setActiveId(null); showProjectTasks(api, id).finally(() => setView("todos")); },
    openNewAgent: (projectId) => { setNewAgentProject(projectId || null); setModal(true); },
    // A shell runs what is written to it: dictation only goes there when asked for.
    followId: sessions.some((session) => session.id === activeId && session.assistant !== "shell" && session.canEdit !== false) ? activeId : null,
  });
  const { permission, nativePush, notificationInfo, enableNotifications } = useNotifications({ auth, profileId });
  const { updateReady, serverLost, liveUiNeedsApp, applyUpdate, checkForUpdate } = useClientUpdates({ auth, offlineMode });
  const { usageRequest, usageHandled, requestUsage } = useUsageRequest({ setActiveId, setView });
  const { reconnect, tryReconnect } = useReconnect({ offlineMode, setOfflineMode, setAuth, refresh, nativeOfflineExplicitRef });

  useBundledHomeReturn({ auth, offlineMode, profileId });
  useServiceWorker({ setActiveId, setMenu, setView, checkForUpdate });
  usePhysicalKeyboardDetection();

  useEffect(() => {
    if (!auth) return undefined;
    if (offlineMode) {
      void refreshPluginContributions();
      return undefined;
    }
    const refreshPlugins = () => {
      // Without a connection, the device answers with the last known list.
      if (!document.hidden) void refreshPluginContributions();
    };
    refreshPlugins();
    const timer = setInterval(refreshPlugins, 30_000);
    document.addEventListener("visibilitychange", refreshPlugins);
    window.addEventListener("focus", refreshPlugins);
    window.addEventListener("online", refreshPlugins);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshPlugins);
      window.removeEventListener("focus", refreshPlugins);
      window.removeEventListener("online", refreshPlugins);
    };
  }, [auth, offlineMode, profileId]);
  useEffect(() => {
    if (!auth) return;
    api("/api/config").then((config) => {
      setStopKeyName(config.stopKeyName);
      setFeatureModules(config.modules);
      setAllowedWidgets(config.homeWidgets);
      setSetupCompleted(config.setupCompleted !== false);
      try {
        if (config.setupCompleted === false) localStorage.removeItem(SETUP_DONE_KEY);
        else localStorage.setItem(SETUP_DONE_KEY, "1");
      } catch {}
      if (config.setupCompleted === false && !new URLSearchParams(location.search).has("view") && !new URLSearchParams(location.search).has("session")) {
        setView((current) => (current === "dashboard" ? "setup" : current));
      }
    }).catch(() => setSetupCompleted((current) => current ?? true));
  }, [auth]);

  useEffect(() => {
    if (!isNative) return undefined;
    const mark = () => { startupInteractedRef.current = true; };
    window.addEventListener("pointerdown", mark, { once: true });
    window.addEventListener("keydown", mark, { once: true });
    return () => {
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("keydown", mark);
    };
  }, []);

  useEffect(() => {
    const onConfigureNative = () => setNativeSetupOpen(true);
    const onOpenHome = () => { setNativeSetupHome(true); setNativeSetupOpen(true); };
    const onTeamLaunch = (event) => setTeamLaunch({ projectId: event.detail?.projectId || null });
    const onOpenWorkflows = () => setWorkflowsOpen(true);
    window.addEventListener("noyau:configure-native", onConfigureNative);
    window.addEventListener(OPEN_NOYAU_HOME_EVENT, onOpenHome);
    window.addEventListener("noyau:team-launch", onTeamLaunch);
    window.addEventListener("noyau:open-workflows", onOpenWorkflows);
    return () => {
      window.removeEventListener("noyau:configure-native", onConfigureNative);
      window.removeEventListener(OPEN_NOYAU_HOME_EVENT, onOpenHome);
      window.removeEventListener("noyau:team-launch", onTeamLaunch);
      window.removeEventListener("noyau:open-workflows", onOpenWorkflows);
    };
  }, []);

  useEffect(() => { try { localStorage.removeItem("noyau:sidebar-folded"); } catch { /* optional storage */ } }, []);
  // A conversation always shows the sidebar: returning to a page finds it open.
  useEffect(() => { if (activeId) setSidebarFolded(false); }, [activeId]);
  // Open drawer locks scrolling on the page underneath.
  useEffect(() => {
    document.documentElement.classList.toggle("menu-open", menu);
    return () => document.documentElement.classList.remove("menu-open");
  }, [menu]);

  useEffect(() => { registerNativeOfflineShell({ native: isNative, origin: location.origin, server: nativeServer(), serviceWorker: navigator.serviceWorker }); }, []);
  // Signed in, and again each time the app comes back: where the group's computers are, and which one is active.
  useEffect(() => {
    if (!isNative || !auth) return undefined;
    const follow = () => { void followServerGroup(); };
    follow();
    window.addEventListener("noyau:network-return", follow);
    return () => window.removeEventListener("noyau:network-return", follow);
  }, [auth]);
  useEffect(() => { setNativeOffline(Boolean(isNative && offlineMode)); return () => setNativeOffline(false); }, [offlineMode]);
  useEffect(() => {
    if (!isNative) return undefined;
    let isDisposed = false;
    const update = () => nativeNetworkStatus().then((value) => { if (!isDisposed) setNativeNetwork(value); }).catch(() => {});
    update();
    window.addEventListener("noyau:network-return", update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      isDisposed = true;
      window.removeEventListener("noyau:network-return", update);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => offline.engine.subscribe(() => setOfflineQueueTick((value) => value + 1)), []);

  const currentProfile = profiles.find((item) => item.id === profileId);
  const isAdmin = isAdminProfile(currentProfile);
  const homeWidgets = useMemo(() => effectiveHomeWidgets(currentProfile?.homeWidgets, allowedWidgets), [currentProfile, allowedWidgets]);
  const primaryProfile = Boolean(currentProfile?.primary);
  // From another page, the address carries the pane to open once the conversation is there.
  const watchScreen = (sessionId) => {
    if (activeId === sessionId) openScreenPane();
    else window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?session=${encodeURIComponent(sessionId)}&screen=1` } }));
  };
  useEffect(() => { publishQuotaState({ quotas, assistants, primaryProfile, refresh: refreshQuotas }); }, [quotas, assistants, primaryProfile, refreshQuotas]);

  const active = sessions.find((session) => session.id === activeId);
  // Public identities and historical links resolve to the current terminal.
  const replacementId = active ? null : sessionByAnyId(sessions, activeId)?.id || null;
  useEffect(() => { if (replacementId) setActiveId(replacementId); }, [replacementId]);
  // An agent gone from the list leaves the page on screen: the navigation must not believe a thread is still open.
  const openThreadId = active || replacementId ? activeId : null;
  useConversationLinks(sessions, openAgentSession, setMenu);

  const editingSession = sessions.find((session) => session.id === editingId);
  const editingProject = projects.find((project) => project.id === projectModalId);
  const orderedSessions = useMemo(() => sortAgents(sessions, agentSortMode, lastInteractedMap), [sessions, agentSortMode, lastInteractedMap]);

  useNativeLiveWidgetSync({ auth, offlineMode, profileId, orderedSessions, quotas, projects });

  // Help mode: the tour navigates to Home or a thread; the checklist opens the missing action.
  const guideStateRef = useRef({});
  guideStateRef.current = { active, sessions: orderedSessions };
  const guidePrepare = useCallback((target) => {
    setMenu(false);
    if (target === "home") { setActiveId(null); setView("dashboard"); return true; }
    if (target !== "thread") return true;
    const { active: current, sessions: list } = guideStateRef.current;
    if (current && current.assistant !== "shell") return true;
    const next = list.find((item) => item.assistant !== "shell");
    if (!next) return false;
    setActiveId(next.id);
    return true;
  }, []);
  const openSetupStep = useCallback((step) => { setActiveId(null); setSetupStep(step || null); setView("setup"); }, []);
  const guideAction = useCallback((id) => {
    if (id === "engine") openSetupStep("accounts");
    else if (id === "phone") openSetupStep("access");
    else if (id === "project") setProjectModalId("new");
    else if (id === "agent") setModal(true);
    else if (id === "tour") startTour("welcome");
  }, [openSetupStep]);
  useEffect(() => {
    const onSetup = (event) => openSetupStep(event.detail?.step);
    const onAction = (event) => guideAction(event.detail);
    window.addEventListener("noyau:open-setup", onSetup);
    window.addEventListener("noyau:guide-action", onAction);
    return () => {
      window.removeEventListener("noyau:open-setup", onSetup);
      window.removeEventListener("noyau:guide-action", onAction);
    };
  }, [openSetupStep, guideAction]);

  // "+ New" menu: every choice reuses an existing creation flow.
  // The board reads ?todo= when it mounts and opens that task's detail.
  const openPlanTask = useCallback((todoId) => {
    const params = new URLSearchParams(location.search);
    params.set("todo", todoId);
    history.replaceState(history.state, "", `${location.pathname}?${params}`);
    setActiveId(null); setView("todos");
  }, [setActiveId, setView]);
  const createFrom = useCallback(async (kind, projectId = null) => {
    setMenu(false);
    if (kind === "agent") { setNewAgentProject(projectId || null); setModal(true); }
    else if (kind === "team") window.dispatchEvent(new CustomEvent("noyau:team-launch", { detail: { projectId } }));
    else if (kind === "automation") { requestCreate("automation"); openSettingsSection("automations"); setActiveId(null); setView("settings"); }
    else if (kind === "skill") { requestCreate("skill"); setActiveId(null); setView("skills"); }
    else if (kind === "playbook") { setPlaybooksProject(projectId || null); setActiveId(null); setView("playbooks"); }
    else if (kind === "mcp") { openSettingsSection("api"); setActiveId(null); setView("settings"); }
    else if (kind === "task") setNewTask({ projectId });
    else if (kind === "project") setProjectModalId("new");
    else if (kind === "note") {
      try {
        const { note } = await api("/api/notes", { method: "POST", body: JSON.stringify({ title: "", body: "" }) });
        if (note?.id) window.dispatchEvent(new CustomEvent("noyau:navigate-note", { detail: { id: note.id } }));
      } catch (error) { noyauAlert(error.message); }
    }
  }, []);
  useEffect(() => {
    const onEditAgent = (event) => setEditingId(event.detail?.sessionId || null);
    window.addEventListener("noyau:edit-agent", onEditAgent);
    return () => window.removeEventListener("noyau:edit-agent", onEditAgent);
  }, []);
  useEffect(() => {
    const onCreateEvent = (event) => createFrom(event.detail?.kind, event.detail?.projectId || null);
    window.addEventListener("noyau:create", onCreateEvent);
    return () => window.removeEventListener("noyau:create", onCreateEvent);
  }, [createFrom]);

  useWidgetRouting({
    auth, offlineMode, sessions: orderedSessions, lastAgentId, createFrom,
    openAgent: openAgentSession, setActiveId, setView, requestUsage, setVoice,
  });

  const toggleSidebarFold = () => { setMenu(false); setSidebarFolded((value) => !value); };
  const enterOffline = () => {
    nativeOfflineExplicitRef.current = true;
    setNativeSetupOpen(false);
    setNativeSetupSkipped(true);
    setAuth(true);
    setOfflineMode(true);
    setView("offline-home");
  };

  if (isNative && (nativeSetupOpen || !nativeSetupSkipped)) {
    return (
      <NativeServerSetup
        startWithHome={nativeSetupHome}
        onOffline={enterOffline}
        onClose={nativeSetupOpen && activeProfileId() ? () => { setNativeSetupOpen(false); setNativeSetupHome(false); } : undefined}
        onOnline={(session) => {
          setNativeSetupHome(false);
          if (session?.profile?.id) {
            try { localStorage.setItem(PROFILE_KEY, session.profile.id); } catch {}
            setProfileId(session.profile.id);
          }
          nativeOfflineExplicitRef.current = false;
          setNativeSetupOpen(false);
          setNativeSetupSkipped(true);
          setOfflineMode(false);
          setView("dashboard");
          setAuth(Boolean(session.authenticated));
          bumpBootNonce();
        }}
      />
    );
  }
  if (auth === null) {
    return (
      <Boot
        percent={bootPercent}
        step={bootStep}
        offline={bootOffline}
        detail={bootDetail}
        attempts={bootAttempts}
        nextRetryAt={bootNextRetry}
        onRetry={retryBoot}
        onReset={hardReset}
        onEnterOffline={() => {
          setBootOffline(false);
          setAuth(true);
          setOfflineMode(true);
          setView("offline-home");
        }}
      />
    );
  }
  if (!auth) {
    return (
      <Login
        reason={signInReason}
        onLogin={() => {
          const destination = loginNavigation(location.search);
          if (!destination.explicit) {
            setActiveId(null);
            setView("dashboard");
            history.replaceState({}, "", `${location.pathname}${destination.search ? `?${destination.search}` : ""}${location.hash}`);
          }
          nativeOfflineExplicitRef.current = false;
          setOfflineMode(false);
          setAuth(true);
        }}
        onOffline={isNative ? enterOffline : undefined}
      />
    );
  }

  async function logout() {
    try { localStorage.removeItem(SIGNED_IN_KEY); } catch { /* optional storage */ }
    await purgePluginCaches();
    if (isNative) {
      clearNativeNavigation(sessionStorage, profileId);
      await forgetNativeSession(profileId, deviceId(), { beforeClear: () => disableBiometric(profileId) });
      setProfileId("");
      setOfflineMode(false);
    } else {
      await api("/api/logout", { method: "POST" });
    }
    setActiveId(null);
    setView("dashboard");
    history.replaceState({}, "", appPath());
    setAuth(false);
  }

  const { deleteProject, toggleFavorite, archiveAgent, deleteAgent, reorderProjects } = createAgentActions({
    refresh, projects, setProjects, setSessions, setActiveId,
  });
  const {
    installModule, setModuleEnvironment, removeModule, toggleModule,
    runModuleAction, saveModuleSchedule, buildModule, refreshModuleBuilds,
  } = createModuleActions(refresh);

  const renderProjectIcon = (project) => <ProjectIcon project={project} small />;
  const renderAgentIcon = (agent) => (
    <AgentIcon
      autonomous={agent.autonomous}
      assistant={agent.assistant}
      logoUrl={projects.find((project) => project.id === agent.projectId)?.logoUrl || agent.logoUrl}
      small
    />
  );

  const offlineHomeProps = () => {
    const now = new Date();
    const today = localDay(now);
    let groceries = null;
    try { groceries = JSON.parse(localStorage.getItem(groceriesStorageKey(`${nativeServer() || "unpaired"}:${profileId}`)) || "null"); } catch { /* nothing saved */ }
    const summaries = {
      notes: offline.notesList("").notes.filter((note) => !note.trashedAt).length,
      todos: todosSummary(offline.todosView(), today),
    };
    return {
      modules: { todos: enabledModules.todos !== false, notes: enabledModules.notes !== false },
      pluginTiles: offlinePluginViews(pluginContributions.plugins).map(({ view: id, title, plugin }) => ({ view: id, title, glyph: <PluginGlyph plugin={plugin} size={20} /> })),
      summaries,
      notes: cachedView("notes-recent"),
      pending: pendingChanges(offline.engine.pending(), groceries?.pending),
      lastSync: latestSync([cachedAt("todos"), cachedAt("notes-recent")]),
      network: isNative ? `${nativeNetwork ? tr(networkLabel(nativeNetwork)) : tr("app.checkNetwork")} · ${tr("app.vpnStatusUnknown")}` : "",
      address: isNative ? authServerHost() : "",
      online: nativeNetwork ? nativeNetwork.connected !== false : undefined,
      onSettings: isNative ? () => setNativeSetupOpen(true) : undefined,
      reconnect,
      readOnly: isNative,
      native: isNative,
      onOpen: setView,
      onRetry: tryReconnect,
      wireGuardError: vpnError,
      wireGuardStore: wireGuardOpensStore(),
      onWireGuard: nativeWireGuardConfigured() ? () => { setVpnError(""); openWireGuard().catch((error) => setVpnError(error.message)); } : undefined,
      onFullLogin: isNative ? () => setAuth(false) : undefined,
    };
  };

  return (
    <div className={`app-shell ${isNative ? "native-app" : ""} ${TOUCH_MODE ? "touch-shell" : ""} ${offlineMode ? "offline-mode" : ""}${sidebarFolded && !TOUCH_MODE ? " sidebar-folded" : ""}${sidebarLayout.side === "right" && !TOUCH_MODE ? " sidebar-right" : ""}`} style={sidebarLayout.custom && !TOUCH_MODE ? { "--ny-sidebar-width": `${sidebarLayout.width}px` } : undefined}>
      <NativeDownloads api={api} />
      <DialogHost />
      {STORE_APP && <NativeAppPrompts active={Boolean(auth) && !offlineMode && !nativeDemoActive()} calm={view === "dashboard" && !active} liveUiNeedsApp={liveUiNeedsApp} />}
      {isNative && nativeDemoActive() && <NativeDemoBar />}
      {teamLaunch && <React.Suspense fallback={null}><TeamLaunchDialog engineStatus={(id) => engineCardStatus(id, assistants, quotas)} renderProjectIcon={renderProjectIcon} project={projects.find((item) => item.id === teamLaunch.projectId) || null} projects={projects} api={api} onClose={() => setTeamLaunch(null)} onCreated={() => refresh?.()} /></React.Suspense>}
      {workflowsOpen && <React.Suspense fallback={null}><WorkflowsModal api={api} onClose={() => setWorkflowsOpen(false)} /></React.Suspense>}
      {serverLost && !updateReady && reconnect.state !== "identity" && <ServerLostBanner sessionId={activeId} view={view} />}
      {updateReady && <button type="button" className="update-ready" onClick={applyUpdate} title={tr("app.willApplyOwnWhenTab")}><AppIcon name="refresh" size={14} /><span>{tr("app.newVersionReady")}</span><b>{tr("common.reload")}</b></button>}
      {!offlineMode && <NotificationToasts api={api} sessions={orderedSessions} projects={projects} renderProjectIcon={renderProjectIcon} renderAgentIcon={renderAgentIcon} onOpenAgent={openAgentSession} />}
      {!offlineMode && auth && <UpdateAvailabilityWatch admin={isAdmin} profileId={profileId} />}
      {!offlineMode && auth && <PhoneApproval api={api} />}
      {!offlineMode && auth && <DeviceApproval api={api} />}
      {!offlineMode && <ShareHost api={api} sessions={orderedSessions} projects={projects} recent={lastInteractedMap} renderAgentIcon={renderAgentIcon} onOpenAgent={openAgentSession} />}
      {!offlineMode && <CommandPalette api={api} activeSessionId={activeId} isAdmin={isAdmin} isOwner={primaryProfile} sessions={orderedSessions} projects={projects} renderProjectIcon={renderProjectIcon} onOpenAgent={openAgentSession} onOpenProject={(id) => { setActiveId(null); setSelectedProjectId(id); setView("projects"); }} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); }} onCreate={(kind) => createFrom(kind, view === "projects" ? selectedProjectId : null)} />}
      {!offlineMode && auth && Boolean(primaryProfile) && <ScreenControlBanner api={api} isEnabled onOpen={watchScreen} />}
      {!offlineMode && auth && <CommentActionBanner api={api} isEnabled />}
      {!offlineMode && auth && primaryProfile && <RemoteControlHost api={api} />}
      <a className="skip-link" href="#main-content">{tr("app.skipContent")}</a>
      {TOUCH_MODE && !offlineMode && <TouchSystemBar sessions={orderedSessions} onHome={() => { setActiveId(null); setView("dashboard"); }} onNew={() => setModal(true)} />}
      {!offlineMode && <Sidebar missionQuestions={missionQuestions} playbookLeft={playbookLeft} sessions={orderedSessions} projects={projects} activeId={activeId} view={view} onOpen={openAgentSession} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); setMenu(false); }} onOpenMap={openProjectMap} onNew={() => setModal(true)} onLogout={logout} folded={sidebarFolded && !TOUCH_MODE} onToggleFold={!TOUCH_MODE ? toggleSidebarFold : undefined} open={menu} onClose={() => setMenu(false)} profiles={profiles} profileId={profileId} todoUnread={todoUnread} shareCount={view === "shared" ? Math.max(shareCount, 1) : shareCount} sortMode={agentSortMode} onCycleSort={cycleAgentSort} lastInteractedMap={lastInteractedMap} />}
      {sidebarFolded && !TOUCH_MODE && !offlineMode && !menu && <button type="button" className="icon-button ny-sidebar-reopen" onClick={toggleSidebarFold} aria-label={tr("shell.showSidebar")} title={tr("shell.showSidebar")}><AppIcon name="sidebar" size={16} /></button>}
      {menu && !offlineMode && <button className="menu-backdrop" onClick={() => setMenu(false)} aria-label={tr("app.closeMenu")} />}
      <main id="main-content" tabIndex={-1} className="content">
        {offlineMode && (view === "offline-home"
          ? <OfflineHome {...offlineHomeProps()} />
          : <OfflineBar title={isPluginView(view) ? pluginViewTitle(view, pluginContributions.plugins).title : { todos: tr("common.tasks"), notes: tr("common.notes"), settings: tr("common.settings") }[view] || ""} reconnect={reconnect} onHome={() => setView("offline-home")} onRetry={tryReconnect} />)}
        {!offlineMode && isAdmin && <ReinstallBanner api={api} />}
        {power?.sleeping && (
          <aside className="power-sleeping-banner" role="alert">
            <span> <strong>{tr("app.lowPowerModeActive")}</strong> ({power.pausedContainers?.length || 0}{" "}{tr("app.dockerContainersFrozenRefreshPc")}</span>
            <button onClick={togglePower} className="power-wake-btn">{tr("common.wakeUp")}</button>
          </aside>
        )}
        <ViewScrollReset viewKey={`${view}:${activeId || ""}:${selectedProjectId || ""}`} />
        {!active && !offlineMode && isPluginView(view) && <Header {...pluginViewTitle(view, pluginContributions.plugins)} onMenu={() => setMenu(true)} />}
        <PluginViews key={profileId} view={!active && isPluginView(view) ? view : null} api={api} onView={setView} />
        <ViewBoundary viewKey={`${view}:${activeId || ""}`}>
          {!active ? (
            <>
              {(view === "dashboard" || (view === "offline-home" && !offlineMode)) && (setupCompleted !== null ? <><Header phoneBar={false} pageHead title={tr("common.home")} subtitle={tr("app.overviewGeneral")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><Dashboard primaryProfile={Boolean(currentProfile?.primary)} assistants={assistants} widgets={homeWidgets} usageRequest={usageRequest} onUsageHandled={usageHandled} sessions={orderedSessions} projects={projects} profileName={currentProfile?.name} onProject={(id) => { setSelectedProjectId(id); setView("projects"); }} onView={setView} quotas={quotas} onSessionsChanged={refresh} onRefreshQuotas={refreshQuotas} onOpen={openAgentSession} onNew={() => setModal(true)} onCreate={(kind) => createFrom(kind)} onEdit={setEditingId} onFavorite={toggleFavorite} onArchive={archiveAgent} voice={voice} onVoice={toggleVoice} muted={muted} onMuted={toggleMuted} onProjects={() => setView("projects")} power={power} onTogglePower={togglePower} powerBusy={isPowerBusy} sortMode={agentSortMode} onSetSortMode={changeAgentSortMode} profileId={profileId} onLaunched={(session) => { registerAgentInteraction(session.id); openAgentSession(session.id); refresh(); }} /></> : <><Header phoneBar={false} pageHead title={tr("common.home")} subtitle={tr("app.overviewGeneral")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><LazyViewLoading /></>)}
              {view === "projects" && <><Header pageHead={!selectedProjectId} title={selectedProjectId ? projects.find((item) => item.id === selectedProjectId)?.name || tr("common.project") : tr("common.projects")} subtitle={tr("app.agentsModules")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind, selectedProjectId)} /><ProjectsView isOwner={primaryProfile} onNewAgent={(projectId) => { setNewAgentProject(projectId || null); setModal(true); }} projects={projects} selectedProjectId={selectedProjectId} onShowAllProjects={() => setSelectedProjectId(null)} onSelectProject={setSelectedProjectId} sessions={orderedSessions} modules={modules} moduleProposals={moduleProposals} onModuleEnvironment={setModuleEnvironment} onModuleRemove={removeModule} onOpenAgent={openAgentSession} onNew={() => setProjectModalId("new")} onEdit={setProjectModalId} onDelete={deleteProject} onInstallModule={installModule} onModuleToggle={toggleModule} onModuleAction={runModuleAction} onModuleSchedule={saveModuleSchedule} onModuleBuild={buildModule} onModuleBuildRefresh={refreshModuleBuilds} onOpenTodos={() => setView("todos")} onOpenMap={openProjectMap} onReorder={reorderProjects} onRefresh={refresh} profileId={profileId} /></>}
              {view === "map" && <><Header title={tr("common.map")} subtitle={tr("app.whatsRunningWhoTalksWhom", projects.find((project) => project.id === mapProjectId)?.name || tr("common.project"))} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><AgentMapView sessions={orderedSessions} initialMode={mapMode} initialScope={mapScope} focus={mapFocus} projects={projects} projectId={mapProjectId} onProjectChange={setMapProjectId} api={api} onOpenAgent={openAgentSession} /></React.Suspense></>}
              {view === "shared" && <><Header pageHead title={tr("common.shares")} subtitle={tr("app.meMe")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><SharedView api={api} profileId={profileId} projects={projects} onOpenNotes={() => setView("notes")} onCountChange={setShareCount}
                onOpenProject={(id) => { setSelectedProjectId(id); setView("projects"); }}
                onOpenTodoFolder={(id) => { try { localStorage.setItem(profileCacheKey("todo-folder"), id); } catch {} setView("todos"); }}
                renderFiles={(project) => <ProjectFilesSection project={project} agents={[]} onOpenAgent={openAgentSession} startOpen />} /></React.Suspense></>}
              {view === "multichat" && <><Header title={tr("multichat.title")} subtitle={tr("multichat.subtitle")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><MultichatView api={api} sessions={orderedSessions} projects={projects} onOpenSession={openAgentSession} onView={setView} quotas={quotas} assistants={assistants} /></React.Suspense></>}
              {view === "notes" && <><Header pageHead phoneDescription={false} title={tr("common.notes")} subtitle={tr("app.notebooksSharedNotes")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><NotesView api={api} cache={notesCache} sessions={orderedSessions} projects={projects} onOpenSession={openAgentSession} profileId={profileId} /></React.Suspense></>}
              {view === "todos" && <>{!offlineMode && <Header pageHead title={tr("common.tasks")} subtitle={tr("todos.pageDescription")} onMenu={() => setMenu(true)} />}<TodosView projects={projects} sessions={orderedSessions} onView={setView} onProjectsChanged={refresh} onOpenAgent={async (id) => { await refresh(); openAgentSession(id); }} /></>}
              {view === "missions" && <><Header pageHead title={tr("missions.title")} subtitle={tr("missions.subtitle")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><MissionsView sessions={orderedSessions} projects={projects} onView={setView} onOpenAgent={openAgentSession} /></React.Suspense></>}
              {view === "playbooks" && <><Header pageHead title={tr("common.playbooks")} subtitle={tr("app.completeGoalsStepStep")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind, playbooksProject)} /><React.Suspense fallback={<LazyViewLoading />}><PlaybooksView api={api} projects={projects} initialProjectId={playbooksProject} focus={playbookFocus} /></React.Suspense></>}
              {view === "plans" && <><Header pageHead title={tr("plans.navLabel")} subtitle={tr("plans.subtitle")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><React.Suspense fallback={<LazyViewLoading />}><PlansView api={api} projects={projects} initialPlanId={new URLSearchParams(location.search).get("plan")} onOpenAgent={openAgentSession} onOpenTask={openPlanTask} /></React.Suspense></>}
              {view === "skills" && <><Header title={tr("common.skills")} subtitle={tr("app.globalEnginesAccountsProjects")} onMenu={() => setMenu(true)} onBack={() => window.dispatchEvent(new Event("noyau:skills-exit"))} backLabel={skillsBackLabel} /><React.Suspense fallback={<LazyViewLoading />}><SkillsManagerView api={api} initialScope={skillsInitialScope} initialSkill={skillsInitialSkill} onExit={leaveSkills} exitLabel={skillsBackLabel} renderScopeIcon={(scope) => {
                if (scope.kind === "project") return <ProjectIcon project={projects.find((p) => `project:${p.id}` === scope.id) || { name: scope.label }} small />;
                if (scope.kind !== "agent") return null;
                const agent = orderedSessions.find((item) => `agent:${item.agentId || item.id}` === scope.id);
                return <AgentIcon assistant={agent?.assistant || scope.assistant || "claude"} logoUrl={agent?.logoUrl || projects.find((p) => p.id === scope.projectId)?.logoUrl} small />;
              }} /></React.Suspense></>}
              {view === "setup" && <><Header phoneBar={false} title={tr("common.setupAssistant")} subtitle={tr("common.gettingStarted")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><SetupGuide key={setupStep || "start"} api={api} initialStep={setupStep} projects={projects} sessions={orderedSessions} onClose={() => { setSetupCompleted(true); try { localStorage.setItem(SETUP_DONE_KEY, "1"); } catch {} setSetupStep(null); setView("dashboard"); }} createdProjectId={createdProjectId} onNewProject={() => setProjectModalId("new")} onNewAgent={(projectId) => { setNewAgentProject(projectId || null); setModal(true); }} onOpenAdmin={(section) => { openAdminSection(section); setView("admin"); }} onOpenView={(next) => setView(next)} /></React.Suspense></>}
              {view === "admin" && <><Header ownTitle title={tr("common.administration")} subtitle={tr("common.installation")} onMenu={() => setMenu(true)} /><div className="page settings-page admin-page"><React.Suspense fallback={<LazyViewLoading />}><AdminPanel api={api} profile={currentProfile} profileId={profileId} sessions={orderedSessions} quotas={quotas} onProfilesChanged={refreshProfiles} onView={setView} onUsage={requestUsage} /></React.Suspense></div></>}
              {view === "settings" && <><Header phoneBar={false} ownTitle title={tr("common.settings")} onMenu={() => setMenu(true)} /><SettingsView projects={projects} sessions={orderedSessions} notificationInfo={notificationInfo} nativePush={nativePush} voice={voice} onVoice={toggleVoice} muted={muted} onMuted={toggleMuted} permission={permission} onNotifications={enableNotifications} onRefresh={reloadLatest} onView={setView} profiles={profiles} profileId={profileId} onProfilesChanged={refreshProfiles} onUsage={requestUsage} onAccountDeleted={() => { if (nativeDemoActive()) stopNativeDemo(); else void logout().catch(() => setAuth(false)); }} /></>}
            </>
          ) : (
            <TerminalView session={active} sessions={orderedSessions} projects={projects} onOpenMap={openProjectMap} draftStore={conversationDrafts} onSwitchAgent={openAgentSession} quotas={quotas} assistants={assistants} voice={voice} onVoice={(next) => setVoice((current) => ({ ...current, ...next }))} onBack={() => setActiveId(null)} onKilled={() => { setActiveId(null); refresh(); }} onMigrated={(id) => { registerAgentInteraction(id); openAgentSession(id); refresh(); }} onRefresh={refresh} onEdit={() => setEditingId(active.id)} onInteract={() => registerAgentInteraction(active.id)} />
          )}
        </ViewBoundary>
      </main>
      {modal && <NewSessionModal initialProjectId={newAgentProject} scratch={modal === "scratch"} projects={projects} sessions={orderedSessions} assistants={assistants} quotas={quotas} onClose={() => { setModal(false); setNewAgentProject(null); }} onCreated={(session, meta) => { if (meta?.background) { refresh(); return; } setModal(false); setNewAgentProject(null); registerAgentInteraction(session.id); openAgentSession(session.id); refresh(); }} />}
      {editingSession && <EditSessionModal session={editingSession} projects={projects} onClose={() => setEditingId(null)} onSaved={(next, meta) => { setEditingId(null); if (meta?.switched && next?.id) { if (activeId === editingSession.id) openAgentSession(next.id); } refresh(); }} />}
      {!offlineMode && <WorkspaceNavigation missionQuestions={missionQuestions} playbookLeft={playbookLeft} api={api} onWarmSettings={SettingsView.preload} quotas={quotas} todoUnread={todoUnread} shareCount={shareCount} profileCount={profiles.length} profileId={profileId} onUsage={requestUsage} isAdmin={isAdmin} isOwner={primaryProfile} interactions={lastInteractedMap} projects={projects} sessions={orderedSessions} activeId={openThreadId} lastAgentId={lastAgentId} view={view} projectId={selectedProjectId} onCloseProject={() => setSelectedProjectId(null)} onCloseThread={() => setActiveId(null)} onNewAgent={() => setModal(true)} onLogout={logout} onProject={(id) => { setActiveId(null); setSelectedProjectId(id); setView("projects"); setMenu(false); }} projectIcon={renderProjectIcon} agentIcon={renderAgentIcon} onAgent={openAgentSession} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); setMenu(false); }} />}
      <CloseAgentHost />
      <HoverTipHost />
      {!offlineMode && <GuideHost api={api} setupCompleted={setupCompleted} view={view} projects={projects} sessions={orderedSessions} prepare={guidePrepare} onAction={guideAction} />}
      {!offlineMode && <ThreadsHost api={api} sessions={orderedSessions} projects={projects} interactions={lastInteractedMap} onPatch={(id, changes) => setSessions((items) => items.map((item) => item.id === id ? { ...item, ...changes } : item))} onRefresh={refresh} onArchive={archiveAgent} onDelete={deleteAgent} onNewScratch={() => { setNewAgentProject(null); setModal("scratch"); }} />}
      <VoiceConfirmCard />
      <VoiceAnswerCard />
      <VoiceOverlay voice={voice} sessions={orderedSessions} onVoice={toggleVoice} onOpenAgent={(id) => { openAgentSession(id); setMenu(false); }} />
      {newTask && <NewTaskDialog api={api} projects={projects} initialProjectId={newTask.projectId} onClose={() => setNewTask(null)} onCreated={(todo) => { setNewTask(null); if (todo?.id) window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: todo.id } })); else { setActiveId(null); setView("todos"); } }} />}
      {projectModalId && <ProjectModal project={editingProject} isAdmin={isAdmin} onOpenGitSettings={() => { setProjectModalId(null); openSettingsSection("depots"); setView("settings"); }} onClose={() => { setProjectModalId(null); refresh(); }} onSaved={(saved) => { if (!editingProject && saved?.id) setCreatedProjectId(saved.id); setProjectModalId(null); refresh(); }} />}
    </div>
  );
}
