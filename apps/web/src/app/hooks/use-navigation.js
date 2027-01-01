// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { openSettingsSection, openAdminSection } from "../../shell/settings-sections.jsx";
import { isNative } from "../../native-mobile.js";
import { readNativeNavigation, saveNativeNavigation } from "../../native-navigation-state.js";
import { tr } from "../../i18n.js";
import { viewModule } from "../../app-modules.js";
import { openFrameItem } from "../../plugins/frame-item.js";
import { isPluginView, offlinePluginViews, pluginViewForAlias } from "../../plugins/views.jsx";
import { activeProfileId } from "../profile.js";
import { runTarget } from "../../playbook-links.js";
import { openProjectTabFrom } from "../../vault-entry-target.js";
import { addressWithoutClosedProject, projectFromAddress } from "../project-address.js";

const VALID_URL_VIEWS = ["projects", "map", "groceries", "calendar", "todos", "notes", "settings", "admin", "setup", "skills", "shared", "playbooks", "missions", "multichat", "plans"];
const VALID_NATIVE_RESTORE_VIEWS = ["projects", "map", "groceries", "calendar", "todos", "settings", "dashboard"];
const OFFLINE_ALLOWED_VIEWS = ["offline-home", "todos", "notes", "settings"];
// Former built-in pages kept as addresses (saved view, deep link) and sent to the plugin page that declares them as alias.
const LEGACY_PLUGIN_PAGES = ["calendar", "groceries", "finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking"];

// A playbook run opened by address (an ask's notification): browser=1 shows the agent's browser first.
const playbookRunFocus = (runId, projectId, browser) => (runId ? { runId, projectId: projectId || null, browser: browser === "1" || browser === true } : null);

function initialViewFromLocation(initialNativeNavigation) {
  const query = new URLSearchParams(location.search);
  const queryView = query.get("view");
  if (VALID_URL_VIEWS.includes(queryView) || isPluginView(queryView)) return queryView;
  if (!query.has("session") && isNative && VALID_NATIVE_RESTORE_VIEWS.includes(initialNativeNavigation?.view)) {
    return initialNativeNavigation.view;
  }
  return "dashboard";
}

