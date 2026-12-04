// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../i18n.js";

// App iPhone/Android: whether the server holds this phone for alerts sent while the app is closed.
export function NativePushRow({ push, info, permission, label, onNotifications }) {
  const unavailable = { unpaired: tr("native.noyauConnectNotPairedServer"), offline: tr("native.noyauConnectOfflineAlertsApp"), none: tr("native.serverHasNeitherAppleGoogle") };
  const view = {
    checking: ["setting-muted", tr("common.verifying"), tr("native.checkingDevicesRegistration")],
    registered: ["setting-ok", tr("native.registered"), tr("native.deviceGetsAlertsEvenWhen")],
    inactive: ["setting-warn", tr("native.turn"), tr("native.allowNotificationsGetAlertsEven")],
    unavailable: ["setting-error", tr("native.relayUnavailable"), unavailable[push.source] || unavailable.none],
    error: ["setting-warn", tr("native.turn"), tr("native.registrationFailedNowTryAgain")],
  }[push.state] || [];
  const [chip, state, text] = view;
  const button = push.state === "registered" ? tr("common.testNotification") : push.state === "unavailable" ? label : tr("common.enableAlerts");
  return <article className="setting-push-row"><span className="setting-symbol">◉</span><div><strong>{tr("common.agentNotifications")}</strong><small>{info || text}{push.state === "unavailable" && permission === "local" ? ` ${tr("native.localAlertsWhileAppRunning")}` : ""}</small></div><span className="setting-push-actions"><b className={chip} data-push-state={push.state}>{state}</b>{push.state !== "checking" && <button className={`ghost ${push.state === "registered" ? "active" : ""}`} onClick={onNotifications}>{button}</button>}</span></article>;
}
