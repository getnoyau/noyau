// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

// Desktop app (Electron, apps/desktop/app): native alerts, Dock or taskbar badge, click that opens the agent.
const desktop = typeof window !== "undefined" ? window.noyauDesktop : null;

// The excerpt the server kept for this turn (what the agent said or asks), when it is about this alert.
export function desktopAlertText(type, session, projectName = "", now = Date.now()) {
  const name = session?.name || tr("desktop.agent");
  const last = session?.lastAlert;
  const fresh = last?.excerpt && last.kind === type && now - Date.parse(last.at || "") < 10 * 60_000;
  const title = type === "waiting" ? tr(fresh && last.ask === "approval" ? "desktop.needsApproval" : "common.waitingReply", name) : tr("desktop.done", name);
  const body = fresh ? (projectName ? `${projectName} · ${last.excerpt}` : last.excerpt) : projectName || "";
  return { title, body };
}

export function desktopAgentAlert(type, session, projectName = "") {
  if (!desktop) return;
  const { title, body } = desktopAlertText(type, session, projectName);
  desktop.notify({ title, body, session: session?.id || null, urgent: type === "waiting" }).catch(() => {});
}

export function desktopBadge(sessions) {
  if (!desktop) return;
  desktop.setBadge(sessions.filter((session) => session.agentStatus?.state === "waiting").length).catch(() => {});
}

/** Click on an alert or noyau:// link: same path as mobile alerts. */
export function listenDesktopNavigation() {
  if (!desktop) return () => {};
  return desktop.onNavigate((detail) => window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { session: detail.session, view: detail.view || (detail.session ? null : "dashboard") } })));
}
