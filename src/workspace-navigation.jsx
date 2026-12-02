// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./workspace-navigation.css";
import "./mobile/mobile.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { useModules } from "./app-modules.js";
import { ATTENTION_STATES, sessionState } from "./shell/relative-time.js";
import { BottomSheet } from "./mobile/bottom-sheet.jsx";
import { newMenuGroups } from "./new-menu.jsx";
import { openHelp } from "./guide/help-center.jsx";
import { PREPARE_EVENT } from "./guide/guide-logic.js";
import { ThreadList } from "./mobile/thread-list.jsx";
import { NO_PROJECT } from "./mobile/thread-groups.js";
import { installViewportVars, subscribeKeyboard } from "./mobile/viewport.js";
import { backStack, listenBack } from "./mobile/back-stack.js";
import { installEdgeSwipe } from "./mobile/edge-swipe.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { PluginGlyph, usePluginNav } from "./plugin-views.jsx";
import { useUpdateAvailability } from "./admin/update-store.js";

// Téléphone : < 760 px. Au-delà, la coquille de bureau (barre latérale) prend le relais.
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

const ICONS = {
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  threads: <><path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.5 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /><path d="M8 9.5h8M8 12.5h5" /></>,
  projects: <path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  todos: <><rect x="4.5" y="4.5" width="15" height="15" rx="3" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  more: <><circle cx="6" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18" cy="12" r="1.4" /></>,
};
const DockIcon = ({ name }) => <svg className="ny-dock-icon" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;

const MORE_LINKS = [
  ["note", "Notes", "notes", "notes"],
  ["calendar", "Calendrier", "calendar", "calendar"],
  ["budget", "Budget", "finances", "budget"],
  ["basket", "Courses", "groceries", "groceries"],
  ["folder", "Projets et fichiers", "projects", "projects"],
  ["settings", "Réglages", "settings", null],
  ["lock", "Administration", "admin", "@admin"],
];

