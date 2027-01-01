// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { GUIDE_CHANGED_EVENT, HELP_EVENT, TOUR_EVENT, autoTour, checklist, filterTopics, readGuide, writeGuide } from "./guide-logic.js";
import { checklistCopy, helpTopics } from "./guide-content.js";
import { TourHost, startTour } from "./tour.jsx";
import "./guide.css";
import { nativeDemoActive } from "../native-store.js";

export const openHelp = () => window.dispatchEvent(new Event(HELP_EVENT));
export const openSetup = (step) => window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: step || null } }));
const phoneScreen = () => window.matchMedia?.("(max-width: 759px)").matches || Boolean(globalThis.Capacitor?.isNativePlatform?.());
const typing = (element) => element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));

// Real onboarding state: engines (server), projects, agents, tour, phone.
export function useOnboarding(api, { projects, sessions, live = false }) {
  const [status, setStatus] = useState(null);
  const [guide, setGuide] = useState(() => readGuide(globalThis.localStorage));
  const load = useCallback(() => api("/api/setup/status").then(setStatus).catch(() => {}), [api]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [live, load]);
  useEffect(() => {
    const sync = () => setGuide(readGuide(localStorage));
    sync();
    window.addEventListener(GUIDE_CHANGED_EVENT, sync);
    return () => window.removeEventListener(GUIDE_CHANGED_EVENT, sync);
  }, []);
  return useMemo(() => checklist({ status, projects, sessions, guide }), [status, projects, sessions, guide]);
}

export function OnboardingChecklist({ state, onAction, compact = false }) {
  const actions = { engine: tr("common.connect"), project: tr("common.create"), agent: tr("common.launch"), tour: tr("common.start"), phone: tr("guide.seeHow") };
  const percent = Math.round((state.count / state.total) * 100);
  return <section className={`ny-onboard${compact ? " compact" : ""}`} aria-labelledby="ny-onboard-title">
    <header>
      <h3 id="ny-onboard-title">{tr("common.gettingStarted")}</h3>
      <span>{state.count === state.total ? tr("guide.allSetEverything") : tr("common.of", state.count, state.total)}</span>
    </header>
    <div className="ny-onboard-bar" role="progressbar" aria-label={tr("guide.gettingStartedProgress")} aria-valuemin={0} aria-valuemax={state.total} aria-valuenow={state.count}><i style={{ width: `${percent}%` }} /></div>
    <ul>
      {state.items.map((item) => {
        const [title, text] = checklistCopy(item.id);
        return <li key={item.id} className={item.done ? "done" : item.id === state.next ? "next" : ""} data-check={item.id}>
          <span className="ny-onboard-mark" aria-hidden="true">{item.done ? <AppIcon name="check" size={13} /> : null}</span>
          <span className="ny-onboard-text"><strong>{title}{item.done && <span className="ny-guide-sr"> · {tr("guide.done")}</span>}</strong>{!compact && <small>{item.id === "engine" && item.done ? state.engines.join(", ") : text}</small>}</span>
          {!item.done && <button type="button" className={item.id === state.next ? "primary" : "ghost"} onClick={() => onAction(item.id)}>{actions[item.id]}</button>}
        </li>;
      })}
    </ul>
  </section>;
}

