// SPDX-License-Identifier: AGPL-3.0-only
import { grocerySessionHeaders } from "./grocery-auth.js";
import { forgetNativeCredentials } from "./session-token.js";
import { secureStorageSettled } from "./secure-storage.js";
import { Capacitor, CapacitorCookies, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { pinnedRead } from "./native-pinned-fetch.js";
import { createPinnedSocket } from "./native-socket.js";
import { shareProjectFile } from "./project-file-transport.js";
import { saveAndShareRelease } from "./native-release-download.js";
import { localAlertKey, backgroundAlertKey, enableBackgroundAgentAlerts, enableLocalAgentAlerts, sendLocalAgentAlert } from "./local-agent-alerts.js";
import { App } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Browser } from "@capacitor/browser";
import { Share } from "@capacitor/share";
import { Preferences } from "@capacitor/preferences";
import { PushNotifications } from "@capacitor/push-notifications";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { validateNativeServer } from "./native-connection.js";
import { parseWidgetUrl } from "./widget-links.js";
import { STORE_BUILD } from "./native-store.js";
import { homeFetch, isHomeServer, openHomeSocket } from "./noyau-home-e2e.js";
import { desktopE2eSocket } from "./desktop-e2e-socket.js";

export const isNative = Capacitor.isNativePlatform();
export function nativeServer() {
  const stored = isNative ? localStorage.getItem("noyau:native-server") || "" : "";
  if (stored) return stored;
  if (typeof location !== "undefined" && location.origin && /^https?:/.test(location.origin) && !location.origin.includes("localhost")) {
    return location.origin;
  }
  return isNative ? "" : location.origin;
}
export function saveNativeServer(value) { localStorage.setItem("noyau:native-server", validateNativeServer(value)); }
export async function nativeNetworkStatus() { return isNative ? Network.getStatus() : { connected: navigator.onLine, connectionType: navigator.onLine ? "unknown" : "none" }; }
export async function shareNativeCertificate() {
  if (!isNative) throw new Error("Certificat disponible uniquement dans l’application native.");
  const response = await fetch("/native-home-ca.cer"); if (!response.ok) throw new Error("Certificat Noyau non inclus dans cette application.");
  const bytes = new Uint8Array(await response.arrayBuffer()); if (bytes.length < 100 || bytes.length > 20000) throw new Error("Certificat Noyau invalide.");
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  const file = await Filesystem.writeFile({ path: "noyau-local-ca.cer", data: btoa(binary), directory: Directory.Cache });
  await Share.share({ title: "Certificat Noyau Local CA", files: [file.uri], dialogTitle: "Enregistrer le certificat Noyau dans Fichiers" });
}
export function socketOrigin() { return nativeServer().replace(/^https:/, "wss:").replace(/^http:/, "ws:"); }
const nativeSocket = registerPlugin("NoyauSocket");
const demoActive = () => typeof document !== "undefined" && document.documentElement.dataset.demo === "true";
const sameServer = (url) => { try { return new URL(String(url).replace(/^ws/, "http")).origin === nativeServer(); } catch { return false; } };
function plainTerminalSocket(url) {
  if (!isNative || demoActive() || Capacitor.getPlatform() !== "ios") return new WebSocket(url);
  return createPinnedSocket(url, { plugin: nativeSocket, id: crypto.randomUUID(), states: WebSocket });
}
// App WebSockets (terminal, voice): through the Noyau Connect end-to-end channel when the server is reached via the relay.
export function openAppSocket(url, { pinned = true } = {}) {
  const plain = pinned ? plainTerminalSocket : (target) => new WebSocket(target);
  if (demoActive()) return plain(url);
  if (!isNative) return desktopE2eSocket(url) || plain(url);
  if (nativeServer() && isHomeServer(nativeServer()) && sameServer(url)) return openHomeSocket(nativeServer(), url, plain);
  return plain(url);
}
export const openTerminalSocket = (url) => openAppSocket(url);
export async function nativeSocketUrl(path, query = "") {
  if (demoActive()) return `${path}${query ? `?${query}` : ""}`;
  if (!isNative) return `${socketOrigin()}${path}${query ? `?${query}` : ""}`;
  const token = typeof localStorage !== "undefined" ? (localStorage.getItem("noyau:token") || localStorage.getItem("token")) : null;
  const response = await fetch("/api/mobile/ws-ticket", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "X-Noyau-Profile": localStorage.getItem("noyau:profile") || "", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ path }) });
  if (!response.ok) throw new Error("Reconnectez l'application au serveur pour ouvrir cet agent.");
  const { ticket } = await response.json(); const parameters = new URLSearchParams(query); parameters.set("ticket", ticket);
  return `${socketOrigin()}${path}?${parameters}`;
}

