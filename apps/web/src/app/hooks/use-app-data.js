// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LANGUAGE } from "../../i18n.js";
import { startSessionUpdates } from "../../session-updates.js";
import { RECONNECT_NOW_EVENT, restartReads } from "../../server-link.js";
import { setAssigneeProfiles } from "../../assignees.jsx";
import { clearNativeLiveWidget, syncNativeLiveWidget } from "../../native-live-widget.js";
import { shareStructure } from "../../structural-share.js";
import { createConversationDraftStore } from "../../conversation-drafts.js";
import { desktopAgentAlert, desktopBadge } from "../../desktop-bridge.js";
import { isNative, nativeServer, nativeSocketUrl, openAppSocket, scheduleNativeAgentAlert } from "../../native-mobile.js";
import { collectAgentAlerts, createAlertMemory, pickAlertSound, playAlertSound, soundKindEnabled } from "../../agent-sounds.js";
import { sameSnapshotScope } from "../../offline-snapshots.js";
import { flushLegacyGroceries } from "../../offline/legacy-groceries.js";
import { api, apiOnline } from "../api.js";
import { takeBootSessions } from "../boot-sessions.js";
import { markAgentListLoaded } from "../lazy-views.jsx";
import { PROFILE_KEY, activeProfileId, deviceId } from "../profile.js";
import { projectFromAddress } from "../project-address.js";
import { preloadProjectImage } from "../project-icons.jsx";
import { applyInstallIdentity, applyTheme } from "../theme.js";
import { cachedView, storeView } from "../view-cache.js";
import { useDraftReport } from "./use-draft-report.js";

const PRESENCE_PING_MS = 20_000;
const PRESENCE_INPUT = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"];

function readInitialProfiles() {
  const saved = cachedView("profiles");
  if (Array.isArray(saved)) setAssigneeProfiles(saved);
  return saved || [];
}

function readLastAgentId(profileId) {
  try { return sessionStorage.getItem(`noyau:last-agent:${profileId}`) || ""; } catch { return ""; }
}

// A proxy or a sign-in page can answer 200 without our data: what is on screen stays, since every view reads these lists.
function requireLists(...lists) {
  if (!lists.every(Array.isArray)) throw new Error("Unexpected answer: a list is missing.");
}

