// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createSouffle, souffleMarkSvg, SOUFFLE_DONE_MS } from "./noyau-souffle.js";
import { tr } from "./i18n.js";
import "./noyau-loader.css";

// Moment the CSS preboot loop (index.html) started: startup resumes the same phase, with no visible seam.
// Read before React replaces the content of #root.
let bootStart = (() => {
  try { return document.querySelector('.preboot svg [data-part="core"]')?.getAnimations?.()[0]?.startTime ?? null; } catch { return null; }
})();
function bootPhase() {
  if (bootStart == null && typeof document !== "undefined") bootStart = document.timeline?.currentTime ?? null;
  return bootStart;
}

// Animated Noyau logo (B2 "Orbit"): state="loading" loops, state="done" settles the orbits then stops on the static logo.
// boot: follows the startup phase (preboot, splash screen, curtain); mounted as "done", it plays the finish from that phase.
export function NoyauLoader({ state = "loading", size = 40, className = "", onDone, boot = false }) {
  const host = useRef(null);
  const motion = useRef(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  // Under 32 px, no trail or glow: the drawing would look muddy.
  const markup = useMemo(() => ({ __html: souffleMarkSvg({ detail: size >= 32 }) }), [size >= 32]);

  useLayoutEffect(() => {
    const m = createSouffle(host.current.querySelector("svg"), boot ? { startTime: bootPhase() } : undefined);
    motion.current = m;
    if (state === "done" && !boot) m.destroy();
    return () => m.destroy();
    // The loop is only created on mount: a new state drives it below.
  }, [markup]);

  useEffect(() => {
    const m = motion.current;
    if (!m) return;
    if (state === "done") {
      if (m.state === "loading") m.done().then(() => doneRef.current?.());
      else doneRef.current?.();
    } else if (m.state !== "loading") m.restart();
  }, [state, markup]);

  return <span ref={host} className={`ny-loader ${className}`.trim()} style={{ "--ny-loader-size": `${size}px` }} aria-hidden="true" dangerouslySetInnerHTML={markup}/>;
}

// Keeps a loader on screen long enough for the logo finish.
// A flash load (< 250 ms) vanishes without the finish: it would delay content for nothing.
export function useLoaderExit(loading) {
  const [shown, setShown] = useState(loading);
  const since = useRef(loading ? Date.now() : 0);
  useEffect(() => {
    if (loading) { since.current = Date.now(); setShown(true); return undefined; }
    if (Date.now() - since.current < 250) { setShown(false); return undefined; }
    const timer = setTimeout(() => setShown(false), SOUFFLE_DONE_MS + 60);
    return () => clearTimeout(timer);
  }, [loading]);
  return loading || shown;
}

// Loading block: centered animated logo, discreet label below.
// overlay = on top of the incoming content, then fades; deferred = invisible for the first 200 ms.
export function NoyauLoading({ label, loading = true, size = 40, overlay = false, deferred = false, className = "" }) {
  const visible = useLoaderExit(loading);
  if (!visible) return null;
  return (
    <div className={`ny-loading${overlay ? " is-overlay" : ""}${deferred ? " is-deferred" : ""}${loading ? "" : " is-done"} ${className}`.trim()} role="status" aria-live="polite" aria-busy={loading} aria-label={label || tr("common.loading")}>
      <NoyauLoader state={loading ? "loading" : "done"} size={size}/>
      {label && <span className="ny-loading-label">{label}</span>}
    </div>
  );
}
