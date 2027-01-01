// SPDX-License-Identifier: AGPL-3.0-only
// The help window and the getting-started list: loaded on demand, unlike help-center.jsx, which listens from the start.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { GUIDE_CHANGED_EVENT, checklist, filterTopics, readGuide } from "./guide-logic.js";
import { checklistCopy, helpTopics } from "./help-topics.js";
import { startTour } from "./tour.jsx";

const openSetup = (step) => window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: step || null } }));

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

export function HelpPanel({ api, projects, sessions, onClose, onAction }) {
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
