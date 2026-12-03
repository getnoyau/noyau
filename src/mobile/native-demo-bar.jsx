// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect } from "react";
import { currentLanguage, tr } from "../i18n.js";
import { stopNativeDemo, takeNativeDemoTour } from "../native-store.js";

// App native en démo : rappel discret que les données sont fictives, et sortie vers l'écran de connexion.
export function NativeDemoBar({ onExit = () => stopNativeDemo() }) {
  useEffect(() => {
    if (!takeNativeDemoTour()) return undefined;
    const timer = setTimeout(() => import("../demo/demo-tour.js").then(({ startDemoTour }) => startDemoTour({ language: currentLanguage() })).catch(() => {}), 900);
    return () => clearTimeout(timer);
  }, []);
  return <aside className="native-demo-bar" role="note" aria-label={tr("Mode démo")}>
    <b>{tr("Démo")}</b><span>{tr("Données fictives")}</span>
    <button type="button" onClick={onExit}>{tr("Quitter la démo")}</button>
  </aside>;
}
