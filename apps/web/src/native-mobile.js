// SPDX-License-Identifier: AGPL-3.0-only
import { forgetNativeCredentials } from "./session-token.js";
import { tr } from "./i18n.js";
import { secureStorageSettled } from "./secure-storage.js";
import { Capacitor, CapacitorCookies, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { pinnedRead } from "./native-pinned-fetch.js";
import { createPinnedSocket, originOf, usesNativeSocket } from "./native-socket.js";
import { shareProjectFile } from "./project-file-transport.js";
import { saveAndShareRelease } from "./native-release-download.js";
import { pushActiveKey, registerPushToken, reportPushFailure, restorePush } from "./native-push-client.js";
import { localAlertKey, backgroundAlertKey, enableBackgroundAgentAlerts, enableLocalAgentAlerts, sendLocalAgentAlert } from "./local-agent-alerts.js";
import { App } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Browser } from "@capacitor/browser";
import { Share } from "@capacitor/share";
import { Preferences } from "@capacitor/preferences";
import { PushNotifications } from "@capacitor/push-notifications";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { saveWireGuardConfiguration, validateNativeServer, wireGuardConfigured } from "./native-connection.js";
import { knownServer, recoverPin, switchServerSession } from "./known-servers.js";
import { nativePairing } from "./wifi-pairing-native.js";
import { parseWidgetUrl } from "./widget-links.js";
import { reminderPermission } from "./plugins/reminder-permission.js";
import { STORE_BUILD } from "./native-store.js";
import { homeFetch, isHomeServer, openHomeSocket } from "./noyau-home-e2e.js";
import { desktopE2eSocket } from "./desktop-e2e-socket.js";
import { runTarget } from "./playbook-links.js";

export const isNative = Capacitor.isNativePlatform();
export function nativeServer() {
  const stored = isNative ? localStorage.getItem("noyau:native-server") || "" : "";
  if (stored) return stored;
  if (typeof location !== "undefined" && location.origin && /^https?:/.test(location.origin) && !location.origin.includes("localhost")) {
    return location.origin;
  }
  return isNative ? "" : location.origin;
}
export function saveNativeServer(value, { wireGuard } = {}) {
  const origin = validateNativeServer(value);
  switchServerSession(nativeServer(), origin);
  localStorage.setItem("noyau:native-server", origin);
  void recoverPin(origin, nativePairing());
  if (!STORE_BUILD && typeof wireGuard === "boolean") saveWireGuardConfiguration(origin, wireGuard);
}

