// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

// Desktop app (Electron, apps/desktop/app): native alerts, Dock or taskbar badge, click that opens the agent.
const desktop = typeof window !== "undefined" ? window.noyauDesktop : null;

export function desktopAgentAlert(type, session, projectName = "") {
  if (!desktop) return;
  const name = session?.name || tr("desktop.agent");
  const title = type === "waiting" ? tr("common.waitingReply", name) : tr("desktop.done", name);
  desktop.notify({ title, body: projectName || "", session: session?.id || null, urgent: type === "waiting" }).catch(() => {});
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
