// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../i18n.js";

// App iPhone/Android: whether the server holds this phone for alerts sent while the app is closed.
export function NativePushRow({ push, info, permission, label, onNotifications }) {
  const unavailable = { unpaired: tr("Noyau Connect n'est pas appairé sur ce serveur : un administrateur doit l'activer dans Administration › Noyau Connect."), offline: tr("Noyau Connect est hors ligne : les alertes app fermée reprendront à son retour."), none: tr("Ce serveur n'a ni clés Apple/Google ni Noyau Connect : alertes app fermée impossibles.") };
  const view = {
    checking: ["setting-muted", tr("Vérification…"), tr("Vérification de l'inscription de cet appareil.")],
    registered: ["setting-ok", tr("Inscrit"), tr("Cet appareil reçoit les alertes même app fermée.")],
    inactive: ["setting-warn", tr("À activer"), tr("Autorise les notifications pour recevoir les alertes même app fermée.")],
    unavailable: ["setting-error", tr("Relais indisponible"), unavailable[push.source] || unavailable.none],
    error: ["setting-warn", tr("À activer"), tr("Inscription impossible pour l'instant : réessaie.")],
  }[push.state] || [];
  const [chip, state, text] = view;
  const button = push.state === "registered" ? tr("Tester notification") : push.state === "unavailable" ? label : tr("Activer alertes");
  return <article className="setting-push-row"><span className="setting-symbol">◉</span><div><strong>{tr("Notifications agents")}</strong><small>{info || text}{push.state === "unavailable" && permission === "local" ? ` ${tr("Alertes locales actives quand l'app fonctionne.")}` : ""}</small></div><span className="setting-push-actions"><b className={chip} data-push-state={push.state}>{state}</b>{push.state !== "checking" && <button className={`ghost ${push.state === "registered" ? "active" : ""}`} onClick={onNotifications}>{button}</button>}</span></article>;
}