export function nativeWireGuardConfigured() { return isNative && !STORE_BUILD && wireGuardConfigured(nativeServer()); }
export function wireGuardOpensStore() { return isNative && Capacitor.getPlatform() === "ios"; }
export async function nativeNetworkStatus() { return isNative ? Network.getStatus() : { connected: navigator.onLine, connectionType: navigator.onLine ? "unknown" : "none" }; }
export async function shareNativeCertificate() {
  if (!isNative) throw new Error(tr("native.certificateAvailableOnlyNativeApp"));
  const response = await fetch("/native-home-ca.cer"); if (!response.ok) throw new Error(tr("native.noyauCertificateIncludedApp"));
  const bytes = new Uint8Array(await response.arrayBuffer()); if (bytes.length < 100 || bytes.length > 20000) throw new Error(tr("native.invalidNoyauCertificate"));
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  const file = await Filesystem.writeFile({ path: "noyau-local-ca.cer", data: btoa(binary), directory: Directory.Cache });
  await Share.share({ title: tr("native.noyauLocalCaCertificate"), files: [file.uri], dialogTitle: tr("native.saveNoyauCertificateFiles") });
}
export function socketOrigin() { return nativeServer().replace(/^https:/, "wss:").replace(/^http:/, "ws:"); }
const nativeSocket = registerPlugin("NoyauSocket");
const demoActive = () => typeof document !== "undefined" && document.documentElement.dataset.demo === "true";
const sameServer = (url) => { try { return new URL(String(url).replace(/^ws/, "http")).origin === nativeServer(); } catch { return false; } };
// The WebView's own WebSocket only trusts system authorities (native-socket.js: which sockets go around it).
const hasAndroidSocket = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("NoyauSocket");
// An iOS app whose socket takes every app path says so with `capabilities`: older ones take terminals only.
const iosCarriesAppSockets = () => Boolean(Capacitor.PluginHeaders?.find((plugin) => plugin.name === "NoyauSocket")?.methods?.some((method) => method.name === "capabilities"));
// The server built into the app, which only the app knows (native-home.json is not part of the page it loads).
// Null until the app says it: older apps never do.
let bundledHome = null;
const refusedByPlugin = new Set();
if (iosCarriesAppSockets()) nativeSocket.capabilities().then((answer) => { bundledHome = answer?.home ?? null; }).catch(() => {});
const isPinned = (url) => { try { return Boolean(knownServer(new URL(String(url).replace(/^ws/, "http")).origin)?.pin); } catch { return false; } };
const needsNativeSocket = (url) => usesNativeSocket(url, { platform: Capacitor.getPlatform(), hasAndroidSocket: hasAndroidSocket(), iosCarriesAppSockets: iosCarriesAppSockets(), pinned: isPinned(url), bundledHome, refused: refusedByPlugin.has(originOf(url)) });
// An Android app from before that socket: its live link may never open (a computer paired by its key), so messages
// then go by HTTP.
if (isNative && Capacitor.getPlatform() === "android") void recoverPin(nativeServer(), nativePairing());
export const lacksAppSockets = () => isNative && Capacitor.getPlatform() === "android" && !hasAndroidSocket();
function deviceSocket(url) {
  if (!isNative || demoActive() || !needsNativeSocket(url)) return new WebSocket(url);
  return createPinnedSocket(url, { plugin: nativeSocket, id: crypto.randomUUID(), states: WebSocket, onRefused: () => refusedByPlugin.add(originOf(url)) });
}
// App WebSockets (terminal, voice): through the Noyau Connect end-to-end channel when the server is reached via the relay.
export function openAppSocket(url) {
  if (demoActive()) return deviceSocket(url);
  if (!isNative) return desktopE2eSocket(url) || deviceSocket(url);
  if (nativeServer() && isHomeServer(nativeServer()) && sameServer(url)) return openHomeSocket(nativeServer(), url, deviceSocket);
  return deviceSocket(url);
}
export const openTerminalSocket = (url) => openAppSocket(url);
export async function nativeSocketUrl(path, query = "") {
  if (demoActive()) return `${path}${query ? `?${query}` : ""}`;
  if (!isNative) return `${socketOrigin()}${path}${query ? `?${query}` : ""}`;
  const token = typeof localStorage !== "undefined" ? (localStorage.getItem("noyau:token") || localStorage.getItem("token")) : null;
  const response = await fetch("/api/mobile/ws-ticket", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "X-Noyau-Profile": localStorage.getItem("noyau:profile") || "", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ path }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(tr("native.reconnectAppServerOpenAgent"));
  const { ticket } = await response.json(); const parameters = new URLSearchParams(query); parameters.set("ticket", ticket);
  return `${socketOrigin()}${path}?${parameters}`;
}