// Active agent, current page, URL sync and cross-component navigation events.
export function useNavigation({ auth, offlineMode, enabledModules, pluginContributions, setMenu }) {
  const initialNativeNavigation = useState(() => (isNative ? readNativeNavigation(sessionStorage, activeProfileId()) : null))[0];
  const [activeId, setActiveId] = useState(() => {
    const query = new URLSearchParams(location.search);
    return query.has("session") || query.has("view") ? query.get("session") : initialNativeNavigation?.session || null;
  });
  // Voice events run outside React render: they need the agent currently on screen, not the one at mount.
  const activeIdRef = useRef(null);
  activeIdRef.current = activeId;

  const [view, setView] = useState(() => initialViewFromLocation(initialNativeNavigation));
  const [selectedProjectId, setSelectedProjectId] = useState(() => projectFromAddress(location.search));
  const [mapProjectId, setMapProjectId] = useState(null);
  const [mapMode, setMapMode] = useState("map");
  const [mapScope, setMapScope] = useState("project");
  const [mapFocus, setMapFocus] = useState(null);
  const [skillsInitialScope, setSkillsInitialScope] = useState(null);
  const [skillsInitialSkill, setSkillsInitialSkill] = useState(null);
  const [playbooksProject, setPlaybooksProject] = useState(null);
  const [playbookFocus, setPlaybookFocus] = useState(() => {
    const query = new URLSearchParams(location.search);
    return query.get("view") === "playbooks" ? playbookRunFocus(query.get("run"), query.get("project"), query.get("browser")) : null;
  });

  const openAgentSession = useCallback((id) => setActiveId(id || null), []);

  const openProjectMap = useCallback((projectId, mode = "map") => {
    setMapProjectId(projectId);
    setMapMode(mode);
    setActiveId(null);
    setView("map");
  }, []);

  // Remember where Skills was opened from so Back returns there (Settings if opened directly by URL).
  const lastViewRef = useRef(view);
  const skillsOriginRef = useRef("settings");
  const skillsSectionRef = useRef("");
  useEffect(() => {
    if (view === lastViewRef.current) return;
    if (view === "skills" && lastViewRef.current !== "skills") {
      skillsOriginRef.current = lastViewRef.current;
      // Settings > Skills is only a link to this page: coming back shows the section list, not the link again.
      const section = new URLSearchParams(location.search).get("section");
      skillsSectionRef.current = section && section !== "skills" ? section : "";
    }
    lastViewRef.current = view;
  }, [view]);

  const skillsFrom = view === "skills" && lastViewRef.current !== "skills" ? lastViewRef.current : skillsOriginRef.current;
  const skillsBackLabel = skillsFrom === "settings"
    ? tr("app.backSettings")
    : skillsFrom === "dashboard"
      ? tr("app.backHome")
      : skillsFrom === "playbooks"
        ? tr("app.backPlaybooks")
        : tr("app.backPreviousView");

  const leaveSkills = useCallback(() => {
    const target = skillsOriginRef.current && skillsOriginRef.current !== "skills" ? skillsOriginRef.current : "settings";
    const url = new URL(location.href);
    if (target === "dashboard") url.searchParams.delete("view");
    else url.searchParams.set("view", target);
    // Settings shows one section at a time: reopen the section Skills was opened from.
    if (target === "settings") {
      if (skillsSectionRef.current) url.searchParams.set("section", skillsSectionRef.current);
      else url.searchParams.delete("section");
      if (skillsSectionRef.current) openSettingsSection(skillsSectionRef.current);
    }
    history.replaceState(history.state, "", `${url.pathname}${url.search}`);
    // Opened from the phone's Space (a dashboard screen): the navigation reopens it.
    if (target === "dashboard") window.dispatchEvent(new CustomEvent("noyau:view-back"));
    setView(target);
  }, []);

  // Settings and Administration keep their view in the URL so a reload reopens the same section.
  useEffect(() => {
    const url = new URL(location.href);
    const current = url.searchParams.get("view");
    const isPaged = (name) => name === "settings" || name === "admin";
    // Skills opens from Settings and returns there: keep the Settings address.
    if (view === "skills") return;
    if (isPaged(view) && current !== view) url.searchParams.set("view", view);
    else if (!isPaged(view) && isPaged(current)) { url.searchParams.delete("view"); url.searchParams.delete("section"); }
    else return;
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [view]);

  // A closed project leaves the address, so a reload does not open it again.
  useEffect(() => {
    const address = addressWithoutClosedProject(location.href, { view, projectId: selectedProjectId });
    if (address) history.replaceState(history.state, "", address);
  }, [view, selectedProjectId]);

  useEffect(() => {
    if (isNative && auth) saveNativeNavigation(sessionStorage, activeProfileId(), activeId, view);
  }, [auth, activeId, view]);

  // Leaving an agent returns to Home, not the last page opened before it.
  useEffect(() => { if (activeId) setView("dashboard"); }, [activeId]);

  // Turned-off module: fall back to the home view.
  useEffect(() => {
    const moduleName = viewModule(view);
    if (moduleName && enabledModules[moduleName] === false) setView("dashboard");
  }, [view, enabledModules]);

  // Offline mode keeps only offline-capable pages and plugins.
  useEffect(() => {
    // A plugin page is judged once the last known plugin list is read: a restart offline keeps the page it was on.
    const isOfflinePluginPage = isPluginView(view)
      && (!pluginContributions.loaded || offlinePluginViews(pluginContributions.plugins).some((item) => item.view === view));
    if (offlineMode && !OFFLINE_ALLOWED_VIEWS.includes(view) && !isOfflinePluginPage) setView("offline-home");
    else if (!offlineMode && view === "offline-home") setView("dashboard");
  }, [offlineMode, view, pluginContributions]);

  // Former built-in pages now served by a plugin ("calendar", "groceries") open the plugin page; without it, Home.
  useEffect(() => {
    if (!LEGACY_PLUGIN_PAGES.includes(view)) return;
    const target = pluginViewForAlias(view, pluginContributions.plugins);
    if (target) setView(target);
    else if (pluginContributions.loaded) setView(offlineMode ? "offline-home" : "dashboard");
  }, [view, pluginContributions, offlineMode]);

  // The app opened by the address itself.
  useEffect(() => { const params = new URLSearchParams(location.search); openProjectTabFrom({ view: params.get("view"), ...runTarget(params) }); }, []);

  useEffect(() => {
    const onNativeNav = (event) => {
      const detail = event.detail || window.__noyauNativeNavigation || {};
      window.__noyauNativeNavigation = null;
      const { view: target, session, run, project, browser, item } = detail;
      openFrameItem(target, item);
      if (openProjectTabFrom(detail)) setSelectedProjectId(project);
      if (target === "playbooks" && run) setPlaybookFocus(playbookRunFocus(run, project, browser));
      setActiveId(session || null);
      if (target) setView(target);
    };
    const onNavigateTodo = (event) => {
      const detail = event.detail || {};
      setActiveId(null);
      setView("todos");
      if (detail.id || detail.ref) {
        try { sessionStorage.setItem("noyau-target-todo", JSON.stringify(detail)); } catch {}
      }
    };
    // Note opened from a notification: the URL carries the target if Notes is not mounted yet.
    const onNavigateNote = (event) => {
      const id = event.detail?.id;
      if (!id) return;
      history.replaceState(history.state, "", `${location.pathname}?view=notes&note=${encodeURIComponent(id)}`);
      setActiveId(null);
      setView("notes");
    };
    const onOpenSkills = (event) => {
      setSkillsInitialScope(event?.detail?.scopeId || null);
      setSkillsInitialSkill(event?.detail?.skill ? { ...event.detail.skill } : null);
      setActiveId(null);
      setView("skills");
    };
    // A skill's page or a plugin links to a playbook (optionally scoped to a project and its active run).
    const onOpenPlaybook = (event) => {
      const detail = event.detail || {};
      if (detail.projectId) setPlaybooksProject(detail.projectId);
      setPlaybookFocus({ id: detail.id, projectId: detail.projectId || null, preferRun: Boolean(detail.preferRun) });
      setActiveId(null);
      setView("playbooks");
    };
    // Guided demo tour (apps/web/src/demo/demo-tour.js): internal navigation without reloading.
    const onNavigate = (event) => {
      const target = new URL(event.detail?.url || "", location.href);
      const session = target.searchParams.get("session");
      const nextView = target.searchParams.get("view");
      const section = target.searchParams.get("section");
      history.replaceState(history.state, "", `${target.pathname}${target.search}`);
      setMenu(false);
      if (session) { setActiveId(session); return; }
      if (nextView === "map") {
        const zoom = Number(target.searchParams.get("zoom"));
        setMapScope(target.searchParams.get("scope") === "all" ? "all" : "project");
        setMapFocus(target.searchParams.get("focus")
          ? { id: target.searchParams.get("focus"), panel: target.searchParams.get("panel") !== "0", zoom: zoom > 0 ? zoom : null }
          : null);
        openProjectMap(target.searchParams.get("project"), target.searchParams.get("mode") === "room" ? "room" : "map");
        return;
      }
      setActiveId(null);
      if (section && (nextView === "settings" || nextView === "admin")) {
        (nextView === "admin" ? openAdminSection : openSettingsSection)(section);
      }
      if (nextView === "projects") setSelectedProjectId(projectFromAddress(target.search));
      const { run, project, browser } = runTarget(target.searchParams);
      if (nextView === "playbooks" && run) setPlaybookFocus(playbookRunFocus(run, project, browser));
      openProjectTabFrom({ view: nextView, ...runTarget(target.searchParams) });
      setView(nextView || "dashboard");
    };

    window.addEventListener("noyau:native-navigation", onNativeNav);
    // A notification tap that started the app arrived before this listener: route it now.
    if (window.__noyauNativeNavigation) onNativeNav({ detail: window.__noyauNativeNavigation });
    window.addEventListener("noyau:navigate-todo", onNavigateTodo);
    window.addEventListener("noyau:navigate-note", onNavigateNote);
    window.addEventListener("noyau:open-skills", onOpenSkills);
    window.addEventListener("noyau:open-playbook", onOpenPlaybook);
    window.addEventListener("noyau:navigate", onNavigate);
    return () => {
      window.removeEventListener("noyau:native-navigation", onNativeNav);
      window.removeEventListener("noyau:navigate-todo", onNavigateTodo);
      window.removeEventListener("noyau:navigate-note", onNavigateNote);
      window.removeEventListener("noyau:open-skills", onOpenSkills);
      window.removeEventListener("noyau:open-playbook", onOpenPlaybook);
      window.removeEventListener("noyau:navigate", onNavigate);
    };
  }, [openProjectMap, setMenu]);

  return {
    activeId,
    activeIdRef,
    setActiveId,
    view,
    setView,
    openAgentSession,
    selectedProjectId,
    setSelectedProjectId,
    mapProjectId,
    setMapProjectId,
    mapMode,
    mapScope,
    mapFocus,
    openProjectMap,
    skillsBackLabel,
    leaveSkills,
    skillsInitialScope,
    skillsInitialSkill,
    playbooksProject,
    setPlaybooksProject,
    playbookFocus,
  };
}
