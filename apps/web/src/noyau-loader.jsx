// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createSouffle, souffleMarkSvg, SOUFFLE_DONE_MS } from "./noyau-souffle.js";
import { tr } from "./i18n.js";
import "./noyau-loader.css";

// Instant où la boucle du pré-démarrage CSS (index.html) a commencé : le démarrage reprend la même phase, sans raccord visible.
// Lu avant que React ne remplace le contenu de #root.
let bootStart = (() => {
  try { return document.querySelector('.preboot svg [data-part="core"]')?.getAnimations?.()[0]?.startTime ?? null; } catch { return null; }
})();
function bootPhase() {
  if (bootStart == null && typeof document !== "undefined") bootStart = document.timeline?.currentTime ?? null;
  return bootStart;
}

// Logo Noyau animé (B2 « Orbite ») : state="loading" en boucle, state="done" pose les orbites puis s'arrête sur le logo statique.
// boot : suit la phase du démarrage (pré-démarrage, écran de démarrage, rideau) ; monté en "done", il joue alors la fin depuis cette phase.
export function NoyauLoader({ state = "loading", size = 40, className = "", onDone, boot = false }) {
  const host = useRef(null);
  const motion = useRef(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  // Sous 32 px, ni traînée ni halo : le dessin resterait pâteux.
  const markup = useMemo(() => ({ __html: souffleMarkSvg({ detail: size >= 32 }) }), [size >= 32]);

  useLayoutEffect(() => {
    const m = createSouffle(host.current.querySelector("svg"), boot ? { startTime: bootPhase() } : undefined);
    motion.current = m;
    if (state === "done" && !boot) m.destroy();
    return () => m.destroy();
    // La boucle ne se recrée qu'au montage : un nouveau state la pilote ci-dessous.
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

// Garde un chargement à l'écran le temps de la fin du logo.
// Un chargement éclair (< 250 ms) disparaît sans fin : elle retarderait le contenu pour rien.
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

// Bloc de chargement : logo animé centré, libellé discret dessous.
// overlay = par-dessus le contenu qui arrive, puis fondu ; deferred = invisible les 200 premières ms.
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
