// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { lazyComponent } from "../lazy-component.jsx";
import { tr } from "../i18n.js";
import { GUIDE_CHANGED_EVENT, HELP_EVENT, TOUR_EVENT, autoTour, readGuide, writeGuide } from "./guide-logic.js";
import { TourHost, startTour } from "./tour.jsx";
import "./guide.css";
import { nativeDemoActive } from "../native-store.js";

export const openHelp = () => window.dispatchEvent(new Event(HELP_EVENT));
const phoneScreen = () => window.matchMedia?.("(max-width: 759px)").matches || Boolean(globalThis.Capacitor?.isNativePlatform?.());
const typing = (element) => element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));

// Downloaded at idle, or when help opens: nothing of it shows before that.
export const HelpPanel = lazyComponent(() => import("./help-panel.jsx"), "HelpPanel");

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