if (isNative) {
  const original = window.fetch.bind(window);
  window.fetch = (input, options) => {
    // Demo: apps/web/src/demo already answers /api, no server to reach.
    if (demoActive()) return original(input, options);
    const path = typeof input === "string" ? input : null;
    if (path && /^\/(?:api\/|version\.json|noyau-ca\.cer)/.test(path)) {
      if (!nativeServer()) return Promise.reject(new Error(tr("native.setUpNoyauServerApp")));
      input = nativeServer() + path; options = { credentials: "include", ...options };
    }
    const plain = (target, init) => {
      if (["ios", "android"].includes(Capacitor.getPlatform()) && nativeServer()) {
        try { return pinnedRead(target, init, { request: CapacitorHttp.request, origin: nativeServer(), originalFetch: original }); } catch (error) { return Promise.reject(error); }
      }
      return original(target, init);
    };
    // Noyau Connect: the relay terminates TLS, so requests to the instance travel inside the end-to-end channel instead.
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    if (nativeServer() && target && isHomeServer(nativeServer()) && sameServer(target)) return homeFetch(nativeServer(), input, options, plain);
    return plain(input, options);
  };
  Network.addListener("networkStatusChange", () => window.dispatchEvent(new Event("noyau:network-return")));
  App.addListener("appStateChange", ({ isActive }) => { window.dispatchEvent(new CustomEvent("noyau:app-state", { detail: { isActive } })); if (isActive) window.dispatchEvent(new Event("noyau:network-return")); });
  // Widget and Live Activity taps: queued so a cold start keeps the action until the app is ready to route it.
  const widgetLink = (url) => { const action = parseWidgetUrl(url); if (!action) return; (window.__noyauWidgetActions ||= []).push(action); window.dispatchEvent(new CustomEvent("noyau:widget-action", { detail: action })); };
  App.addListener("appUrlOpen", ({ url }) => widgetLink(url));
  App.getLaunchUrl().then((launch) => widgetLink(launch?.url)).catch(() => {});
  // Notification taps: queued like widget actions, since a tap that cold-starts the app fires before the screens listen.
  const navigate = (detail) => { window.__noyauNativeNavigation = detail; window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail })); };
  const serverTarget = (url, sessionId) => { const target = new URL(url || "/", location.origin); const session = target.searchParams.get("session") || sessionId || null; return { view: target.searchParams.get("view") || "dashboard", session, ...runTarget(target.searchParams) }; };
  LocalNotifications.addListener("localNotificationActionPerformed", ({ notification }) => { const extra = notification.extra || {}; if (extra.module === "groceries") navigate({ view: "groceries" }); else if (extra.module === "agent" && extra.session) navigate({ session: extra.session }); else if (extra.module === "plugin" && /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(extra.view || "")) navigate({ view: extra.view }); else if (extra.module === "server") navigate(serverTarget(extra.url)); });
  PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => navigate(serverTarget(notification.data?.url, notification.data?.sessionId)));
}

