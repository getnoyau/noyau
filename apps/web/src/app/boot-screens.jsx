// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isNative, openWireGuard, nativeWireGuardConfigured, wireGuardOpensStore } from "../native-mobile.js";
import { OfflineConnect } from "../offline/offline-home.jsx";
import { tr } from "../i18n.js";
import { NoyauLoader, NoyauLoading } from "../noyau-loader.jsx";
import { authServerHost } from "./auth-screens.jsx";

export function Boot({ percent, step, offline, detail, attempts, nextRetryAt, onRetry, onReset, onEnterOffline }) {
  const [vpnError, setVpnError] = useState("");
  const shownAt = useRef(0);
  // Effet de mise en page : le rideau se monte dans le même rendu que le départ de cet écran, sans image de l'app entre les deux.
  useLayoutEffect(() => {
    if (offline) { shownAt.current = 0; return undefined; }
    if (!shownAt.current) shownAt.current = Date.now();
    // Démarrage éclair : pas de rideau, il retarderait l'app pour rien.
    return () => { if (shownAt.current && Date.now() - shownAt.current > 250) window.dispatchEvent(new Event("noyau:boot-done")); };
  }, [offline]);
  if (offline) return <div className="ny-offline-screen"><OfflineConnect detail={detail} attempts={attempts} native={isNative} address={authServerHost()} nextRetryAt={nextRetryAt} onSettings={isNative ? () => window.dispatchEvent(new Event("noyau:configure-native")) : undefined} wireGuardError={vpnError} onRetry={onRetry} onReset={onReset} onEnterOffline={onEnterOffline} wireGuardStore={wireGuardOpensStore()} onWireGuard={nativeWireGuardConfigured() ? () => { setVpnError(""); openWireGuard().catch((error) => setVpnError(error.message)); } : undefined} /></div>;
  return (
    <div className="boot">
      <BootContent step={step} percent={percent} />
    </div>
  );
}

function BootContent({ step, percent, state = "loading", onDone }) {
  return (
    <div className="boot-content" role="status" aria-busy={state === "loading"}>
      <NoyauLoader boot size={56} state={state} onDone={onDone} />
      <strong>{tr("common.noyau")}</strong>
      <small className="boot-step">{step}{percent != null && <span className="boot-percent"> · {Math.round(percent)} %</span>}</small>
    </div>
  );
}

// Vue chargée à la demande : le logo n'apparaît qu'au-delà de 200 ms, un chargement éclair ne clignote pas.
export function LazyViewLoading() {
  return <NoyauLoading deferred size={36} className="lazy-view-loading" />;
}

// Fin du démarrage : l'écran reste le temps que les orbites se referment, puis s'efface sur l'app.
export function BootCurtain() {
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const close = () => setClosing(true);
    window.addEventListener("noyau:boot-done", close);
    return () => window.removeEventListener("noyau:boot-done", close);
  }, []);
  if (!closing) return null;
  return <div className="boot boot-curtain" aria-hidden="true"><BootContent step={tr("common.ready")} state="done" onDone={() => setTimeout(() => setClosing(false), 60)} /></div>;
}
