// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n.js";
import { GUIDE_CHANGED_EVENT, PREPARE_EVENT, STEP_TARGETS, TOUR_EVENT, placeBubble, reachableTarget, resolveTarget, tourSteps, writeGuide } from "./guide-logic.js";
import { NO_THREAD_TEXT, stepCopy } from "./guide-content.js";

const WAIT_MS = 2600;
const PAD = 6;
const phoneScreen = () => window.matchMedia?.("(max-width: 759px)").matches;

// Voile percé à l'endroit de la cible (evenodd), arrondi comme le projecteur.
const cutout = ({ left, top, width, height }, r = 10) => `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${left + r} ${top}H${left + width - r}Q${left + width} ${top} ${left + width} ${top + r}V${top + height - r}Q${left + width} ${top + height} ${left + width - r} ${top + height}H${left + r}Q${left} ${top + height} ${left} ${top + height - r}V${top + r}Q${left} ${top} ${left + r} ${top}Z")`;

export function startTour(id) { window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: { id } })); }

// Visite guidée : bulle ancrée sur le vrai élément (data-tour), projecteur autour, Suivant / Retour / Passer.
export function TourHost({ prepare }) {
  const [tour, setTour] = useState(null);
  const [target, setTarget] = useState({ state: "idle" });
  const [place, setPlace] = useState(null);
  const bubble = useRef(null);
  const primary = useRef(null);
  const opener = useRef(null);
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;

  const close = useCallback((finished) => {
    setTour((current) => {
      if (current) {
        writeGuide(localStorage, { tourSeen: true, ...(finished && current.id === "welcome" ? { tourDone: true } : {}) });
        window.dispatchEvent(new Event(GUIDE_CHANGED_EVENT));
      }
      return null;
    });
    setTarget({ state: "idle" }); setPlace(null);
    setTimeout(() => opener.current?.focus?.(), 0);
  }, []);

  useEffect(() => {
    const onTour = (event) => {
      const steps = tourSteps(event.detail?.id);
      if (!steps.length) return;
      opener.current = document.activeElement;
      setTour({ id: event.detail.id, steps, index: 0, key: Date.now() });
    };
    window.addEventListener(TOUR_EVENT, onTour);
    return () => window.removeEventListener(TOUR_EVENT, onTour);
  }, []);

  const stepId = tour?.steps[tour.index];

  // À chaque étape : aller sur le bon écran, puis attendre que l'ancre soit visible.
  useEffect(() => {
    if (!stepId) return undefined;
    const view = STEP_TARGETS[stepId].prepare;
    const detail = { view, ok: true };
    window.dispatchEvent(new CustomEvent(PREPARE_EVENT, { detail }));
    const ready = (prepareRef.current ? prepareRef.current(view) !== false : true) && detail.ok;
    setTarget({ state: "waiting" }); setPlace(null);
    const started = Date.now();
    let timer = 0;
    const look = () => {
      const shown = resolveTarget(stepId, document);
      const found = shown || resolveTarget(stepId, document, reachableTarget);
      if (found) {
        found.element.scrollIntoView?.({ block: shown ? "nearest" : "center", inline: "nearest" });
        setTarget({ state: "found", element: found.element, anchor: found.anchor });
        return;
      }
      if (Date.now() - started > (ready ? WAIT_MS : 300)) { setTarget({ state: "missing", noThread: !ready }); return; }
      timer = setTimeout(look, 120);
    };
    timer = setTimeout(look, 60);
    return () => clearTimeout(timer);
  }, [stepId, tour?.key, tour?.index]);

  // Suit la cible (défilement, redimensionnement, animation d'ouverture).
  const measure = useCallback(() => {
    if (!bubble.current) return;
    const size = { width: bubble.current.offsetWidth, height: bubble.current.offsetHeight };
    const viewport = { width: innerWidth, height: innerHeight };
    if (target.state !== "found" || !target.element.isConnected) { setPlace({ side: "center", spot: null, ...placeBubble({ left: 0, top: 0, width: viewport.width, height: viewport.height }, size, viewport) }); return; }
    const box = target.element.getBoundingClientRect();
    const spot = { left: box.left - PAD, top: box.top - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 };
    setPlace({ spot, ...placeBubble(spot, size, viewport) });
  }, [target]);
  useLayoutEffect(() => { if (tour && target.state !== "waiting") measure(); }, [tour, target, measure]);
  useEffect(() => {
    if (!tour || target.state !== "found") return undefined;
    const timer = setInterval(measure, 300);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { clearInterval(timer); window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [tour, target, measure]);

  useEffect(() => { if (place && target.state !== "waiting") primary.current?.focus({ preventScroll: true }); }, [stepId, target.state, Boolean(place)]);

  const go = useCallback((delta) => setTour((current) => {
    if (!current) return current;
    const index = current.index + delta;
    if (index < 0) return current;
    if (index >= current.steps.length) { setTimeout(() => close(true), 0); return current; }
    return { ...current, index };
  }), [close]);

  useEffect(() => {
    if (!tour) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(false); }
      else if (event.key === "ArrowRight") { event.preventDefault(); go(1); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tour, go, close]);

  if (!tour) return null;
  const copy = stepCopy(stepId, { phone: phoneScreen(), anchor: target.anchor });
  const last = tour.index === tour.steps.length - 1;
  const single = tour.steps.length === 1;
  const hidden = target.state === "waiting" || !place;
  return createPortal(
    <div className={`ny-tour${hidden ? " waiting" : ""}`} data-step={stepId}>
      <div className="ny-tour-veil" aria-hidden="true" style={place?.spot ? { clipPath: cutout(place.spot) } : undefined} />
      {place?.spot && <div className="ny-tour-spot" aria-hidden="true" style={{ left: place.spot.left, top: place.spot.top, width: place.spot.width, height: place.spot.height }} />}
      <section ref={bubble} className={`ny-tour-bubble side-${place?.side || "center"}`} role="dialog" aria-modal="true" aria-labelledby="ny-tour-title" aria-describedby="ny-tour-text" style={place ? { left: place.left, top: place.top } : { visibility: "hidden" }}>
        <header>
          {!single && <span className="ny-tour-count">{tr("common.of", tour.index + 1, tour.steps.length)}</span>}
          <button type="button" className="ny-tour-skip" onClick={() => close(false)}>{single ? tr("common.close") : tr("guide.skipTour")}</button>
        </header>
        <h2 id="ny-tour-title">{copy.title}</h2>
        <p id="ny-tour-text">{copy.text}</p>
        {target.state === "missing" && <p className="ny-tour-note">{target.noThread ? NO_THREAD_TEXT() : tr("guide.elementNotVisibleScreenRight")}</p>}
        {!single && <div className="ny-tour-dots" aria-hidden="true">{tour.steps.map((id, index) => <i key={id} className={index === tour.index ? "on" : index < tour.index ? "done" : ""} />)}</div>}
        <footer>
          {tour.index > 0 && <button type="button" className="ghost" onClick={() => go(-1)}>{tr("common.back")}</button>}
          <button ref={primary} type="button" className="primary" onClick={() => go(1)}>{last ? (single ? tr("common.got") : tr("common.finish")) : tr("common.next")}</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
