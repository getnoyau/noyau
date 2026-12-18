// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";
import { agentAlertTitle, agentAlertBody } from "../../../packages/shared/agent-alerts.js";
export const localAlertKey = (server, profileId) => `noyau:local-alerts:${server}:${profileId}`;
export const backgroundAlertKey = (server, profileId) => `noyau:background-alerts:${server}:${profileId}`;
// The app stays awake via location and notifies itself, without an APNs key.
// requestLocation false (silent upgrade at launch): only proceeds when the location permission was already granted, never prompts.
export async function enableBackgroundAgentAlerts({ profileId, server, deviceId, api, plugin, storage, requestLocation = true }) {
  if (!profileId || !server || !deviceId) return false;
  let status;
  try { status = await plugin.status(); } catch { return false; } // App installed without the native module.
  if (!requestLocation && !["always", "whenInUse"].includes(status?.location)) return false;
  const { token, cursor } = await api("/api/mobile/background-alerts", { method: "POST", body: JSON.stringify({ deviceId, platform: "ios" }) });
  await plugin.enable({ server, token, cursor, requestLocation });
  storage.setItem(backgroundAlertKey(server, profileId), "1");
  return true;
}
export async function enableLocalAgentAlerts({ profileId, server, storage, notifications }) {
  if (!profileId || !server) throw new Error(tr("native.profileRequiredAlerts"));
  const permission = await notifications.requestPermissions();
  if (permission.display !== "granted") throw new Error(tr("native.notificationsTurnedOffPhoneSettings"));
  storage.setItem(localAlertKey(server, profileId), "1");
}
export async function sendLocalAgentAlert({ profileId, server, sessionId, agentName, projectName, type, storage, notifications, randomId }) {
  if (!profileId || !server || !sessionId || type !== "done" || storage.getItem(localAlertKey(server, profileId)) !== "1") return false;
  if ((await notifications.checkPermissions()).display !== "granted") return false;
  await notifications.schedule({ notifications: [{ id: randomId(), title: agentAlertTitle(projectName, agentName), body: agentAlertBody(type, agentName), extra: { module: "agent", session: sessionId } }] });
  return true;
}