function HelpPanel({ api, projects, sessions, onClose, onAction }) {
  const [query, setQuery] = useState("");
  const panel = useRef(null);
  const state = useOnboarding(api, { projects, sessions, live: true });
  const topics = useMemo(() => filterTopics(helpTopics(), query), [query]);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.querySelector("input")?.focus({ preventScroll: true });
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus?.({ preventScroll: true }); };
  }, [onClose]);
  const show = (tour) => { onClose(); setTimeout(() => startTour(tour), 80); };
  return createPortal(
    <div className="ny-help" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={panel} className="ny-help-panel" role="dialog" aria-modal="true" aria-labelledby="ny-help-title">
        <header className="ny-help-head">
          <h2 id="ny-help-title">{tr("common.helpGettingStarted")}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={tr("guide.closeHelp")}><AppIcon name="close" size={18} /></button>
        </header>
        <div className="ny-help-body">
          <OnboardingChecklist state={state} onAction={(id) => { onClose(); onAction(id); }} />
          <div className="ny-help-quick">
            <button type="button" onClick={() => show("welcome")}><AppIcon name="play" size={16} /><span><strong>{tr("common.guidedTour")}</strong><small>{tr("guide.everyScreen9Bubbles")}</small></span></button>
            <button type="button" onClick={() => { onClose(); openSetup(); }}><AppIcon name="settings" size={16} /><span><strong>{tr("common.setupAssistant")}</strong><small>{tr("guide.enginesProjectAgentPhone")}</small></span></button>
          </div>
          <label className="ny-help-search"><AppIcon name="search" size={15} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("guide.searchHelp")} aria-label={tr("guide.searchHelp")} /></label>
          <ul className="ny-help-topics" aria-label={tr("guide.cards")}>
            {topics.map((topic) => <li key={topic.id} className="ny-help-topic" data-topic={topic.id}>
              <span className="ny-help-topic-icon" aria-hidden="true"><AppIcon name={topic.icon} size={17} /></span>
              <div><h3>{topic.title}</h3><p>{topic.text}</p></div>
              {topic.tour
                ? <button type="button" className="ghost" onClick={() => show(topic.tour)} aria-label={tr("guide.showMe2", topic.title)}>{tr("guide.showMe")}</button>
                : topic.action && <button type="button" className="ghost" onClick={() => { onClose(); onAction(topic.action); }}>{tr("guide.seeHow")}</button>}
            </li>)}
            {!topics.length && <li className="ny-help-empty">{tr("guide.noCardMatches")}</li>}
          </ul>
        </div>
        <footer className="ny-help-foot"><span><kbd>?</kbd> {tr("guide.opensHelp")}</span><span><kbd>Ctrl K</kbd> {tr("guide.searchCommands2")}</span></footer>
      </section>
    </div>,
    document.body,
  );
}

// Mounted once by App: tour (auto start on first launch), help center, "?" key, phone seen.
export function GuideHost({ api, setupCompleted, view, projects, sessions, prepare, onAction }) {
  const [open, setOpen] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    const show = () => setOpen(true);
    const hide = () => setOpen(false);
    const onKey = (event) => {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey || typing(event.target) || typing(document.activeElement)) return;
      if (document.querySelector(".ny-tour, [role='dialog'][aria-modal='true']")) return;
      event.preventDefault(); setOpen(true);
    };
    window.addEventListener(HELP_EVENT, show);
    window.addEventListener(TOUR_EVENT, hide);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(HELP_EVENT, show); window.removeEventListener(TOUR_EVENT, hide); window.removeEventListener("keydown", onKey); };
  }, []);
  useEffect(() => {
    if (started.current || setupCompleted == null || view === "setup") return undefined;
    started.current = true;
    const id = autoTour({ search: location.search, setupCompleted, guide: readGuide(localStorage), webdriver: navigator.webdriver, hasOwnTour: nativeDemoActive() });
    if (!id) return undefined;
    let cancelled = false;
    let timer = null;
    // The server remembers the tour per profile: the phone app's local storage does not survive every launch.
    const known = id === "welcome" && !new URLSearchParams(location.search).get("tour")
      ? api("/api/setup/tour-seen").then((result) => Boolean(result?.seen), () => false)
      : Promise.resolve(false);
    known.then((seen) => {
      if (cancelled) return;
      if (seen) { writeGuide(localStorage, { tourSeen: true }); window.dispatchEvent(new Event(GUIDE_CHANGED_EVENT)); return; }
      timer = setTimeout(() => startTour(id), 900);
    });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [setupCompleted, view]);
  useEffect(() => {
    const sync = () => { if (readGuide(localStorage).tourSeen) api("/api/setup/tour-seen", { method: "POST" }).catch(() => {}); };
    window.addEventListener(GUIDE_CHANGED_EVENT, sync);
    return () => window.removeEventListener(GUIDE_CHANGED_EVENT, sync);
  }, [api]);
  useEffect(() => {
    if (!phoneScreen() || readGuide(localStorage).phoneSeen) return;
    api("/api/setup/phone-seen", { method: "POST" }).then(() => { writeGuide(localStorage, { phoneSeen: true }); window.dispatchEvent(new Event(GUIDE_CHANGED_EVENT)); }).catch(() => {});
  }, [api]);
  const close = useCallback(() => setOpen(false), []);
  return <>
    <TourHost prepare={prepare} />
    {open && <HelpPanel api={api} projects={projects} sessions={sessions} onClose={close} onAction={onAction} />}
  </>;
}

// "?" button: sidebar footer on desktop.
export function HelpButton({ className = "", label = false }) {
  return <button type="button" className={`ny-help-button ${className}`} data-tour="help" aria-label={tr("common.helpGettingStarted")} title={tr("guide.helpPress")} onClick={openHelp}><AppIcon name="help" size={label ? 18 : 16} />{label && <span>{tr("common.help")}</span>}</button>;
}