if (isNative) {
  const original = window.fetch.bind(window);
  window.fetch = (input, options) => {
    // Démo : src/demo répond déjà aux /api, aucun serveur à joindre.
    if (demoActive()) return original(input, options);
    const path = typeof input === "string" ? input : null;
    if (path && /^\/(?:api\/|version\.json|noyau-ca\.cer)/.test(path)) {
      if (!nativeServer()) return Promise.reject(new Error("Configurez le serveur Noyau dans l'application."));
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
  LocalNotifications.addListener("localNotificationActionPerformed", ({ notification }) => { if (notification.extra?.module === "groceries") window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: "groceries" } })); else if (notification.extra?.module === "agent" && notification.extra?.session) window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { session: notification.extra.session } })); else if (notification.extra?.module === "plugin" && /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(notification.extra.view || "")) window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: notification.extra.view } })); else if (notification.extra?.module === "server") { const target = new URL(notification.extra.url || "/", location.origin); window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: target.searchParams.get("view") || "dashboard", session: target.searchParams.get("session") } })); } });
  PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => { const target = new URL(notification.data?.url || "/", location.origin); window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: target.searchParams.get("view") || "dashboard", session: target.searchParams.get("session") } })); });
}

export function nativeLocalAlertsEnabled(profileId) { return Boolean(isNative && profileId && localStorage.getItem(localAlertKey(nativeServer(), profileId)) === "1"); }
export async function enableNativeLocalAlerts(profileId) {
  if (!isNative) throw new Error("Notifications natives indisponibles.");
  return enableLocalAgentAlerts({ profileId, server: nativeServer(), storage: localStorage, notifications: LocalNotifications });
}
const backgroundAlerts = registerPlugin("NoyauBackgroundAlerts");
export function nativeBackgroundAlertsEnabled(profileId) { return Boolean(isNative && profileId && localStorage.getItem(backgroundAlertKey(nativeServer(), profileId)) === "1"); }
export async function enableNativeBackgroundAlerts(api, profileId, deviceId, { requestLocation = true } = {}) {
  // App des stores : pas de position en arrière-plan (refusée par l'App Review pour cet usage).
  if (!isNative || STORE_BUILD || Capacitor.getPlatform() !== "ios") return false;
  return enableBackgroundAgentAlerts({ profileId, server: nativeServer(), deviceId, api, plugin: backgroundAlerts, storage: localStorage, requestLocation });
}
// Une app mise a jour active seule le releve si les alertes etaient deja acceptees, sans jamais demander la position au lancement.
export async function upgradeNativeBackgroundAlerts(api, profileId, deviceId) {
  if (!nativeLocalAlertsEnabled(profileId) || nativeBackgroundAlertsEnabled(profileId)) return false;
  return enableNativeBackgroundAlerts(api, profileId, deviceId, { requestLocation: false });
}
export async function scheduleNativeAgentAlert(profileId, sessionId, type, agentName, projectName) {
  if (!isNative) return false;
  // En arriere-plan le releve natif prend le relais: pas de doublon.
  if (document.hidden && nativeBackgroundAlertsEnabled(profileId)) return false;
  return sendLocalAgentAlert({ profileId, server: nativeServer(), sessionId, type, agentName, projectName, storage: localStorage, notifications: LocalNotifications, randomId: () => crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
}
export async function enableNativePush(api, deviceId) {
  const platform = Capacitor.getPlatform(); const status = await api("/api/mobile/push-status");
  if (!status.configured[platform]) throw new Error("Les rappels Courses fonctionnent localement ; les notifications serveur nécessitent la configuration Firebase/FCM (Android) ou Apple APNs (iPhone).");
  const permission = await PushNotifications.requestPermissions(); if (permission.receive !== "granted") return false;
  await new Promise((resolve, reject) => {
    let registration; let failure; const timer = setTimeout(() => { cleanup(); reject(new Error("Enregistrement push : délai dépassé.")); }, 20000);
    const cleanup = () => { clearTimeout(timer); registration?.remove(); failure?.remove(); };
    const setup = async () => {
      registration = await PushNotifications.addListener("registration", async ({ value }) => { try { await api("/api/mobile/push", { method: "POST", body: JSON.stringify({ platform, token: value, deviceId }) }); cleanup(); resolve(); } catch (error) { cleanup(); reject(error); } });
      failure = await PushNotifications.addListener("registrationError", () => { cleanup(); reject(new Error("Enregistrement push refusé ; vérifiez la configuration native Firebase/APNs.")); });
      await PushNotifications.register();
    };
    setup().catch((error) => { cleanup(); reject(error); });
  }); const profile = localStorage.getItem("noyau:profile") || ""; localStorage.setItem(`noyau:push-active:${nativeServer()}:${profile}`, "1"); localStorage.removeItem(localAlertKey(nativeServer(), profile)); return true;
}

const deviceKey = (profileId) => `noyau-grocery-device-${nativeServer() || "unpaired"}-${profileId}`;
export async function saveGroceryDevice(profileId, device) { if (isNative) await Preferences.set({ key: deviceKey(profileId), value: JSON.stringify(device) }); else sessionStorage.setItem(deviceKey(profileId), JSON.stringify(device)); }
export async function loadGroceryDevice(profileId) { try { return JSON.parse(isNative ? (await Preferences.get({ key: deviceKey(profileId) })).value : sessionStorage.getItem(deviceKey(profileId))); } catch { return null; } }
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
  const pushKey = `noyau:push-active:${nativeServer()}:${profileId}`;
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

export async function groceryRequest(profileId, path, options = {}) {
  const headers = { ...grocerySessionHeaders(profileId), ...options.headers };
  const fetchJson = async (url, settings) => { const response = await fetch(url, { ...settings, signal: AbortSignal.timeout(path.split("?")[0] === "/api/groceries/recipe-import" ? 120000 : 12000) }); const data = await response.json().catch(() => ({})); if (!response.ok && response.status !== 409 && !(response.status === 422 && data.invalid)) { const error = new Error(data.error || `Erreur ${response.status}`); error.status = response.status; throw error; } return data; };
  try { return await fetchJson(path, { credentials: "include", ...options, headers }); }
  catch (error) {
    if (error.status && error.status !== 401) throw error;
    const device = await loadGroceryDevice(profileId);
    const [pathname, query] = path.split("?");
    if (!device?.token || !device.endpoint || !["/api/groceries", "/api/groceries/sync"].includes(pathname)) throw error;
    return fetchJson(`${device.endpoint}${pathname.endsWith("/sync") ? "/sync" : ""}${query ? `?${query}` : ""}`, { ...options, headers: { "Content-Type": "application/json", authorization: `Bearer ${device.token}` } });
  }
}

const androidInstaller = registerPlugin("NoyauAndroidInstaller");
export async function downloadNativeRelease(url, filename, { install = false } = {}) {
  if (!isNative) throw new Error("Téléchargement natif indisponible.");
  return saveAndShareRelease({ url, filename, fetcher: fetch, writeFile: (options) => Filesystem.writeFile({ ...options, directory: Directory.Cache }), statFile: (options) => Filesystem.stat({ ...options, directory: Directory.Cache }), share: (options) => Share.share(options), install: install && Capacitor.getPlatform() === "android" ? (options) => androidInstaller.install(options) : undefined });
}

export async function openRetailer(url) { if (!/^https:\/\//.test(url)) throw new Error("Lien HTTPS requis."); if (isNative) await Browser.open({ url }); else window.open(url, "_blank", "noopener,noreferrer"); }
// Plugin frame pages (noyau:open, noyau:shareText, noyau:reminders); the checks are in plugin-bridge.js.
export async function openExternalPage(url) { if (!/^https:\/\//.test(url)) throw new Error("Lien HTTPS requis."); if (isNative) await Browser.open({ url }); else window.open(url, "_blank", "noopener,noreferrer"); }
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
  const permission = requestPermission ? await LocalNotifications.requestPermissions() : await LocalNotifications.checkPermissions();
  if (permission.display !== "granted") return { native: true, granted: false };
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
  return { native: true, granted: true, count: notifications.length };
}
// Reminders of plugins no longer installed (or without the notifications permission) are dropped from the device.
export async function prunePluginReminders(profileId, keep) {
  if (!isNative) return;
  const pending = (await LocalNotifications.getPending().catch(() => ({ notifications: [] }))).notifications;
  const stale = pending.filter((item) => item.extra?.module === "plugin" && item.extra.profileId === profileId && !keep.has(item.extra.plugin)).map(({ id }) => ({ id }));
  if (stale.length) await LocalNotifications.cancel({ notifications: stale });
}
export async function shareShopping(text) { if (isNative) return Share.share({ title: "Courses Noyau", text }); if (navigator.share) return navigator.share({ title: "Courses Noyau", text }); await navigator.clipboard.writeText(text); return { copied: true }; }
export async function exportMenuCalendar(text) {
  if (isNative) { const file = await Filesystem.writeFile({ path: "noyau-menus.ics", data: text, directory: Directory.Cache, encoding: Encoding.UTF8 }); await Share.share({ title: "Menus Noyau", files: [file.uri], dialogTitle: "Ajouter les menus au calendrier" }); return; }
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" })); const link = document.createElement("a"); link.href = url; link.download = "menus-noyau.ics"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function scheduleMenuReminders(state, { requestPermission = false, profileId = "local" } = {}) {
  if (!isNative) return { native: false, message: "Rappels hors ligne disponibles dans l'application APK/IPA ; export calendrier disponible ici." };
  const permission = requestPermission ? await LocalNotifications.requestPermissions() : await LocalNotifications.checkPermissions();
  if (permission.display !== "granted") return { native: true, granted: false };
  const pending = await LocalNotifications.getPending();
  const own = pending.notifications.filter((item) => item.extra?.module === "groceries" && item.extra.profileId === profileId).map(({ id }) => ({ id }));
  if (own.length) await LocalNotifications.cancel({ notifications: own });
  if (!state.settings.reminders) return { native: true, granted: true, count: 0 };
  // Recipe data loads only here, so it stays out of the entry bundle.
  const [{ addDays, dateParis, recipeFor }, { parisInstant }] = await Promise.all([import("../shared/groceries.js"), import("../shared/grocery-calendar.js")]);
  const notifications = Array.from({ length: state.settings.days }, (_, index) => addDays(dateParis(), index)).map((date) => {
    const slot = state.plan.find((item) => item.date === date && item.status === "accepted"); const at = parisInstant(date, state.settings.remindAt);
    const hash = [...`${profileId}:${date}`].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
    return { id: 100000 + hash % 2000000000, title: state.settings.meal === "lunch" ? "Une bonne idée pour déjeuner ?" : "On cuisine quoi ce soir ?", body: slot ? `${recipeFor(state, slot.recipeId)?.title || "Repas choisi"} · ${slot.portions} portions` : "Votre sélection du jour vous attend ; choisissez un plat ou préparez le prochain menu.", schedule: { at, allowWhileIdle: true }, extra: { module: "groceries", profileId, view: "groceries" } };
  }).filter((item) => item.schedule.at.getTime() > Date.now()).slice(0, 28);
  if (notifications.length) await LocalNotifications.schedule({ notifications });
  return { native: true, granted: true, count: notifications.length };
}

export async function shareNativeProjectFile(blob, filename) {
  if (!isNative) throw new Error("Partage natif indisponible.");
  return shareProjectFile(blob, filename, { writeFile: (options) => Filesystem.writeFile({ ...options, directory: Directory.Cache }), share: (options) => Share.share(options) });
}

const wireGuardLauncher = registerPlugin("WireGuardLauncher");
// iOS : WireGuard ne déclare aucun lien d'ouverture (vérifié dans son Info.plist), le raccourci exigeait une création manuelle
// et ouvrait Raccourcis sinon. La fiche App Store s'ouvre toujours et son bouton « Ouvrir » lance WireGuard.
export const WIREGUARD_IOS_STORE = "itms-apps://apps.apple.com/app/id1441195209";
export const WIREGUARD_ANDROID_STORE = "market://details?id=com.wireguard.android";
export async function openWireGuard({ platform = isNative ? Capacitor.getPlatform() : "web", launcher = wireGuardLauncher, go = (url) => { window.location.href = url; } } = {}) {
  if (platform === "ios" || platform === "android") {
    try { await launcher.open(); } catch { go(platform === "ios" ? WIREGUARD_IOS_STORE : WIREGUARD_ANDROID_STORE); }
    return;
  }
  throw new Error("Ouvre WireGuard sur cet appareil, puis active ton tunnel.");
}