export function WorkspaceNavigation({ isAdmin = false, interactions = {}, projects = [], sessions = [], activeId, lastAgentId, view, projectId, onCloseProject, onAgent, onView, onProject, onNewAgent, onLogout, onCloseThread, projectIcon, agentIcon }) {
  const modules = useModules();
  const pluginNav = usePluginNav("more");
  const update = useUpdateAvailability();
  const updateDot = isAdmin && update.available;
  const phone = usePhone();
  const keyboard = useKeyboardOpen();
  const [screen, setScreen] = useState("");
  const [sheet, setSheet] = useState("");
  const [listProject, setListProject] = useState("");
  const returnTo = useRef("");

  const attention = useMemo(() => sessions.filter((item) => ATTENTION_STATES.includes(sessionState(item))).length, [sessions]);
  const closeSheet = useCallback(() => setSheet(""), []);
  const closeScreen = useCallback(() => setScreen(""), []);
  // Recherche d'agent ouverte depuis un fil : « Annuler » ramène à ce fil.
  const [fromThread, setFromThread] = useState(false);
  useEffect(() => { if (screen !== "threads") setFromThread(false); }, [screen]);
  const openThreads = useCallback((project = "") => { setSheet(""); setListProject(project); setScreen("threads"); }, []);
  const goView = (name) => { setSheet(""); setScreen(""); returnTo.current = ""; onView(name); };
  const openThread = (id) => { returnTo.current = screen === "threads" ? "threads" : ""; setScreen(""); setSheet(""); onAgent(id); };

  // Retour depuis un fil ouvert depuis la liste : on retrouve la liste, comme dans une messagerie.
  const previousActive = useRef(activeId);
  useEffect(() => {
    if (previousActive.current && !activeId && returnTo.current === "threads") setScreen("threads");
    if (!activeId) returnTo.current = "";
    previousActive.current = activeId;
  }, [activeId]);
  useEffect(() => { if (activeId) setScreen(""); }, [activeId]);
  // L'écran Agents recouvre la page : elle sort de l'ordre de tabulation et du lecteur d'écran tant qu'il est ouvert.
  useEffect(() => {
    const content = phone && screen === "threads" ? document.querySelector("main.content") : null;
    if (!content) return undefined;
    content.inert = true;
    return () => { content.inert = false; };
  }, [phone, screen]);

  // Retour (navigateur, Android, glissé iOS) à toutes les largeurs : vue → projet → fil, du plus récent au plus ancien ;
  // il ne quitte jamais Noyau tant qu'une de ces couches est ouverte.
  useBackLayer(view !== "dashboard", () => onView("dashboard"));
  useBackLayer(view === "projects" && Boolean(projectId), () => onCloseProject?.());
  useBackLayer(phone && Boolean(sheet), closeSheet);
  useBackLayer(phone && screen === "threads", closeScreen);
  useBackLayer(Boolean(activeId), () => onCloseThread?.());

  // Bouton retour Android : couche ouverte, sinon accueil, sinon l'app passe en arrière-plan.
  useEffect(() => {
    const stack = backStack();
    stack.setFallback(() => { if (view !== "dashboard") { onView("dashboard"); return true; } return false; });
    const stopListening = listenBack();
    let remove = null;
    if (globalThis.Capacitor?.isNativePlatform?.()) {
      import("@capacitor/app").then(({ App }) => App.addListener("backButton", () => { if (!stack.back()) App.minimizeApp?.(); })).then((handle) => { remove = handle; }).catch(() => {});
    }
    // iOS natif : ni bouton retour ni historique, le retour passe par le glissé depuis le bord gauche.
    const removeEdge = globalThis.Capacitor?.getPlatform?.() === "ios" ? installEdgeSwipe(() => stack.back()) : null;
    return () => { stopListening(); remove?.remove?.(); removeEdge?.(); };
  }, [phone, view, onView]);

  useEffect(() => {
    const chooseAgent = () => { openThreads(); setFromThread(true); setTimeout(() => document.querySelector(".ny-m-search input")?.focus(), 60); };
    const chooseProject = () => { setScreen(""); setSheet("projects"); };
    // Visite guidée : les écrans et feuilles du téléphone ne doivent pas masquer l'élément montré.
    const prepare = () => { setScreen(""); setSheet(""); };
    window.addEventListener(PREPARE_EVENT, prepare);
    window.addEventListener("noyau:choose-agent", chooseAgent);
    window.addEventListener("noyau:choose-project", chooseProject);
    return () => { window.removeEventListener(PREPARE_EVENT, prepare); window.removeEventListener("noyau:choose-agent", chooseAgent); window.removeEventListener("noyau:choose-project", chooseProject); };
  }, [openThreads]);

  useEffect(() => { document.documentElement.classList.toggle("ny-phone-screen", phone && Boolean(screen)); }, [phone, screen]);
  useEffect(() => () => document.documentElement.classList.remove("ny-phone-screen"), []);

  if (!phone) return null;

  const projectsTab = () => {
    const agent = sessions.find((item) => item.id === (activeId || lastAgentId));
    if (view === "projects" && !activeId && !screen) setSheet("projects");
    else if (agent?.projectId && projects.some((item) => item.id === agent.projectId) && view !== "projects") { setScreen(""); onProject(agent.projectId); }
    else goView("projects");
  };
  const here = (name) => !activeId && !screen && view === name ? "page" : undefined;
  const tabs = [
    { id: "home", label: tr("Accueil"), current: here("dashboard"), onClick: () => goView("dashboard") },
    { id: "threads", label: tr("Agents"), current: screen === "threads" ? "page" : undefined, onClick: () => (screen === "threads" ? setScreen("") : openThreads()), badge: attention },
    modules.projects !== false && { id: "projects", label: tr("Projets"), current: here("projects"), onClick: projectsTab },
    modules.todos !== false && { id: "todos", label: tr("Tâches"), current: here("todos"), onClick: () => goView("todos") },
    { id: "more", label: tr("Plus"), ariaLabel: updateDot ? tr("Plus · Noyau {0} disponible", update.version) : undefined, dot: updateDot, current: sheet === "more" ? "true" : undefined, onClick: () => setSheet("more") },
  ].filter(Boolean);
  const looseCount = sessions.filter((item) => !projects.some((project) => project.id === item.projectId)).length;

  return <>
    {screen === "threads" && <ThreadList sessions={sessions} projects={projects} activeId={activeId || lastAgentId} onOpen={openThread} onNew={onNewAgent ? () => { setScreen(""); onNewAgent(); } : null} agentIcon={agentIcon} initialProject={listProject} interactions={interactions} onCancel={fromThread ? closeScreen : null} />}
    <nav className={`workspace-dock ny-dock ${keyboard ? "keyboard-hidden" : ""} ${activeId && !screen ? "in-thread" : ""}`} aria-label={tr("Navigation principale")} style={{ "--ny-dock-count": tabs.length }}>
      {tabs.map((tab) => <button type="button" key={tab.id} data-tour={tab.id === "projects" || tab.id === "more" ? tab.id : undefined} aria-label={tab.badge ? `${tab.label} · ${tr("{0} à traiter", tab.badge)}` : tab.ariaLabel || tab.label} aria-current={tab.current} onClick={tab.onClick}>
        <span className="workspace-dock-icon"><DockIcon name={tab.id} />{tab.badge > 0 && <b className="ny-dock-badge">{tab.badge > 9 ? "9+" : tab.badge}</b>}{tab.dot && !tab.badge && <i className="ny-update-pin dock" aria-hidden="true" />}</span>
        <small>{tab.label}</small>
      </button>)}
    </nav>
    <BottomSheet open={sheet === "projects"} onClose={closeSheet} title={tr("Projets")}>
      <div className="ny-sheet-list">
        {projects.map((project) => { const count = sessions.filter((item) => item.projectId === project.id).length; return <button type="button" className="ny-sheet-row" key={project.id} onClick={() => { setSheet(""); setScreen(""); onProject(project.id); }}>
          <span className="ny-sheet-row-icon">{projectIcon ? projectIcon(project) : project.name?.slice(0, 1)}</span>
          <span className="ny-sheet-row-text"><b>{project.name}</b><small>{tr(count === 1 ? "{0} fil" : "{0} fils", count)}</small></span>
          <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>; })}
        {looseCount > 0 && <button type="button" className="ny-sheet-row" onClick={() => openThreads(NO_PROJECT)}>
          <span className="ny-sheet-row-icon"><AppIcon name="terminal" size={18} /></span>
          <span className="ny-sheet-row-text"><b>{tr("Sans projet")}</b><small>{tr(looseCount === 1 ? "{0} fil" : "{0} fils", looseCount)}</small></span>
          <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>}
        {!projects.length && <p className="ny-m-empty">{tr("Aucun projet disponible.")}</p>}
      </div>
      <button type="button" className="ny-sheet-secondary" onClick={() => goView("projects")}>{tr("Tous les projets et fichiers")}</button>
    </BottomSheet>
    <BottomSheet open={sheet === "more"} onClose={closeSheet} title={tr("Plus")}>
      <div className="ny-sheet-list">
        {onNewAgent && <button type="button" className="ny-sheet-row" onClick={() => setSheet("new")}><span className="ny-sheet-row-icon accent"><AppIcon name="plus" size={18} /></span><span className="ny-sheet-row-text"><b>{tr("Nouveau")}</b><small>{tr("Agent, équipe, playbook, tâche…")}</small></span><svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>}
        {MORE_LINKS.filter(([, , , module]) => (module === "@admin" ? isAdmin : !module || modules[module] !== false)).map(([icon, label, target]) => <button type="button" className="ny-sheet-row" key={target} aria-current={here(target)} onClick={() => goView(target)}>
          <span className="ny-sheet-row-icon"><AppIcon name={icon} size={18} /></span><span className="ny-sheet-row-text"><b>{tr(label)}{target === "admin" && updateDot && <i className="ny-update-pin inline" aria-hidden="true" />}</b>{target === "admin" && updateDot && <small>{tr("Noyau {0} disponible", update.version)}</small>}</span>
          <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>)}
        {pluginNav.map((item) => <button type="button" className="ny-sheet-row" key={item.id} aria-current={here(item.id)} onClick={() => goView(item.id)}>
          <span className="ny-sheet-row-icon"><PluginGlyph plugin={item.plugin} size={18} /></span><span className="ny-sheet-row-text"><b>{item.title}</b></span>
          <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>)}
        <button type="button" className="ny-sheet-row" data-tour="help" onClick={() => { setSheet(""); openHelp(); }}>
          <span className="ny-sheet-row-icon"><AppIcon name="help" size={18} /></span><span className="ny-sheet-row-text"><b>{tr("Aide et prise en main")}</b></span>
          <svg className="ny-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      </div>
      {onLogout && <button type="button" className="ny-sheet-secondary danger" onClick={() => { setSheet(""); onLogout(); }}>{tr("Se déconnecter")}</button>}
    </BottomSheet>
    <BottomSheet open={sheet === "new"} onClose={closeSheet} title={tr("Nouveau")}>
      <div className="ny-sheet-list">
        {newMenuGroups().flatMap((group) => group.items).map((item) => <button type="button" className="ny-sheet-row" key={item.id} data-new={item.id} onClick={() => { setSheet(""); setScreen(""); if (item.id === "agent") onNewAgent?.(); else window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: item.id } })); }}>
          <span className="ny-sheet-row-icon"><AppIcon name={item.icon} size={18} /></span><span className="ny-sheet-row-text"><b>{item.label}</b><small>{item.hint}</small></span>
        </button>)}
      </div>
    </BottomSheet>
  </>;
}