// Holds sessions, projects, modules, quotas and profiles, and keeps them in sync with the server.
export function useAppData({ auth, setAuth, offlineMode, profileId, setProfileId, activeId, setSelectedProjectId }) {
  const [sessions, setSessions] = useState(() => cachedView("sessions") || []);
  const [projects, setProjects] = useState(() => cachedView("projects") || []);
  const [modules, setModules] = useState(() => cachedView("modules") || []);
  const [moduleProposals, setModuleProposals] = useState([]);
  const [quotas, setQuotas] = useState(() => cachedView("quotas") || { codex: null, claude: null });
  const [assistants, setAssistants] = useState(() => cachedView("assistants"));
  // Show the last known profile name immediately instead of "Local session" while loading.
  const [profiles, setProfiles] = useState(readInitialProfiles);
  const [lastAgentId, setLastAgentId] = useState(() => readLastAgentId(activeProfileId()));

  const agentStatesRef = useRef(new Map());
  const alertMemoryRef = useRef(createAlertMemory());

  // First profile learned late (fresh browser, slow server): not a profile switch, keep the open agent.
  // After a sign-out, reset as usual.
  const profileSeenRef = useRef({ previous: undefined, hadProfile: false });
  useEffect(() => {
    const seen = profileSeenRef.current;
    const isFirstDiscovery = seen.previous === "" && profileId && !seen.hadProfile;
    seen.previous = profileId;
    if (profileId) seen.hadProfile = true;
    if (isFirstDiscovery) return;
    setLastAgentId(readLastAgentId(profileId));
    setSelectedProjectId(projectFromAddress(location.search));
    setProjects(cachedView("projects") || []);
    setSessions(cachedView("sessions") || []);
    setQuotas(cachedView("quotas") || { codex: null, claude: null });
    setModules(cachedView("modules") || []);
  }, [profileId]);

  useEffect(() => {
    if (!activeId || !profileId) return;
    setLastAgentId(activeId);
    try { sessionStorage.setItem(`noyau:last-agent:${profileId}`, activeId); } catch {}
  }, [activeId, profileId]);

  const draftServer = isNative ? nativeServer() : location.origin;
  const conversationDrafts = useMemo(
    () => createConversationDraftStore({ storage: localStorage, server: draftServer, profile: profileId }),
    [profileId, draftServer],
  );
  useDraftReport(conversationDrafts, profileId);

  const refresh = useCallback(async () => {
    const expectedProfile = activeProfileId();
    try {
      const early = takeBootSessions();
      const [
        { sessions: nextSessions, quotas: nextQuotas, assistants: rawAssistants, disabledEngines, disabledSubscriptions },
        { projects: nextProjects },
        nextModules,
      ] = await Promise.all([
        early ? early.then((value) => value || api("/api/sessions")) : api("/api/sessions"),
        api("/api/projects"),
        api("/api/modules"),
      ]);
      requireLists(nextSessions, nextProjects);
      // Request started before the profile was known: it belongs to the open session, keep it.
      if (expectedProfile && expectedProfile !== activeProfileId()) return;
      // Waiting and done each have their own sound; one chime per poll, no repeat when a state flickers.
      const now = Date.now();
      const { kind: soundKind, notify } = pickAlertSound(
        collectAgentAlerts(nextSessions, agentStatesRef.current, now),
        alertMemoryRef.current,
        now,
        { enabled: soundKindEnabled },
      );
      if (soundKind) playAlertSound(soundKind);
      for (const { session, kind } of notify) {
        const projectName = session.project?.name || nextProjects.find((project) => project.id === session.projectId)?.name;
        desktopAgentAlert(kind, session, projectName);
        if (kind === "done" && isNative) {
          scheduleNativeAgentAlert(activeProfileId(), session.id, "done", session.name, projectName).catch(() => {});
        }
      }
      // adminDisabled: engines turned off in Administration > Engines, hidden from pickers.
      const nextAssistants = rawAssistants
        ? {
          ...rawAssistants,
          adminDisabled: Array.isArray(disabledEngines) ? disabledEngines : [],
          disabledSubscriptions: Array.isArray(disabledSubscriptions) ? disabledSubscriptions : [],
        }
        : null;
      // Unchanged sessions keep their object: with 500 agents most rows stay as they were between two polls.
      setSessions((current) => shareStructure(current, nextSessions));
      desktopBadge(nextSessions);
      setAssistants((current) => shareStructure(current, nextAssistants || null));
      setQuotas((current) => shareStructure(current, nextQuotas || { codex: null, claude: null }));
      setProjects((current) => shareStructure(current, nextProjects));
      storeView("projects", nextProjects);
      storeView("sessions", nextSessions);
      storeView("quotas", nextQuotas || null);
      storeView("assistants", nextAssistants || null);
      storeView("modules", nextModules.modules || []);
      if (isNative) {
        for (const project of nextProjects || []) { if (project?.logoUrl) preloadProjectImage(project.logoUrl); }
        for (const session of nextSessions || []) { if (session?.logoUrl) preloadProjectImage(session.logoUrl); }
      }
      setModules((current) => shareStructure(current, nextModules.modules || []));
      setModuleProposals((current) => shareStructure(current, nextModules.proposals || []));
      markAgentListLoaded();
    } catch (error) {
      // The server answered: a refused session means signing in again, not the offline home (edits queued offline are kept).
      if (/autorisé|401/i.test(error.message)) setAuth(false);
    }
  }, []);

  useEffect(() => {
    const events = ["noyau:claude-accounts-changed", "noyau:engines-changed"];
    for (const name of events) window.addEventListener(name, refresh);
    return () => { for (const name of events) window.removeEventListener(name, refresh); };
  }, [refresh]);

  const refreshQuotas = useCallback(async () => {
    const result = await api(`/api/quotas/refresh?refresh=${Date.now()}`, { method: "POST", cache: "no-store" });
    if (result?.quotas) setQuotas(result.quotas);
    return result;
  }, []);

  // The active profile drives the theme and data isolation: align it as soon as the session opens.
  const refreshProfiles = useCallback(async () => {
    const { profiles: list, activeProfileId: current } = await api("/api/profiles");
    requireLists(list);
    setAssigneeProfiles(list);
    setProfiles(list);
    storeView("profiles", list);
    setProfileId(current);
    try { localStorage.setItem(PROFILE_KEY, current); } catch { /* optional storage */ }
    const activeProfile = list.find((item) => item.id === current);
    applyTheme(activeProfile?.theme || "noyau", activeProfile?.appearance);
    applyInstallIdentity(activeProfile);
    return list;
  }, []);

  useEffect(() => {
    if (!auth) return;
    refreshProfiles().catch(() => { /* profiles unavailable: keep current theme */ });
  }, [auth, refreshProfiles]);

  // While this screen is in the foreground and in use, alerts belong to this device: the phones stay quiet.
  // Hidden, closed or idle (server threshold), and they ring again.
  useEffect(() => {
    if (!auth) return undefined;
    let lastInput = Date.now();
    const sendPresence = (visible, keepalive = false) => api("/api/presence", {
      method: "POST",
      quiet: true,
      keepalive,
      body: JSON.stringify({ sessionId: activeId, deviceId: deviceId(), visible, idleMs: Date.now() - lastInput, language: LANGUAGE }),
    }).catch(() => {});
    const ping = () => sendPresence(document.visibilityState === "visible");
    // Back from idle: claim the alerts now rather than at the next ping.
    const onInput = () => { const wasIdle = Date.now() - lastInput > PRESENCE_PING_MS; lastInput = Date.now(); if (wasIdle && document.visibilityState === "visible") ping(); };
    const onNativeState = (event) => { if (event.detail?.isActive === true) lastInput = Date.now(); sendPresence(event.detail?.isActive === true); };
    const onLeave = () => sendPresence(false, true);
    ping();
    const timer = setInterval(ping, PRESENCE_PING_MS);
    document.addEventListener("visibilitychange", ping);
    for (const name of PRESENCE_INPUT) window.addEventListener(name, onInput, { capture: true, passive: true });
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("noyau:app-state", onNativeState);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
      for (const name of PRESENCE_INPUT) window.removeEventListener(name, onInput, { capture: true });
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("noyau:app-state", onNativeState);
    };
  }, [auth, activeId]);

  useEffect(() => {
    if (!auth || offlineMode) return undefined;
    const stop = startSessionUpdates({
      refresh,
      // Sockets have their own connections: they get through first, while dead reads still hold every other one.
      onBack: restartReads,
      open: async () => openAppSocket(await nativeSocketUrl("/ws/session-changes", new URLSearchParams({ profile: activeProfileId() || "" }).toString())),
    });
    window.addEventListener(RECONNECT_NOW_EVENT, stop.reconnectNow);
    // Back on the tab, or the tab thawed: a socket lost meanwhile is replaced now, not at the next heartbeat.
    const onVisible = () => { if (!document.hidden) stop.reconnectNow(); };
    document.addEventListener("resume", stop.reconnectNow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(RECONNECT_NOW_EVENT, stop.reconnectNow);
      document.removeEventListener("resume", stop.reconnectNow);
      document.removeEventListener("visibilitychange", onVisible);
      stop();
    };
  }, [auth, refresh, offlineMode, profileId]);

  // Warm the last authenticated profile's offline snapshots even if its tabs were
  // never opened. Never write a late response into another profile/server scope.
  useEffect(() => {
    if (!isNative || !auth || offlineMode || !profileId) return undefined;
    const expected = { profile: activeProfileId(), server: nativeServer() };
    let isDisposed = false;
    if (!expected.profile) return undefined;
    const save = (key, value) => {
      if (!isDisposed && sameSnapshotScope(expected, { profile: activeProfileId(), server: nativeServer() }) && value) {
        storeView(key, value);
      }
    };
    api("/api/todos").then((value) => save("todos", value)).catch(() => {});
    return () => { isDisposed = true; };
  }, [auth, offlineMode, profileId]);

  // Groceries edits left unsent by the former built-in page go to the Groceries plugin once the server answers.
  useEffect(() => {
    if (!auth || offlineMode || !profileId) return;
    const send = (body) => apiOnline("/api/groceries/sync", { method: "POST", body: JSON.stringify(body) })
      .then((result) => ({ status: 200, body: result }), (error) => {
        if (!error.status) throw error;
        return { status: error.status, body: error.body };
      });
    flushLegacyGroceries({ storageId: `${nativeServer() || "unpaired"}:${profileId}`, send })
      .catch(() => { /* retried on the next connection */ });
  }, [auth, offlineMode, profileId]);

  return {
    sessions,
    setSessions,
    projects,
    setProjects,
    modules,
    moduleProposals,
    quotas,
    assistants,
    profiles,
    lastAgentId,
    conversationDrafts,
    refresh,
    refreshQuotas,
    refreshProfiles,
  };
}

// Keeps the iOS Live Activity / home widget aligned with the ordered sessions, quotas and tasks.
export function useNativeLiveWidgetSync({ auth, offlineMode, profileId, orderedSessions, quotas, projects }) {
  const lastProfileRef = useRef(profileId);
  useEffect(() => {
    if (lastProfileRef.current && profileId && lastProfileRef.current !== profileId) {
      void clearNativeLiveWidget();
    }
    lastProfileRef.current = profileId;
  }, [profileId]);
  useEffect(() => {
    if (!auth || offlineMode || !profileId) return;
    void syncNativeLiveWidget({ sessions: orderedSessions, quotas, projects, loadTodos: () => api("/api/todos") });
  }, [auth, offlineMode, profileId, orderedSessions, quotas, projects]);
  useEffect(() => { if (auth === false) void clearNativeLiveWidget(); }, [auth]);
}