export function nativeLocalAlertsEnabled(profileId) { return Boolean(isNative && profileId && localStorage.getItem(localAlertKey(nativeServer(), profileId)) === "1"); }
export async function enableNativeLocalAlerts(profileId) {
  if (!isNative) throw new Error(tr("native.nativeNotificationsUnavailable"));
  return enableLocalAgentAlerts({ profileId, server: nativeServer(), storage: localStorage, notifications: LocalNotifications });
}
const backgroundAlerts = registerPlugin("NoyauBackgroundAlerts");
export function nativeBackgroundAlertsEnabled(profileId) { return Boolean(isNative && profileId && localStorage.getItem(backgroundAlertKey(nativeServer(), profileId)) === "1"); }
export async function enableNativeBackgroundAlerts(api, profileId, deviceId, { requestLocation = true } = {}) {
  // Store app: no background location (rejected by App Review for this use).
  if (!isNative || STORE_BUILD || Capacitor.getPlatform() !== "ios") return false;
  return enableBackgroundAgentAlerts({ profileId, server: nativeServer(), deviceId, api, plugin: backgroundAlerts, storage: localStorage, requestLocation });
}
// An updated app turns on polling by itself if alerts were already accepted, never asking for location at launch.
export async function upgradeNativeBackgroundAlerts(api, profileId, deviceId) {
  if (!nativeLocalAlertsEnabled(profileId) || nativeBackgroundAlertsEnabled(profileId)) return false;
  return enableNativeBackgroundAlerts(api, profileId, deviceId, { requestLocation: false });
}
export async function scheduleNativeAgentAlert(profileId, sessionId, type, agentName, projectName) {
  if (!isNative) return false;
  // In the background native polling takes over: no duplicate.
  if (document.hidden && nativeBackgroundAlertsEnabled(profileId)) return false;
  return sendLocalAgentAlert({ profileId, server: nativeServer(), sessionId, type, agentName, projectName, storage: localStorage, notifications: LocalNotifications, randomId: () => crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
}
const pushContext = (api, deviceId) => ({ api, platform: Capacitor.getPlatform(), deviceId, plugin: PushNotifications, storage: localStorage, server: nativeServer() });
export async function enableNativePush(api, deviceId) {
  const platform = Capacitor.getPlatform(); const status = await api("/api/mobile/push-status");
  if (!status.configured[platform]) throw new Error(tr("native.serverPushNotConfigured"));
  const permission = await PushNotifications.requestPermissions(); if (permission.receive !== "granted") { await reportPushFailure(api, "permission", platform, deviceId, permission.receive); return false; }
  await registerPushToken(pushContext(api, deviceId)); return true;
}
// At launch: state of server push for this phone, re-sending the token when iOS/Android already allow notifications.
// registered: server holds this phone; inactive: permission still to grant; unavailable: the server cannot send (no keys, Noyau Connect unpaired or offline).
export async function restoreNativePush(api, deviceId) { return isNative ? restorePush(pushContext(api, deviceId)) : null; }

// Phone paired with the former built-in Courses page: revoked on logout (the route answers until the store review).
const deviceKey = (profileId) => `noyau-grocery-device-${nativeServer() || "unpaired"}-${profileId}`;
async function loadGroceryDevice(profileId) { try { return JSON.parse((await Preferences.get({ key: deviceKey(profileId) })).value); } catch { return null; } }
export async function forgetNativeSession(profileId, deviceId, { beforeClear } = {}) {
  if (!isNative) return;
  const device = await loadGroceryDevice(profileId);
  if (device?.id) await fetch(`/api/groceries/devices/${encodeURIComponent(device.id)}`, { method: "DELETE", credentials: "include", headers: { "X-Noyau-Profile": profileId } }).catch(() => {});
  if (deviceId) await fetch("/api/mobile/push", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json", "X-Noyau-Profile": profileId }, body: JSON.stringify({ deviceId }) }).catch(() => {});
  if (nativeBackgroundAlertsEnabled(profileId)) {
    if (deviceId) await fetch("/api/mobile/background-alerts", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json", "X-Noyau-Profile": profileId }, body: JSON.stringify({ deviceId }) }).catch(() => {});
    await backgroundAlerts.disable().catch(() => {});
    localStorage.removeItem(backgroundAlertKey(nativeServer(), profileId));
  }
  const pushKey = pushActiveKey(nativeServer(), profileId);
  if (localStorage.getItem(pushKey)) await PushNotifications.unregister().catch(() => {});
  localStorage.removeItem(pushKey);
  const reminders = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
  const own = reminders.notifications.filter((item) => ["groceries", "plugin"].includes(item.extra?.module) && item.extra.profileId === profileId).map(({ id }) => ({ id }));
  if (own.length) await LocalNotifications.cancel({ notifications: own });
  await Preferences.remove({ key: deviceKey(profileId) });
  await beforeClear?.();
  // Revoked on the server too: the token stays signed for weeks, a copy of it must stop working now.
  await fetch("/api/logout", { method: "POST", credentials: "include", headers: { "X-Noyau-Profile": profileId }, signal: AbortSignal.timeout(3000) }).catch(() => {});
  await CapacitorCookies.deleteCookie({ url: nativeServer(), key: "noyau_session" });
  forgetNativeCredentials(nativeServer());
  localStorage.removeItem("noyau:profile");
  await secureStorageSettled();
}

const androidInstaller = registerPlugin("NoyauAndroidInstaller");
export async function downloadNativeRelease(url, filename, { install = false } = {}) {
  if (!isNative) throw new Error(tr("native.nativeDownloadUnavailable"));
  return saveAndShareRelease({ url, filename, fetcher: fetch, writeFile: (options) => Filesystem.writeFile({ ...options, directory: Directory.Cache }), statFile: (options) => Filesystem.stat({ ...options, directory: Directory.Cache }), share: (options) => Share.share(options), install: install && Capacitor.getPlatform() === "android" ? (options) => androidInstaller.install(options) : undefined });
}

export async function openRetailer(url) { if (!/^https:\/\//.test(url)) throw new Error(tr("native.httpsLinkRequired")); if (isNative) await Browser.open({ url }); else window.open(url, "_blank", "noopener,noreferrer"); }
// Plugin frame pages (noyau:open, noyau:shareText, noyau:reminders); the checks are in plugin-bridge.js.
export async function openExternalPage(url) { if (!/^https:\/\//.test(url)) throw new Error(tr("native.httpsLinkRequired")); if (isNative) await Browser.open({ url }); else window.open(url, "_blank", "noopener,noreferrer"); }
export async function shareTextOut({ title, text }) {
  if (isNative) { await Share.share({ title, text }); return { shared: true }; }
  if (navigator.share) { await navigator.share({ title, text }); return { shared: true }; }
  await navigator.clipboard.writeText(text);
  return { copied: true };
}
const pluginReminder = (item, pluginId, profileId) => item.extra?.module === "plugin" && item.extra.plugin === pluginId && (profileId === undefined || item.extra.profileId === profileId);
// Replaces the plugin's reminders for this account. Ids stay clear of every other pending notification.
export async function setPluginReminders(pluginId, profileId, reminders, { requestPermission = true } = {}) {
  if (!isNative) return { native: false };
  const permission = await reminderPermission({ check: () => LocalNotifications.checkPermissions(), request: () => LocalNotifications.requestPermissions(), ask: requestPermission });
  if (permission !== "granted") return { native: true, granted: false, permission };
  const pending = (await LocalNotifications.getPending()).notifications;
  const own = pending.filter((item) => pluginReminder(item, pluginId, profileId));
  if (own.length) await LocalNotifications.cancel({ notifications: own.map(({ id }) => ({ id })) });
  const taken = new Set(pending.filter((item) => !own.includes(item)).map((item) => item.id));
  const notifications = reminders.map((item) => {
    let id = 3_000_000 + ([...`${pluginId}/${profileId}/${item.key}`].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0) % 2_000_000_000);
    while (taken.has(id)) id = id >= 2_100_000_000 ? 3_000_000 : id + 1;
    taken.add(id);
    return { id, title: item.title, body: item.body, schedule: { at: new Date(item.at), allowWhileIdle: true }, extra: { module: "plugin", plugin: pluginId, key: item.key, profileId, ...(item.view ? { view: `plugin:${pluginId}/${item.view}` } : {}) } };
  });
  if (notifications.length) await LocalNotifications.schedule({ notifications });
  return { native: true, granted: true, permission, count: notifications.length };
}
// Reminders of plugins no longer installed (or without the notifications permission) are dropped from the device.
export async function prunePluginReminders(profileId, keep) {
  if (!isNative) return;
  const pending = (await LocalNotifications.getPending().catch(() => ({ notifications: [] }))).notifications;
  // Menu reminders of the former built-in Courses page go too: the Courses plugin schedules its own.
  const stale = pending.filter((item) => item.extra?.profileId === profileId && (item.extra.module === "groceries" || item.extra.module === "plugin" && !keep.has(item.extra.plugin))).map(({ id }) => ({ id }));
  if (stale.length) await LocalNotifications.cancel({ notifications: stale });
}
export async function shareNativeProjectFile(blob, filename) {
  if (!isNative) throw new Error(tr("native.nativeSharingUnavailable"));
  return shareProjectFile(blob, filename, { writeFile: (options) => Filesystem.writeFile({ ...options, directory: Directory.Cache }), share: (options) => Share.share(options) });
}

const wireGuardLauncher = registerPlugin("WireGuardLauncher");
// iOS: WireGuard declares no open URL (checked in its Info.plist), the shortcut needed manual setup
// and opened Shortcuts otherwise. The App Store page always opens and its "Open" button launches WireGuard.
export const WIREGUARD_IOS_STORE = "itms-apps://apps.apple.com/app/id1441195209";
export const WIREGUARD_ANDROID_STORE = "market://details?id=com.wireguard.android";
export async function openWireGuard({ platform = isNative ? Capacitor.getPlatform() : "web", launcher = wireGuardLauncher, go = (url) => { window.location.href = url; } } = {}) {
  if (!STORE_BUILD && (platform === "ios" || platform === "android")) {
    try { await launcher.open(); } catch { go(platform === "ios" ? WIREGUARD_IOS_STORE : WIREGUARD_ANDROID_STORE); }
    return;
  }
  throw new Error(tr("native.openWireguardDeviceThenTurn"));
}
