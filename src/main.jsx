// SPDX-License-Identifier: AGPL-3.0-only
import { demoReady } from "./demo/install.js";
import { saveBlob } from "./project-file-utils.js";
import { friendlyNetworkError, isNetworkFailure, wait } from "./network-error.js";
import { refreshUpdateAvailability, setUpdateAvailability, useUpdateAvailability } from "./admin/update-store.js";
import { authError, connectionState, displayAddress } from "./auth-errors.js";
import { QuotaBoard, useCodexAccountRows } from "./quota-board.jsx";
import { claudeAccountView, visibleClaudeAccounts, sameClaudeAccountAs } from "./claude-account-view.js";
import { AssigneeOptions, assigneeClass, profileAvatarUrl, resolveAssignee, setAssigneeProfiles } from "./assignees.jsx";
import { AvatarFace } from "./user-avatar.jsx";
import "./projects-workspace.css";
import { groupByTeam } from "../shared/agent-teams.js";
import { FileTypeIcon } from "./file-type-icon.jsx";
import { cachedProjectImage, readProjectThumb } from "./project-image-cache.js";
import { registerNativeOfflineShell } from "./native-offline-shell.js";
import { clearNativeLiveWidget, syncNativeLiveWidget } from "./native-live-widget.js";
import { APP_VERSION as RUNNING_VERSION } from "./app-version.js";
import { clientUpdateDecision, editingDraft, reloadNow } from "./client-version.js";
import { homeReturnUrl, runningBundledShell, shouldReturnHome } from "./native-home-return.js";
import { shareStructure } from "./structural-share.js";
import { configureClientErrors, reportClientError } from "./client-errors.js";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Preferences } from "@capacitor/preferences";
import { App as CapacitorApp } from "@capacitor/app";
import { restoreIdentity, saveIdentity } from "./native-identity.js";
// xterm and the conversation view load when an agent opens, or at idle after the first paint.
let LoadedTerminalView = null;
let agentViewLoading = null;
function loadAgentView() {
  agentViewLoading ??= import("./views/terminal-view.jsx").then((module) => {
    LoadedTerminalView = module.LoadedTerminalView;
  }, (error) => { agentViewLoading = null; throw error; });
  return agentViewLoading;
}
// Not before the agent list has arrived: on a slow link these 170 KB would delay it.
let markAgentListLoaded = () => {};
const agentListLoaded = new Promise((resolve) => { markAgentListLoaded = resolve; });
function preloadAgentViewWhenIdle() {
  const start = () => { loadAgentView().catch(() => {}).finally(() => { for (const load of OFFLINE_VIEW_LOADERS) load().catch(() => {}); }); };
  const idle = () => { if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(start, { timeout: 8000 }); else setTimeout(start, 3000); };
  Promise.race([agentListLoaded, new Promise((resolve) => setTimeout(resolve, 15_000))]).then(idle);
}
// A returning browser asks for the agent list while the app boots, instead of after the session check and a queue of smaller reads.
let bootSessions = null;
function startBootSessions() {
  try {
    if (isNative || demoRequested() || localStorage.getItem(SIGNED_IN_KEY) !== "1") return;
  } catch { return; }
  bootSessions = { at: Date.now(), profile: activeProfileId(), promise: apiOnline("/api/sessions").catch(() => null) };
}
function takeBootSessions() {
  const boot = bootSessions;
  bootSessions = null;
  return boot && Date.now() - boot.at < 15_000 && boot.profile === activeProfileId() ? boot.promise : null;
}
import "./styles.css";
import "./theme-castle.css";
import "./design/theme-neutral.css";
import "./design/theme-light.css";
import "./design/themes.css";
import "./design/tokens.css";
import "./appearance.css";
import "./sharing.css";
import "./auth-screens.css";
import { applyAppearance, currentAppearance } from "./appearance.js";
import "./design/shell.css";
import "./design/dashboard.css";
import "./design/settings.css";
import "./design/pages.css";
import "./design/views.css";
import "./design/overlays.css";
import "./design/todo-board.css";
import "./design/touch.css";
import "./threads/threads.css";
import "./threads/thread-header.css";
import { ShellSidebar } from "./shell/sidebar.jsx";
import { ThreadsHost } from "./threads/threads-host.jsx";
import { showThreadToast } from "./threads/thread-actions.js";
import { threadLaunchPlans, launchThreads } from "./threads/launch-threads.js";
import { PageHeader } from "./shell/page-header.jsx";
import { SETTINGS_SAVED_EVENT, openSettingsSection, openAdminSection } from "./shell/settings-sections.jsx";
import { MenuSelect } from "./shell/menu-select.jsx";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { installSecureStorage } from "./secure-storage.js";
import { todoRef } from "./todo-refs.js";
import { AutonomousBadge } from "./autonomous-badge.jsx";
import { AutonomyFields, autonomyFormFrom, autonomyPayload, emptyAutonomyForm, RestrictionFields, saveAgentControls } from "./mission-form.jsx";
import { createConversationDraftStore } from "./conversation-drafts.js";
import { WorkspaceNavigation } from "./workspace-navigation.jsx";
import { MobileDashboard } from "./mobile-dashboard.jsx";
import { quotaTone } from "./quota-tone.js";
import { QuotaStatsDialog } from "./quota-stats.jsx";
import { UsageDialog } from "./usage.jsx";
import { formatKb, StorageDetails } from "./storage-details.jsx";
import "./mobile-workspace.css";
import "./design/todo-phone.css";
import { AppIcon } from "./app-icon.jsx";
import { NewMenuButton, NewTaskDialog } from "./new-menu.jsx";
import { requestCreate } from "./create-intents.js";
import { Mark } from "./noyau-mark.jsx";
import { EngineMark, EngineTile } from "./engine-mark.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { CommandPalette, InboxButton } from "./command-palette.jsx";
import { GuideHost } from "./guide/help-center.jsx";
import { startTour } from "./guide/tour.jsx";
import { NotificationBell, NotificationToasts, setPushState } from "./notification-center.jsx";
import { EngineSettings } from "./engine-controls.jsx";
import { PermissionModeField } from "./permission-modes.jsx";
import { permissionModeOf, validPermissionMode } from "../shared/permission-modes.js";
import { COMMAND_ASSISTANTS, CustomCommandFields, GENERIC_ASSISTANT_META, MoreEnginesChoice, useEngineRegistry, yoloFlagFor } from "./engine-providers.jsx";
import { TeamLaunchDialog } from "./project-chat.jsx";
import { WorkflowsModal } from "./workflows-panel.jsx";
import { DialogHost, noyauConfirm, noyauAlert } from "./dialog-host.jsx";
import { installOverlayLayers } from "./overlay-layers.js";
import { useDismiss, useEscape } from "./use-dismiss.js";
const ProjectFiles = React.lazy(() => import("./project-files/project-files.jsx").then((module) => ({ default: module.ProjectFiles })));
import { PasskeyLoginButton, PasskeyOffer, shouldOfferPasskey } from "./passkeys/passkey-ui.jsx";
import { desktopAgentAlert, desktopBadge, listenDesktopNavigation } from "./desktop-bridge.js";
import { forgetWebSessionToken, rememberSessionToken, sessionToken } from "./session-token.js";
import { silentWeatherPosition } from "./weather-location.js";
import { isNative, nativeServer, nativeSocketUrl, openAppSocket, enableNativePush, enableNativeLocalAlerts, enableNativeBackgroundAlerts, upgradeNativeBackgroundAlerts, nativeLocalAlertsEnabled, scheduleNativeAgentAlert, forgetNativeSession, nativeNetworkStatus, shareNativeProjectFile, openWireGuard, openExternalPage, shareTextOut, setPluginReminders, prunePluginReminders } from "./native-mobile.js";
import { loadBundledHome, networkLabel } from "./native-connection.js";
import { readProjectFile } from "./project-file-transport.js";
import { ProjectFilePreviewModal, formatFileBytes, getFileCategory, downloadProjectFile } from "./project-file-preview.jsx";
import { collectAgentAlerts, createAlertMemory, pickAlertSound, playAlertSound, setSoundMuted, soundKindEnabled, soundMuted, sounds } from "./agent-sounds.js";
import { readNativeNavigation, saveNativeNavigation, clearNativeNavigation } from "./native-navigation-state.js";
import { NativeDownloads, NativeServerSetup } from "./mobile-setup.jsx";
import { NativeAppPrompts } from "./native-app-prompts.jsx";
import { OPEN_NOYAU_HOME_EVENT } from "./noyau-home-offer.js";
import { nativeLiveUi } from "./live-ui.js";
import { NATIVE_PROFILE } from "./native-profile.js";
import { STORE_APP } from "./native-app-store.js";
import { STORE_BUILD, nativeDemoActive, stopNativeDemo } from "./native-store.js";
import { demoRequested, STATIC_DEMO } from "./demo/demo-flags.js";
import { NativeDemoBar } from "./mobile/native-demo-bar.jsx";
import { BiometricBoundary } from "./native-biometric.jsx";
import { disableBiometric, biometricStatus, enableBiometric } from "./native-biometric.js";
import { biometricSensor, describeBiometricError } from "./biometric-errors.js";
import { canQueueOffline } from "./offline-policy.js";
import { createOfflineClient } from "./offline/offline-client.js";
import { loginNavigation } from "./login-navigation.js";
import { sameSnapshotScope } from "./offline-snapshots.js";
import { OfflineConnect, OfflineHome, OfflineBar } from "./offline/offline-home.jsx";
import { SyncStatus, setSyncClient } from "./offline/sync-status.jsx";
import { flushLegacyGroceries } from "./offline/legacy-groceries.js";
import { groceriesStorageKey, latestSync, notesSnapshot, pendingChanges, todosSummary } from "./offline/offline-data.js";
import { tr, trPlural, LANGUAGES, currentLanguage, setLanguage, LOCALE, trCount } from "./i18n.js";
// Les quatre langues sous leur nom natif, comme le sélecteur du site.
const LANGUAGE_OPTIONS = LANGUAGES.map((language) => ({ value: language.id, label: language.label, lang: language.id }));
import { useModules, setModules, setModules as setFeatureModules, viewModule, setAllowedWidgets, useAllowedWidgets } from "./app-modules.js";
import { effectiveHomeWidgets, HOME_WIDGETS } from "../shared/home-widgets.js";
// Vues lourdes chargees a la demande: le bundle initial reste leger.
const NotesView = React.lazy(() => import("./notes.jsx").then((module) => ({ default: module.NotesView })));
const AdminPanel = React.lazy(() => import("./admin/admin-panel.jsx"));
const AgentMapView = React.lazy(() => import("./agent-map.jsx"));
// Listes de fichiers deja chargees, par projet: revenir sur la section n'attend plus le serveur.
const projectFilesMemo = new Map();
import { NoyauLoader, NoyauLoading } from "./noyau-loader.jsx";
import { ShareHost } from "./share-host.jsx";
import { configurePluginViews, isPluginView, offlinePluginViews, PluginGlyph, ReinstallBanner, PluginView, pluginViewForAlias, pluginViewTitle, purgePluginCaches, refreshPluginContributions, usePluginContributions } from "./plugin-views.jsx";
import { lazyList } from "./lazy-mount.jsx";
import { Modal, ModalButton, useDirty } from "./ui/modal.jsx";
const ServerSettings = React.lazy(() => import("./server-settings.jsx"));
const ExposurePanel = React.lazy(() => import("./exposure-panel.jsx"));
const ShareDialog = React.lazy(() => import("./share-dialog.jsx"));
const SharedView = React.lazy(() => import("./shared-view.jsx"));
const SkillsManagerView = React.lazy(() => import("./skills-manager.jsx"));
const PlaybooksView = React.lazy(() => import("./playbooks-view.jsx"));
const SetupGuide = React.lazy(() => import("./setup-guide.jsx"));
import { lazyView } from "./view-skeleton.jsx";
// Views that also work offline: fetched at idle so the service worker has them before the network drops.
const loadTodosView = () => import("./views/todos-view.jsx");
const TodosView = lazyView(loadTodosView, "TodosView", "board");
const SettingsView = lazyView(() => import("./views/settings-view.jsx"), "SettingsView", "settings");
const ProjectsView = lazyView(() => import("./views/projects-view.jsx"), "ProjectsView", "list");
const ProjectModal = lazyView(() => import("./views/project-modal.jsx"), "ProjectModal", null);
const OFFLINE_VIEW_LOADERS = [loadTodosView, () => import("./notes.jsx")];
const SETUP_DONE_KEY = "noyau:setup-done";

const assistantMeta = {
  codex: { label: tr("Codex"), glyph: "C", color: "green" },
  claude: { label: tr("Claude"), glyph: "A", color: "orange" },
  "claude-design": { label: tr("Claude Design"), glyph: "D", color: "orange" },
  antigravity: { label: tr("Antigravity"), glyph: "G", color: "violet" },
  shell: { label: tr("Terminal"), glyph: ">_", color: "blue" },
  ...GENERIC_ASSISTANT_META,
};
const LAUNCHABLE_ASSISTANTS = ["codex", "claude", "antigravity", "shell"];
// Proposé = installé et non éteint par un admin (assistants.adminDisabled vient de /api/sessions).
const engineOffered = (assistants, id) => assistants?.[id] !== false && !assistants?.adminDisabled?.includes(id);


// Cache leger par vue: on repeint la derniere donnee connue puis on rafraichit en fond.
const viewCache = new Map();
const PROFILE_KEY = "noyau:profile";
const requestedProfileId = new URLSearchParams(location.search).get("profile");
if (requestedProfileId) {
  try { localStorage.setItem(PROFILE_KEY, requestedProfileId); } catch { /* stockage optionnel */ }
}

function activeProfileId() {
  try { return localStorage.getItem(PROFILE_KEY) || ""; } catch { return ""; }
}

const SIGNED_IN_KEY = "noyau:signed-in";
function profileCacheKey(key) {
  return `${isNative ? `${nativeServer()}:` : ""}${activeProfileId() || "primary"}:${key}`;
}

const DEVICE_KEY = "noyau:device";
const CONFIRM_KEY = "noyau:confirm";

// Identite locale de l'appareil: elle relie la presence a l'abonnement push de cet ecran.
function deviceId() {
  try {
    const known = localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const created = `device-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return "device-volatile";
  }
}
const OSK_KEY = "noyau:osk";

// Confirmations d'app (redemarrage, changement de fournisseur): desactivables par appareil.
// Les actions destructrices gardent toujours leur garde-fou.
async function confirmAction(message, options) {
  try {
    if (localStorage.getItem(CONFIRM_KEY) === "off") return true;
  } catch { /* stockage optionnel */ }
  return noyauConfirm(message, options);
}
const VOICE_HINT_KEY = "noyau:voice-hint";
export { soundMuted, sounds };

const PHYSICAL_KEY = "noyau:physical-keyboard";

// Clavier virtuel: "auto" le retient des qu'un vrai clavier a servi sur cet appareil.
function oskMode() {
  try { return localStorage.getItem(OSK_KEY) || "auto"; } catch { return "auto"; }
}

function physicalKeyboardSeen() {
  try { return localStorage.getItem(PHYSICAL_KEY) === "1"; } catch { return false; }
}

function markPhysicalKeyboard() {
  try { localStorage.setItem(PHYSICAL_KEY, "1"); } catch { /* stockage optionnel */ }
}

function wantsOnScreenKeyboard() {
  const mode = oskMode();
  if (mode === "always") return true;
  if (mode === "never") return false;
  if (physicalKeyboardSeen()) return false;
  // Noyau Desk tourne sur le PC, clavier branche; un telephone ou une tablette n'en a pas.
  if (TOUCH_MODE) return false;
  // Un portable tactile expose aussi un pointeur fin: seul un vrai mobile n'en a aucun.
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}
const THEME_KEY = "noyau:theme";
const THEMES = {
  noyau: { label: tr("Thème Noyau"), terminal: { background: "#080b0a", foreground: "#d9e0dc", cursor: "#b8ff5e", selectionBackground: "#31551f88" } },
  light: { label: tr("Thème clair"), terminal: { background: "#fafafa", foreground: "#18181b", cursor: "#3f7d12", selectionBackground: "#3f7d1233" } },
  "moving-castle": { label: tr("Château"), terminal: { background: "#0f1119", foreground: "#eeeae3", cursor: "#e1b047", selectionBackground: "#e1b04744" } },
};


function paintThemeColor(value) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", value === "moving-castle" ? "#0f1119" : value === "light" ? "#fafafa" : "#000000");
}

function applyTheme(theme, appearance) {
  const chosen = THEMES[theme] ? theme : "noyau";
  paintThemeColor(applyAppearance(chosen, appearance));
  try { localStorage.setItem(THEME_KEY, chosen); } catch { /* stockage optionnel */ }
}

if (typeof window !== "undefined") window.addEventListener("noyau:theme-resolved", (event) => paintThemeColor(event.detail));

function applyInstallIdentity(profile) {
  if (!profile) return;
  document.querySelector('link[rel="manifest"]')?.setAttribute("href", `${import.meta.env.BASE_URL || "/"}manifest.webmanifest?profile=${encodeURIComponent(profile.id)}`);
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", profile.primary ? tr("Noyau") : `Noyau · ${profile.name}`);
}


function cachedView(key) {
  const scopedKey = profileCacheKey(key);
  if (viewCache.has(scopedKey)) return viewCache.get(scopedKey);
  try {
    const raw = localStorage.getItem(`noyau-cache-${scopedKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    viewCache.set(scopedKey, parsed.value);
    return parsed.value;
  } catch {
    return null;
  }
}

function cachedAt(key) {
  try { return JSON.parse(localStorage.getItem(`noyau-cache-${profileCacheKey(key)}`) || "null")?.at || null; } catch { return null; }
}

const viewStoredAt = new Map();
function storeView(key, value) {
  const scopedKey = profileCacheKey(key);
  viewCache.set(scopedKey, value);
  // localStorage bloque l'interface: la mémoire reste à jour, le disque suit au plus toutes les 15 s.
  const now = Date.now();
  if (now - (viewStoredAt.get(scopedKey) || 0) < 15_000) return;
  viewStoredAt.set(scopedKey, now);
  try {
    localStorage.setItem(`noyau-cache-${scopedKey}`, JSON.stringify({ value, at: now }));
  } catch { /* stockage optionnel */ }
}


function applicationServerKey(value) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

const offlineQueueKey = () => `${isNative ? `${nativeServer()}:` : ""}noyau-offline-queue`;
let nativeOffline = false;

// Ancienne file localStorage (avant le moteur hors ligne) : reprise une fois par le moteur, puis vidée.
const legacyOfflineQueue = {
  read() { try { const saved = JSON.parse(localStorage.getItem(offlineQueueKey()) || "[]"); return Array.isArray(saved) ? saved.filter((item) => item && canQueueOffline(item.path, item.method || "POST") && (!item.profileId || item.profileId === activeProfileId())) : []; } catch { return []; } },
  clear() { try { localStorage.removeItem(offlineQueueKey()); } catch { /* stockage optionnel */ } },
};

// Réponse brute pour le moteur hors ligne : { ok, status, body } ; une exception = serveur injoignable.
async function offlineTransport(path, { method = "GET", body } = {}) {
  const profileId = activeProfileId();
  const token = sessionToken(localStorage, isNative);
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { "Authorization": `Bearer ${token}` } : {}) }, ...(body !== undefined ? { body } : {}) });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body: data };
}

// Notes, tâches, calendrier et plugins déclarés : lus et modifiés sur l'appareil quand Noyau ne répond pas (docs/offline.md).
const offline = createOfflineClient({
  transport: offlineTransport,
  scope: () => `${isNative ? `${nativeServer() || "unpaired"}:` : ""}${activeProfileId() || "primary"}`,
  forcedOffline: () => isNative && nativeOffline,
  legacyQueue: legacyOfflineQueue,
  legacyTodos: () => cachedView("todos"),
  tr,
});
if (typeof window !== "undefined") {
  offline.start();
  // The demo has no server to sync with: a slow mocked reply must not show "Offline".
  const demoStatus = () => { const status = offline.status(); return status.state === "offline" ? { ...status, online: true, state: "synced" } : status; };
  setSyncClient(demoRequested() ? { ...offline, status: demoStatus } : offline);
  // Tâches rejouées (calendrier compris) : les écrans ouverts relisent la vérité du serveur.
  window.addEventListener("noyau:offline-synced", (event) => { const touched = event.detail?.collections || []; if (touched.includes("todos")) window.dispatchEvent(new Event("noyau:todos-refresh")); });
}

configurePluginViews((path, options) => api(path, options), offline, { native: isNative, profileId: () => activeProfileId(), openUrl: openExternalPage, shareText: shareTextOut, setReminders: setPluginReminders, pruneReminders: prunePluginReminders });
configureClientErrors((payload) => apiOnline("/api/client-log", { method: "POST", body: JSON.stringify(payload) }));
function api(path, options = {}) {
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (multipart) return apiOnline(path, options);
  return offline.call(path, options, (nextPath = path, nextOptions = options) => apiOnline(nextPath, nextOptions));
}

async function apiOnline(path, options = {}) {
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  const profileId = activeProfileId();
  const token = typeof localStorage !== "undefined" ? sessionToken(localStorage, isNative) : null;
  const method = (options.method || "GET").toUpperCase();
  const isMutation = ["POST", "PATCH", "PUT", "DELETE"].includes(method);
  try {
    const send = () => fetch(path, {
      ...options,
      headers: {
        ...(multipart ? {} : { "Content-Type": "application/json" }),
        ...(profileId ? { "X-Noyau-Profile": profileId } : {}),
        ...(token ? { "Authorization": `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
    let response;
    try { response = await send(); } catch (error) {
      // Lecture coupée par un redémarrage ou un réseau mobile instable : une seconde tentative avant d'afficher une erreur.
      if (method !== "GET" || !isNetworkFailure(error)) throw error;
      await wait(900);
      response = await send();
    }
    if (response.status === 204) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (isNative && response.status === 401 && !path.startsWith("/api/auth") && path !== "/api/logout") window.dispatchEvent(new Event("noyau:biometric-reauth"));
      // 404 sans message : le serveur ne connaît pas cette route (client plus récent que lui).
      const error = new Error(body.error ? tr(body.error) : response.status === 404 ? tr("Cette fonction n'existe pas sur ce serveur : mettez Noyau à jour.") : tr("Erreur {0}", response.status));
      error.status = response.status;
      error.body = body;
      error.retryAfter = Number(body.retryAfter || response.headers.get("retry-after")) || 0;
      throw error;
    }
    if (isMutation) window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
    else if (isNative && path === "/api/notes") { const recent = notesSnapshot(body); if (recent) storeView("notes-recent", recent); }
    return body;
  } catch (error) {
    throw isNetworkFailure(error) ? friendlyNetworkError(error, tr) : error;
  }
}


const VERSION_KEY = "noyau:version";
const RECONNECT_RELOAD_WINDOW_MS = 120_000;
const TOUCH_MODE = new URLSearchParams(location.search).get("touch") === "1";

// Certaines WebViews natives sont bord à bord sans exposer les insets système.
if (["android", "ios"].includes(window.Capacitor?.getPlatform?.())) {
  document.documentElement.classList.add("native-platform");
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden";
  document.documentElement.appendChild(probe);
  const inset = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  if (!inset && screen.height - window.innerHeight < 32) document.documentElement.style.setProperty("--safe-top-fallback", window.Capacitor?.getPlatform?.() === "ios" ? "54px" : "28px");
}

function appPath(parameters = {}) {
  const search = new URLSearchParams();
  if (TOUCH_MODE) search.set("touch", "1");
  if (activeProfileId()) search.set("profile", activeProfileId());
  Object.entries(parameters).forEach(([key, value]) => search.set(key, String(value)));
  const query = search.toString();
  // Base de Vite : "/" sur un serveur Noyau, "/noyau/" pour la démo GitHub Pages.
  const base = import.meta.env.BASE_URL || "/";
  return query ? `${base}?${query}` : base;
}

async function purgeClient() {
  try {
    if (window.caches?.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch { /* ignore */ }
  try {
    const registrations = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((registrations || []).map((registration) => registration.unregister()));
  } catch { /* ignore */ }
}

async function hardReset() {
  await purgeClient();
  try { localStorage.removeItem(VERSION_KEY); } catch { /* ignore */ }
  location.replace(appPath({ reset: Date.now() }));
}


function Boot({ percent, step, offline, detail, attempts, nextRetryAt, onRetry, onReset, onEnterOffline }) {
  const [vpnError, setVpnError] = useState("");
  const shownAt = useRef(0);
  // Effet de mise en page : le rideau se monte dans le même rendu que le départ de cet écran, sans image de l'app entre les deux.
  useLayoutEffect(() => {
    if (offline) { shownAt.current = 0; return undefined; }
    if (!shownAt.current) shownAt.current = Date.now();
    // Démarrage éclair : pas de rideau, il retarderait l'app pour rien.
    return () => { if (shownAt.current && Date.now() - shownAt.current > 250) window.dispatchEvent(new Event("noyau:boot-done")); };
  }, [offline]);
  if (offline) return <div className="ny-offline-screen"><OfflineConnect detail={detail} attempts={attempts} native={isNative} address={authServerHost()} nextRetryAt={nextRetryAt} onSettings={isNative ? () => window.dispatchEvent(new Event("noyau:configure-native")) : undefined} wireGuardError={vpnError} onRetry={onRetry} onReset={onReset} onEnterOffline={onEnterOffline} onWireGuard={() => { setVpnError(""); openWireGuard().catch((error) => setVpnError(error.message)); }} /></div>;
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
      <strong>{tr("Noyau")}</strong>
      <small className="boot-step">{step}{percent != null && <span className="boot-percent"> · {Math.round(percent)} %</span>}</small>
    </div>
  );
}

// Vue chargée à la demande : le logo n'apparaît qu'au-delà de 200 ms, un chargement éclair ne clignote pas.
function LazyViewLoading() {
  return <NoyauLoading deferred size={36} className="lazy-view-loading" />;
}

// Fin du démarrage : l'écran reste le temps que les orbites se referment, puis s'efface sur l'app.
function BootCurtain() {
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const close = () => setClosing(true);
    window.addEventListener("noyau:boot-done", close);
    return () => window.removeEventListener("noyau:boot-done", close);
  }, []);
  if (!closing) return null;
  return <div className="boot boot-curtain" aria-hidden="true"><BootContent step={tr("Prêt")} state="done" onDone={() => setTimeout(() => setClosing(false), 60)} /></div>;
}

// Écrans d'accès : session enregistrée côté client, champ mot de passe affichable, fragment #setup-code= lu une seule fois.
function storeLogin(data) {
  try {
    if (data?.profile?.id) localStorage.setItem(PROFILE_KEY, data.profile.id);
    rememberSessionToken(data?.token, localStorage, isNative);
  } catch { /* Le cookie de session porte déjà la connexion. */ }
}

function readSetupFragment() {
  try {
    const code = new URLSearchParams(location.hash.slice(1)).get("setup-code") || "";
    if (code) history.replaceState(history.state, "", `${location.pathname}${location.search}`);
    return code.trim();
  } catch { return ""; }
}

// Erreur de connexion lisible (titre + quoi faire) ; l'adresse aide à comprendre un serveur injoignable.
function loginError(reason, fallback) {
  return authError(reason, { tr, host: authServerHost(), online: navigator.onLine !== false, fallback });
}

function authServerHost() {
  return displayAddress(isNative ? nativeServer() : location.host);
}

function AuthAlert({ error, id }) {
  if (!error) return null;
  const { title, detail } = typeof error === "string" ? { title: error } : error;
  return (
    <div className="nyauth-alert" role="alert" id={id}>
      <UiIcon name="alert" size={16} />
      <p><strong>{title}</strong>{detail && <span>{detail}</span>}</p>
    </div>
  );
}

function PasswordField({ id, value, onChange, autoComplete = "current-password", autoFocus = false, placeholder, invalid = false }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="nyauth-password">
      <input id={id} type={shown ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} autoFocus={autoFocus} placeholder={placeholder} spellCheck={false} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined} />
      <button type="button" className="nyauth-reveal" onClick={() => setShown(!shown)} aria-label={shown ? tr("Masquer le mot de passe") : tr("Afficher le mot de passe")} aria-pressed={shown}>
        <UiIcon name={shown ? "eyeOff" : "eye"} size={16} />
      </button>
    </div>
  );
}

function PasswordStrength({ password }) {
  const feedback = getPasswordFeedback(password);
  if (!feedback) return null;
  return <div className="profile-pwd-strength"><div className={`profile-pwd-meter ${feedback.level}`}><span></span><span></span><span></span></div><span className={`profile-pwd-strength-label ${feedback.level}`}>{feedback.label}</span></div>;
}

// Hauteur réellement visible : le clavier d'un téléphone la réduit sans toujours redimensionner la page (iOS).
function useVisibleHeight() {
  const [height, setHeight] = useState(() => window.visualViewport?.height || 0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    const update = () => setHeight(view.height);
    view.addEventListener("resize", update);
    return () => view.removeEventListener("resize", update);
  }, []);
  return height;
}

function AuthShell({ children, wide = false, busy = false }) {
  const visible = useVisibleHeight();
  return (
    <main id="main-content" tabIndex={-1} className={`login-shell nyauth${visible && visible < 600 ? " nyauth-tight" : ""}`} aria-busy={busy || undefined} style={visible ? { "--nyauth-visible": `${Math.round(visible)}px` } : undefined}>
      <div className="nyauth-stage">
        <div className="nyauth-brand"><Mark /><span>{tr("Noyau")}</span></div>
        <section className={`login-card nyauth-card${wide ? " wide" : ""}`}>{children}</section>
        <AuthFooter />
      </div>
    </main>
  );
}

const SOURCE_URL = "https://github.com/getnoyau/noyau";
// Lien de la mention vers le code de la version servie (NOYAU_SOURCE_URL côté serveur), sinon le dépôt officiel.
function useSourceUrl() {
  const [url, setUrl] = useState(SOURCE_URL);
  useEffect(() => { fetch("/version.json", { cache: "no-store" }).then((r) => r.json()).then((v) => { if (/^https?:\/\//.test(v?.sourceUrl || "")) setUrl(v.sourceUrl); }).catch(() => {}); }, []);
  return url;
}

// Pied des écrans d'accès : serveur visé, langue et thème réglables avant d'être connecté.
function AuthFooter() {
  const sourceUrl = useSourceUrl();
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== "light");
  const host = authServerHost();
  const toggleTheme = () => { const next = dark ? "light" : "noyau"; applyTheme(next, { ...currentAppearance(), mode: "theme" }); setDark(!dark); };
  return (
    <footer className="nyauth-footer">
      {host && <span className="nyauth-host" title={tr("Serveur Noyau")}><UiIcon name={location.protocol === "https:" || isNative ? "lock" : "globe"} size={13} /><span>{host}</span></span>}
      {isNative && <button type="button" className="nyauth-footer-button" onClick={() => window.dispatchEvent(new Event("noyau:configure-native"))}>{tr("Changer de serveur")}</button>}
      <span className="nyauth-footer-tools">
        <MenuSelect className="nyauth-lang" value={currentLanguage()} onChange={setLanguage} label={tr("Langue")} icon={<UiIcon name="globe" size={14} />} trigger={currentLanguage().toUpperCase()} options={LANGUAGE_OPTIONS} />
        <button type="button" className="nyauth-footer-button icon" onClick={toggleTheme} aria-label={dark ? tr("Passer au thème clair") : tr("Passer au thème sombre")} title={dark ? tr("Passer au thème clair") : tr("Passer au thème sombre")}><UiIcon name={dark ? "sun" : "moon"} size={15} /></button>
      </span>
      {/* Mention exigée par la licence (NOTICE, terme additionnel 1) : ne pas retirer. */}
      <a className="nyauth-attribution" href={sourceUrl} target="_blank" rel="noopener noreferrer">{tr("Propulsé par Noyau")}</a>
    </footer>
  );
}

function FirstRunSetup({ onLogin, initialCode = "" }) {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const mismatch = confirm && confirm !== password;
  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.trim(), name, email: email.trim() || undefined, password, remember: true }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("Installation impossible.")), { status: response.status, retryAfter: data.retryAfter, body: data });
      storeLogin(data);
      onLogin();
    } catch (reason) {
      setError(loginError(reason, "Installation impossible."));
      setLoading(false);
    }
  }
  return (
    <AuthShell>
      <p className="nyauth-step">{tr("Première installation")}</p>
      <h1>{tr("Crée le compte administrateur")}</h1>
      <p className="nyauth-lead">{tr("Ce compte gère les utilisateurs et les réglages de cette machine. Il ne voit pas le contenu des autres comptes.")}</p>
      <form className="nyauth-form" onSubmit={submit}>
        <div className="nyauth-field">
          <label htmlFor="setup-code">{tr("Code d’installation")}</label>
          <input id="setup-code" value={code} onChange={(event) => setCode(event.target.value)} autoFocus={!initialCode} autoComplete="off" spellCheck={false} className="nyauth-mono" />
          {initialCode ? <small className="nyauth-ok">{tr("Code repris de l’installateur.")}</small> : <small>{tr("Affiché dans le terminal où Noyau a démarré, et dans le fichier setup-code du dossier de données. Il ne sert qu’une fois.")}</small>}
        </div>
        <div className="nyauth-row">
          <div className="nyauth-field">
            <label htmlFor="setup-name">{tr("Nom")}</label>
            <input id="setup-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" autoFocus={Boolean(initialCode)} maxLength={50} />
          </div>
          <div className="nyauth-field">
            <label htmlFor="setup-email">{tr("E-mail")} <em>{tr("facultatif")}</em></label>
            <input id="setup-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          </div>
        </div>
        <div className="nyauth-field">
          <label htmlFor="setup-password">{tr("Mot de passe")}</label>
          <PasswordField id="setup-password" value={password} onChange={setPassword} autoComplete="new-password" />
          <PasswordStrength password={password} />
        </div>
        <div className="nyauth-field">
          <label htmlFor="setup-confirm">{tr("Confirme le mot de passe")}</label>
          <PasswordField id="setup-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {mismatch && <small className="nyauth-error-inline">{tr("Les mots de passe ne correspondent pas.")}</small>}
        </div>
        <AuthAlert error={error} />
        <button className="primary wide nyauth-submit" disabled={!code.trim() || !name.trim() || !password || password !== confirm || loading}>{loading ? tr("Création…") : tr("Créer le compte et entrer")}</button>
      </form>
    </AuthShell>
  );
}

// Lien d'invitation ou de réinitialisation (?invite=CODE) : la personne choisit son mot de passe et entre directement.
function InvitationAccept({ code, onLogin, onCancel }) {
  const [invite, setInvite] = useState(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const mismatch = confirm && confirm !== password;
  useEffect(() => {
    fetch(`/api/auth/invitation?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? setInvite(await response.json()) : setInvite({ invalid: true })))
      .catch(() => setInvite({ invalid: true }));
  }, [code]);
  const clearCode = () => { const params = new URLSearchParams(location.search); params.delete("invite"); const search = params.toString(); history.replaceState({}, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`); };
  const leave = () => { clearCode(); onCancel(); };
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/invitation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("Invitation impossible à utiliser.")), { status: response.status, retryAfter: data.retryAfter, body: data });
      storeLogin(data);
      clearCode();
      onLogin();
    } catch (reason) { setError(loginError(reason, "Invitation impossible à utiliser.")); setLoading(false); }
  }
  if (!invite) return <AuthShell><p className="nyauth-lead">{tr("Vérification du lien…")}</p></AuthShell>;
  if (invite.invalid) return <AuthShell><h1>{tr("Lien expiré")}</h1><p className="nyauth-lead">{tr("Ce lien a déjà servi ou n'est plus valable. Demande un nouveau lien à la personne qui administre Noyau.")}</p><button className="primary wide nyauth-submit" type="button" onClick={leave}>{tr("Aller à la connexion")}</button></AuthShell>;
  const reset = invite.kind === "reset";
  return (
    <AuthShell>
      <p className="nyauth-step">{reset ? tr("Réinitialisation") : tr("Invitation")}</p>
      <h1>{reset ? tr("Nouveau mot de passe") : tr("Bienvenue, {0}", invite.profile.name)}</h1>
      <p className="nyauth-lead">{reset ? tr("Choisis un nouveau mot de passe pour le compte {0}. Les appareils encore connectés seront déconnectés.", invite.profile.name) : tr("Choisis ton mot de passe pour activer ton compte. Tu ne verras que tes projets et ce qu'on te partage.")}</p>
      <form className="nyauth-form" onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value={invite.profile.id} readOnly hidden />
        <div className="nyauth-field">
          <label htmlFor="invite-password">{reset ? tr("Nouveau mot de passe") : tr("Mot de passe")}</label>
          <PasswordField id="invite-password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus />
          <PasswordStrength password={password} />
        </div>
        <div className="nyauth-field">
          <label htmlFor="invite-confirm">{tr("Confirme le mot de passe")}</label>
          <PasswordField id="invite-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {mismatch && <small className="nyauth-error-inline">{tr("Les mots de passe ne correspondent pas.")}</small>}
        </div>
        <AuthAlert error={error} />
        <button className="primary wide nyauth-submit" disabled={!password || password !== confirm || loading}>{loading ? tr("Activation…") : reset ? tr("Enregistrer et entrer") : tr("Activer mon compte")}</button>
      </form>
      <button type="button" className="nyauth-link nyauth-center" onClick={leave}>{tr("Retour à la connexion")}</button>
    </AuthShell>
  );
}

function SignupForm({ mode, onLogin, onBack }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const mismatch = confirm && confirm !== password;
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, email: email.trim(), password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("Inscription impossible.")), { status: response.status, retryAfter: data.retryAfter, body: data });
      if (data.pending) { setSent(true); setLoading(false); return; }
      storeLogin(data);
      onLogin();
    } catch (reason) { setError(loginError(reason, "Inscription impossible.")); setLoading(false); }
  }
  if (sent) return <>
    <h1>{tr("Demande envoyée")}</h1>
    <p className="nyauth-lead">{tr("Un administrateur doit valider ton compte. Tu pourras ensuite te connecter avec ton e-mail et ton mot de passe.")}</p>
    <button type="button" className="primary wide nyauth-submit" onClick={onBack}>{tr("Retour à la connexion")}</button>
  </>;
  return <>
    <h1>{tr("Créer un compte")}</h1>
    <p className="nyauth-lead">{mode === "approval" ? tr("Un administrateur validera ton compte avant ta première connexion.") : tr("Ton espace est privé : les autres comptes ne voient que ce que tu partages.")}</p>
    <form className="nyauth-form" onSubmit={submit}>
      <div className="nyauth-field"><label htmlFor="signup-name">{tr("Nom")}</label><input id="signup-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={50} autoFocus /></div>
      <div className="nyauth-field"><label htmlFor="signup-email">{tr("E-mail")}</label><input id="signup-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></div>
      <div className="nyauth-field"><label htmlFor="signup-password">{tr("Mot de passe")}</label><PasswordField id="signup-password" value={password} onChange={setPassword} autoComplete="new-password" /><PasswordStrength password={password} /></div>
      <div className="nyauth-field"><label htmlFor="signup-confirm">{tr("Confirme le mot de passe")}</label><PasswordField id="signup-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />{mismatch && <small className="nyauth-error-inline">{tr("Les mots de passe ne correspondent pas.")}</small>}</div>
      <AuthAlert error={error} />
      <button className="primary wide nyauth-submit" disabled={!name.trim() || !email.trim() || !password || password !== confirm || loading}>{loading ? tr("Envoi…") : mode === "approval" ? tr("Demander un compte") : tr("Créer mon compte")}</button>
    </form>
    <p className="nyauth-foot">{tr("Déjà un compte ?")} <button type="button" className="nyauth-link" onClick={onBack}>{tr("Se connecter")}</button></p>
  </>;
}

function Login({ onLogin, onOffline }) {
  const [setupCode] = useState(readSetupFragment);
  const [config, setConfig] = useState(null);
  const [inviteCode, setInviteCode] = useState(() => { try { return new URLSearchParams(location.search).get("invite") || ""; } catch { return ""; } });
  const [screen, setScreen] = useState("login");
  const [identifier, setIdentifier] = useState(() => { try { return new URLSearchParams(location.search).get("profile") || ""; } catch { return ""; } });
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // A phone app is expected to stay signed in after it is closed; a session-only cookie dies with the app.
  const [remember, setRemember] = useState(isNative);
  const [forgot, setForgot] = useState(false);
  const [biometricOffer, setBiometricOffer] = useState(null);
  const [passkeyOffer, setPasskeyOffer] = useState(null);
  const passwordRef = useRef(null);

  const [configNonce, setConfigNonce] = useState(0);
  useEffect(() => {
    fetch("/api/auth/profiles", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setConfig({ setupNeeded: data?.setupNeeded === true, picker: Boolean(data?.picker), signup: data?.signup || "closed", profiles: Array.isArray(data?.profiles) ? data.profiles : [] }))
      // Serveur muet : le formulaire reste utilisable, avec l'état affiché et une relance.
      .catch(() => setConfig({ setupNeeded: false, picker: false, signup: "closed", profiles: [], unreachable: true }));
  }, [configNonce]);

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const master = screen === "master";
      const res = await api("/api/auth", { method: "POST", body: JSON.stringify(master ? { password: token, remember } : { identifier: identifier.trim(), password: token, remember }) });
      storeLogin(res);
      if (isNative && res?.profile?.id) {
        try {
          const status = await biometricStatus(res.profile.id);
          if (status.available && !status.enabled) { setBiometricOffer({ profileId: res.profile.id, label: status.label, kind: status.kind }); return; }
        } catch { /* Login remains usable if biometric hardware is unavailable. */ }
      }
      if (!isNative && res?.profile?.id && await shouldOfferPasskey(res.profile.id).catch(() => false)) { setPasskeyOffer(res.profile.id); return; }
      setToken(""); onLogin();
    } catch (reason) {
      setError(loginError(reason));
    } finally {
      setLoading(false);
    }
  }

  const pick = (profile) => { setIdentifier(profile.id); setError(""); requestAnimationFrame(() => passwordRef.current?.querySelector("input")?.focus()); };

  if (inviteCode) return <InvitationAccept code={inviteCode} onLogin={onLogin} onCancel={() => setInviteCode("")} />;
  if (!config) return <AuthShell busy><p className="nyauth-lead nyauth-wait" role="status">{tr("Connexion à Noyau…")}</p></AuthShell>;
  if (config.setupNeeded) return <FirstRunSetup onLogin={onLogin} initialCode={setupCode} />;
  if (passkeyOffer) return <PasskeyOffer profileId={passkeyOffer} api={api} Mark={<Mark />} Shell={AuthShell} onDone={() => { setToken(""); setPasskeyOffer(null); onLogin(); }} />;
  if (biometricOffer) return <AuthShell><h1>{tr("Connexion plus rapide")}</h1><p className="nyauth-lead">{tr("Ouvre ce profil avec {0} sur ce téléphone ? Ton mot de passe ne sera pas enregistré.", biometricSensor(biometricOffer).with)}</p>{error?.tone === "quiet" ? <p className="biometric-hint" role="status">{error.detail}</p> : <AuthAlert error={error?.tone ? { title: error.title || error.detail, detail: error.title ? error.detail : "" } : error} />}<button className="primary wide nyauth-submit" type="button" disabled={loading} onClick={async () => { setLoading(true); setError(""); try { await enableBiometric(biometricOffer.profileId, token); setToken(""); setBiometricOffer(null); onLogin(); } catch (reason) { setError(describeBiometricError(reason, { sensor: biometricSensor(biometricOffer), context: "enroll" })); } finally { setLoading(false); } }}>{loading ? tr("Activation…") : tr("Activer {0}", biometricSensor(biometricOffer).name)}</button><button className="ghost wide" type="button" disabled={loading} onClick={() => { setToken(""); setBiometricOffer(null); onLogin(); }}>{tr("Plus tard")}</button></AuthShell>;
  if (screen === "signup") return <AuthShell><SignupForm mode={config.signup} onLogin={onLogin} onBack={() => { setScreen("login"); setError(""); }} /></AuthShell>;

  const master = screen === "master";
  const picked = config.picker ? config.profiles.find((profile) => profile.id === identifier) : null;
  return (
    <AuthShell>
      <h1>{master ? tr("Clé de secours") : tr("Connexion")}</h1>
      <p className="nyauth-lead">{master ? tr("Elle ouvre le compte principal. Elle se trouve dans le fichier access-token du dossier de données de Noyau, sur l’ordinateur qui l’héberge.") : tr("Entre ton identifiant ou ton e-mail et ton mot de passe.")}</p>
      {config.unreachable && !error && <div className="nyauth-banner" role="status"><AuthAlert error={loginError({ network: true })} /><button type="button" className="nyauth-link" onClick={() => { setConfig(null); setConfigNonce((value) => value + 1); }}>{tr("Réessayer")}</button></div>}
      {!master && config.picker && config.profiles.length > 0 && (
        <div className="nyauth-picker" role="group" aria-label={tr("Choisir un profil")}>
          {config.profiles.map((profile) => (
            <button type="button" key={profile.id} className={`nyauth-profile${profile.id === identifier ? " active" : ""}`} aria-pressed={profile.id === identifier} onClick={() => pick(profile)}>
              <span className="nyauth-avatar" aria-hidden="true"><AvatarFace url={profile.avatarUrl} name={profile.name} size={64} /></span>
              <span>{profile.name}</span>
            </button>
          ))}
        </div>
      )}
      <form className="nyauth-form" onSubmit={submit}>
        {!master && (
          <div className="nyauth-field">
            <label htmlFor="login-identifier">{tr("Identifiant ou e-mail")}</label>
            <input id="login-identifier" value={picked ? picked.name : identifier} onChange={(event) => { setIdentifier(event.target.value); setError(""); }} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus={!identifier} aria-invalid={Boolean(error) || undefined} />
          </div>
        )}
        <div className="nyauth-field" ref={passwordRef}>
          <div className="nyauth-label-row">
            <label htmlFor="login-password">{master ? tr("Clé de secours") : tr("Mot de passe")}</label>
            {!master && <button type="button" className="nyauth-link" onClick={() => setForgot(!forgot)} aria-expanded={forgot}>{tr("Mot de passe oublié ?")}</button>}
          </div>
          <PasswordField id="login-password" value={token} onChange={(value) => { setToken(value); setError(""); }} autoFocus={master || Boolean(identifier)} invalid={Boolean(error)} />
          {forgot && !master && <p className="nyauth-note" role="note">{tr("Demande à la personne qui administre Noyau un lien de réinitialisation. Il sert une seule fois et reste valable 24 heures.")}</p>}
        </div>
        <label className="nyauth-check">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span>{tr("Se souvenir de moi")}<small>{remember ? tr("Reste connecté 30 jours sur cet appareil.") : tr("Sinon la session se ferme après 12 heures.")}</small></span>
        </label>
        <AuthAlert error={error} id="login-password-error" />
        <button className="primary wide nyauth-submit" disabled={!token || (!master && !identifier.trim()) || loading}>{loading ? tr("Connexion…") : tr("Se connecter")}</button>
      </form>
      {!master && <PasskeyLoginButton native={isNative} before={<div className="nyauth-or" aria-hidden="true"><span>{tr("ou")}</span></div>} onDone={() => { setToken(""); onLogin(); }} />}
      {onOffline && <button className="ghost wide" type="button" onClick={onOffline}>{tr("Continuer hors ligne")}</button>}
      {!master && config.signup !== "closed" && <p className="nyauth-foot">{tr("Pas encore de compte ?")} <button type="button" className="nyauth-link" onClick={() => { setScreen("signup"); setError(""); }}>{config.signup === "approval" ? tr("Demander un compte") : tr("Créer un compte")}</button></p>}
      <p className="nyauth-foot subtle"><button type="button" className="nyauth-link muted" onClick={() => { setScreen(master ? "login" : "master"); setToken(""); setError(""); }}>{master ? tr("Retour à la connexion") : tr("Utiliser la clé de secours de la machine")}</button></p>
    </AuthShell>
  );
}

// Icones de trait coherentes: les emojis varient d'un appareil a l'autre et se decalent.
const UI_ICON_PATHS = {
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  download: "M12 3v12M7 10l5 5 5-5M4 20h16",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  send: "M4 12l16-8-6 16-3-7-7-1z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7",
  alert: "M12 8v5M12 16.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  sun: "M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  wifiOff: "M3 3l18 18M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.3-2.6M19 12.9a10 10 0 0 0-2.8-2M2 9.3a15 15 0 0 1 3.3-2.2M22 9.3A15 15 0 0 0 10.7 5M12 20h.01",
  serverOff: "M4 4h16v6H4zM4 14h8M4 14v6h8M8 7h.01M8 17h.01M15.5 15.5l5 5M20.5 15.5l-5 5",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  settings: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4",
};

// Date courte et de largeur stable pour la colonne « Modifié » : heure aujourd'hui, jour et mois sinon.
function fileDateLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

function UiIcon({ name, size = 16 }) {
  return (
    <svg className="ui-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={UI_ICON_PATHS[name]} />
    </svg>
  );
}

// Fermer un agent: choix explicite entre archiver (restaurable) et quitter pour de bon.
function askCloseAgent(session) {
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent("noyau:close-agent", { detail: { session, resolve } }));
  });
}

async function closeAgent(session) {
  const choice = await askCloseAgent(session);
  if (!choice) return false;
  if (choice === "exit") await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
  else await api(`/api/sessions/${encodeURIComponent(session.id)}/archive`, { method: "POST" });
  window.dispatchEvent(new Event("noyau:archives"));
  return true;
}

function CloseAgentHost() {
  const [request, setRequest] = useState(null);
  useEffect(() => {
    const open = (event) => setRequest(event.detail);
    window.addEventListener("noyau:close-agent", open);
    return () => window.removeEventListener("noyau:close-agent", open);
  }, []);
  useEffect(() => {
    if (!request) return undefined;
    const onKey = (event) => { if (event.key === "Escape") answer(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!request) return null;
  function answer(choice) {
    request.resolve(choice);
    setRequest(null);
  }
  const { session } = request;
  return (
    <Modal onClose={() => answer(null)} size="sm" className="close-agent-modal" title={tr("Fermer « {0} »", session.name)}
      actions={[{ key: "cancel", label: tr("Annuler"), onClick: () => answer(null) }]}>
        <div className="close-agent-choices">
          <button type="button" className="close-agent-choice" onClick={() => answer("archive")} autoFocus>
            <strong>{" "}{tr("Archiver")}</strong>
            <span>{tr("L'agent se ferme. Sa conversation reste dans « Agents archivés » pour le relancer plus tard.")}</span>
          </button>
          <button type="button" className="close-agent-choice danger" onClick={() => answer("exit")}>
            <strong>{tr("⏻ Quitter totalement")}</strong>
            <span>{tr("Ferme l'agent et tout ce qu'il a lancé (serveurs, scripts). Rien n'est gardé. Tes fenêtres (navigateur…) restent ouvertes.")}</span>
          </button>
        </div>
    </Modal>
  );
}

const projectImageCache = new Map();

function preloadProjectImage(src) {
  if (!isNative || !src || typeof src !== "string" || !src.startsWith("/api/")) return;
  if (projectImageCache.has(src)) return;
  cachedProjectImage(src, profileCacheKey("images"))
    .then((blob) => {
      if (!projectImageCache.has(src)) {
        projectImageCache.set(src, URL.createObjectURL(blob));
      }
    })
    .catch(() => {});
}

function useProjectImage(src) {
  const local = typeof src === "string" && src.startsWith("/api/");
  const cached = projectImageCache.get(src);
  // Vignette gardee en local: le logo s'affiche au premier rendu, sans attendre le cache asynchrone ni le reseau.
  const [resolved, setResolved] = useState(() => cached || (local ? readProjectThumb(src) || "" : src));
  useEffect(() => {
    if (!local) { setResolved(src); return; }
    if (projectImageCache.has(src)) {
      setResolved(projectImageCache.get(src));
      return;
    }
    setResolved(readProjectThumb(src) || "");
    let disposed = false;
    cachedProjectImage(src, profileCacheKey("images"))
      .then((blob) => {
        if (disposed) return;
        let objectUrl = projectImageCache.get(src);
        if (!objectUrl) {
          objectUrl = URL.createObjectURL(blob);
          projectImageCache.set(src, objectUrl);
        }
        setResolved(objectUrl);
      })
      .catch((error) => { if (!disposed && error?.code === "no-image") setResolved(""); });
    // A logo that changed or was removed on the server replaces the cached one without a reload.
    const changed = (event) => {
      if (disposed || event.detail?.src !== src) return;
      const previous = projectImageCache.get(src);
      // Every icon of this logo hears the event: they share one object URL.
      const next = event.detail.url ??= event.detail.blob ? URL.createObjectURL(event.detail.blob) : "";
      if (next) projectImageCache.set(src, next); else projectImageCache.delete(src);
      if (previous && previous !== next) setTimeout(() => URL.revokeObjectURL(previous), 1000);
      setResolved(next);
    };
    window.addEventListener("noyau:project-image", changed);
    return () => { disposed = true; window.removeEventListener("noyau:project-image", changed); };
  }, [src, local]);
  return projectImageCache.get(src) ?? resolved;
}

function ProjectImage({ src, ...props }) {
  const image = useProjectImage(src);
  return image ? <img src={image} {...props} /> : null;
}

function AgentIcon({ assistant, small = false, logoUrl = null, autonomous = null }) {
  const meta = assistantMeta[assistant] || assistantMeta.shell;
  const image = useProjectImage(logoUrl); const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  const icon = image && !failed
    ? <span className={`agent-icon project-logo ${small ? "small" : ""}`}><img src={image} alt="" onError={() => setFailed(true)} /></span>
    : hasEngineLogo(assistant)
      ? <span className={`agent-icon engine-brand ${meta.color} ${small ? "small" : ""}`}><EngineLogo id={assistant} size={small ? 16 : 22} /></span>
      : <span className={`agent-icon ${meta.color} ${small ? "small" : ""}`}>{meta.glyph}</span>;
  if (!autonomous) return icon;
  return <span className={`agent-icon-autonomous${autonomous.paused ? " paused" : ""}`}>{icon}<AutonomousBadge autonomous={autonomous}/></span>;
}

function ProjectIcon({ project, small = false }) {
  const image = useProjectImage(project?.logoUrl); const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  if (image && !failed) return <span className={`agent-icon project-logo ${small ? "small" : ""}`}><img src={image} alt="" onError={() => setFailed(true)} /></span>;
  return <span className={`agent-icon violet ${small ? "small" : ""}`}>{project ? (String(project.name || "").trim()[0] || "P").toUpperCase() : <AppIcon name="folder" size={16} />}</span>;
}

function RelativeTime({ date }) {
  const formatter = useMemo(() => new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" }), []);
  if (!date) return "inconnue";
  const seconds = Math.round((new Date(date).getTime() - Date.now()) / 1000);
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}


function providerQuota(quotas, assistant) {
  if (assistant === "codex") {
    const windows = quotas?.codex?.windows || [];
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  if (["claude", "claude-design"].includes(assistant)) {
    const windows = [quotas?.claude?.fiveHour, quotas?.claude?.sevenDay].filter(Boolean);
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  if (assistant === "antigravity") {
    const windows = quotas?.antigravity?.windows || [];
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  return null;
}

function formatReset(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return tr("Renouvellement inconnu");
  return `${tr("Renouvelé le")} ${new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value))}`;
}

// Sous un cadran, un seul petit repère: la date complète reste au survol.
function resetShort(value) {
  const minutes = Math.round((new Date(value).getTime() - Date.now()) / 60_000);
  if (!value || !Number.isFinite(minutes)) return "";
  if (minutes <= 0) return tr("renouvelé");
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  return tr("{0} j {1} h", Math.floor(hours / 24), hours % 24);
}

// Temps restant avant renouvellement: plus parlant qu'une date pour savoir si on peut lancer un agent.
function resetCountdown(value) {
  const target = new Date(value).getTime();
  if (!value || Number.isNaN(target)) return tr("renouvellement inconnu");
  const minutes = Math.round((target - Date.now()) / 60_000);
  if (minutes <= 0) return tr("renouvelé");
  if (minutes < 60) return tr("dans {0} min", minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? tr("dans {0} h {1}", hours, minutes % 60) : tr("dans {0} h", hours);
  return tr("dans {0} j {1} h", Math.floor(hours / 24), hours % 24);
}

function weatherLabel(code) {
  if (code === 0) return tr("Dégagé");
  if ([1, 2].includes(code)) return tr("Peu nuageux");
  if (code === 3) return tr("Couvert");
  if ([45, 48].includes(code)) return tr("Brouillard");
  if (code >= 51 && code <= 57) return tr("Bruine");
  if (code >= 61 && code <= 67) return tr("Pluie");
  if (code >= 71 && code <= 77) return tr("Neige");
  if (code >= 80 && code <= 82) return tr("Averses");
  if (code >= 85 && code <= 86) return tr("Neige");
  if (code >= 95) return tr("Orage");
  return tr("Variable");
}

const AGENT_SORT_MODES = ["recent", "alpha", "project"];

const AGENT_SORT_LABELS = {
  recent: tr("Récents"),
  alpha: "A-Z",
  project: tr("Projets"),
};

const AGENT_SORT_TOOLTIPS = {
  recent: tr("Tri : Activité la plus récente (favoris d'abord)"),
  alpha: tr("Tri : Alphabétique A-Z (favoris d'abord)"),
  project: tr("Tri : Par projet (favoris d'abord)"),
};

function getAgentTimestamp(session, lastInteractedMap = {}) {
  // Le terminal compte aussi: message d'un autre agent, sous-agent terminé, cycle autonome. Il reste immobile au repos.
  return Math.max(Number(lastInteractedMap?.[session.id]) || 0, Date.parse(session.activityAt || "") || 0, Date.parse(session.createdAt || "") || 0);
}

function sortAgents(sessions, mode = "recent", lastInteractedMap = {}) {
  if (mode === "project") {
    const projectStats = new Map();
    for (const session of sessions) {
      const pId = session.projectId || "__none__";
      const stats = projectStats.get(pId) || { maxTime: 0, hasFav: false, name: session.project?.name || "" };
      const time = getAgentTimestamp(session, lastInteractedMap);
      if (time > stats.maxTime) stats.maxTime = time;
      if (session.favorite) stats.hasFav = true;
      if (!stats.name && session.project?.name) stats.name = session.project.name;
      projectStats.set(pId, stats);
    }

    return [...sessions].sort((a, b) => {
      const pIdA = a.projectId || "__none__";
      const pIdB = b.projectId || "__none__";
      if (pIdA !== pIdB) {
        if (pIdA === "__none__") return 1;
        if (pIdB === "__none__") return -1;
        const statsA = projectStats.get(pIdA);
        const statsB = projectStats.get(pIdB);
        if (statsA.hasFav !== statsB.hasFav) return statsB.hasFav ? 1 : -1;
        if (statsA.maxTime !== statsB.maxTime) return statsB.maxTime - statsA.maxTime;
        return (statsA.name || "").localeCompare(statsB.name || "", "fr");
      }
      // Inside same project:
      const favA = a.favorite ? 1 : 0;
      const favB = b.favorite ? 1 : 0;
      if (favA !== favB) return favB - favA;
      const timeDiff = getAgentTimestamp(b, lastInteractedMap) - getAgentTimestamp(a, lastInteractedMap);
      if (timeDiff !== 0) return timeDiff;
      return (a.name || "").localeCompare(b.name || "", "fr");
    });
  }

  return [...sessions].sort((a, b) => {
    // 1. Toujours les favoris d'abord
    const favA = a.favorite ? 1 : 0;
    const favB = b.favorite ? 1 : 0;
    if (favA !== favB) return favB - favA;

    // 2. Récents : la dernière activité, de toi ou dans son terminal, en premier
    if (mode === "recent") {
      const timeDiff = getAgentTimestamp(b, lastInteractedMap) - getAgentTimestamp(a, lastInteractedMap);
      if (timeDiff !== 0) return timeDiff;
      return (a.name || "").localeCompare(b.name || "", "fr");
    }

    // 3. Alphabétique
    if (mode === "alpha") {
      return (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" });
    }

    return 0;
  });
}








// Pastille « nouvelle version » : lue pour un admin seulement, jamais pour un membre.
function UpdateAvailabilityWatch({ admin, profileId }) {
  useEffect(() => {
    if (!admin) { setUpdateAvailability(null); return undefined; }
    void refreshUpdateAvailability(api);
    const timer = setInterval(() => refreshUpdateAvailability(api), 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [admin, profileId]);
  return null;
}

function AdminMenuEntry({ onClick }) {
  const update = useUpdateAvailability();
  return <button type="button" className={update.available ? "has-update-pin" : undefined} onClick={onClick} aria-label={update.available ? tr("Administration · Noyau {0} disponible", update.version) : undefined}>
    {tr("Administration")}{update.available && <i className="ny-update-pin" aria-hidden="true" />}
  </button>;
}

// A person's comment shows their photo when their account has one; agents and older comments keep the text badge.
function CommentAvatar({ comment, isAgent }) {
  const url = isAgent ? null : profileAvatarUrl({ id: comment.authorId, name: comment.author });
  return <span className={`todo-comment-avatar ${isAgent ? "agent" : "user"}${url ? " has-photo" : ""}`}>
    {url ? <AvatarFace url={url} name={comment.author} size={64} fallback={tr("Profil")} /> : isAgent ? tr("Agent") : tr("Profil")}
  </span>;
}

// Menu du compte (pied de la barre latérale) : plus de bascule entre profils, chacun se connecte avec son propre compte.
const isAdminProfile = (profile) => Boolean(profile?.primary || profile?.role === "admin");
function AccountMenu({ profile, onView, onLogout }) {
  const [open, setOpen] = useState(false);
  const label = profile?.name || tr("Mon compte");
  const ref = useRef(null);
  useDismiss(open, () => setOpen(false), ref);
  const go = (view, section) => { setOpen(false); if (section) (view === "admin" ? openAdminSection : openSettingsSection)(section); onView(view); };
  return (
    <div className="profile-switcher" ref={ref}>
      {open && (
        <>
          <button className="profile-menu-backdrop" onClick={() => setOpen(false)} aria-label={tr("Fermer le menu du compte")} />
          <nav className="profile-menu" aria-label={tr("Mon compte")}>
            <div className="profile-menu-who"><span><AvatarFace url={profile?.avatarUrl} name={label} size={64} /></span><strong>{label}<small>{isAdminProfile(profile) ? tr("Administrateur") : tr("Utilisateur")}</small></strong></div>
            <button type="button" onClick={() => go("settings", "compte")}>{tr("Mon compte")}</button>
            {isAdminProfile(profile) && <AdminMenuEntry onClick={() => go("admin")} />}
            <button type="button" className="profile-logout" onClick={() => { setOpen(false); onLogout(); }}>{tr("Se déconnecter")}</button>
          </nav>
        </>
      )}
      <button className="profile-chip" onClick={() => setOpen((value) => !value)} aria-label={tr("Compte de {0}", label)} aria-expanded={open}>
        <span><AvatarFace url={profile?.avatarUrl} name={label} size={64} /></span>
        <strong>{label}</strong>
        <i aria-hidden="true">▾</i>
      </button>
    </div>
  );
}

function Sidebar({ sessions, projects = [], activeId, view, onOpen, onView, onOpenMap, onNew, onLogout, open, onClose, profiles, profileId, todoUnread = 0, shareCount = 0, sortMode = "recent", onCycleSort, lastInteractedMap = {}, folded = false, onToggleFold }) {
  return <ShellSidebar folded={folded} onToggleFold={onToggleFold} sessions={sessions} projects={projects} activeId={activeId} view={view} onOpen={onOpen} onView={onView} onOpenMap={onOpenMap} onNew={onNew} open={open} onClose={onClose} storageKey={profileCacheKey("agents-collapsed-projects")} todoUnread={todoUnread} shareCount={shareCount} sortMode={sortMode} onCycleSort={onCycleSort} sortLabel={AGENT_SORT_TOOLTIPS[sortMode] || tr("Trier les agents")} lastInteractedMap={lastInteractedMap}
    brand={<Mark />} isAdmin={isAdminProfile(profiles.find((item) => item.id === profileId))} profileSlot={<AccountMenu profile={profiles.find((item) => item.id === profileId)} onView={(next) => { onView(next); onClose?.(); }} onLogout={onLogout} />} footerSlot={<AgentArchives onOpen={(id) => { onOpen(id); onClose(); }} compact />}
    renderAgentIcon={(session) => <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />} renderProjectIcon={(project) => <ProjectIcon project={project} small />} renderTeamGroups={renderTeamGroups} agentLabel={(session) => assistantMeta[session.assistant]?.label || session.assistant || ""} />;
}

function Header({ title, subtitle, onMenu, actionLabel = tr("Nouvel agent"), onAction, onCreate, onBack, backLabel }) {
  const [network, setNetwork] = useState(null);
  useEffect(() => { if (!isNative) return; let disposed = false; const update = () => nativeNetworkStatus().then((value) => { if (!disposed) setNetwork(value); }).catch(() => {}); update(); window.addEventListener("noyau:network-return", update); return () => { disposed = true; window.removeEventListener("noyau:network-return", update); }; }, []);
  return <PageHeader title={title} subtitle={subtitle} note={isNative && network ? `${tr(networkLabel(network))} ${tr("· VPN non vérifiable")}` : null} onMenu={onMenu} actionLabel={actionLabel} onAction={onAction} actionSlot={onCreate ? <NewMenuButton onSelect={onCreate} /> : null} onBack={onBack} backLabel={backLabel} inboxSlot={<><SyncStatus /><NotificationBell api={api} /><InboxButton api={api} /></>} />;
}

// Plein ecran natif: dispo sur le PC (Firefox, Chrome), absent sur iOS ou l'API n'existe pas.
function FullscreenToggle({ className = "" }) {
  const [full, setFull] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  if (isNative || !document.fullscreenEnabled) return null;
  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch (error) {
      noyauAlert(tr("Plein écran refusé: {0}", error.message));
    }
  };
  return (
    <button className={`fullscreen-toggle ${className}`} onClick={toggle} title={full ? tr("Quitter le plein écran (F11)") : tr("Passer en plein écran (F11)")} aria-label={full ? tr("Quitter le plein écran") : tr("Passer en plein écran")}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {full
          ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
          : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
      </svg>
    </button>
  );
}

function TouchSystemBar({ sessions, onHome, onNew }) {
  const [now, setNow] = useState(new Date());
  const [online, setOnline] = useState(navigator.onLine);
  const [sleeping, setSleeping] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    const updateNetwork = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateNetwork);
    window.addEventListener("offline", updateNetwork);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", updateNetwork);
      window.removeEventListener("offline", updateNetwork);
    };
  }, []);
  const working = sessions.filter(({ agentStatus }) => agentStatus?.state === "working").length;
  const waiting = sessions.filter(({ agentStatus }) => agentStatus?.state === "waiting").length;
  const time = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" }).format(now);
  const date = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "2-digit", month: "short" }).format(now);
  async function sleepDisplay() {
    setSleeping(true);
    try {
      await api("/api/system/display/sleep", { method: "POST" });
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setSleeping(false);
    }
  }
  return (
    <header className="touch-system-bar">
      <button className="touch-system-home" onClick={onHome}><Mark /><span><strong>{tr("NOYAU")}</strong><small>{tr("DESK OS")}</small></span></button>
      <div className="touch-system-stats">
        <span><i className="available" /><b>{sessions.length}</b> agents</span>
        <span><i className="working" /><b>{working}</b> travail</span>
        <span><i className="waiting" /><b>{waiting}</b> attente</span>
        <span><i className={online ? "available" : "offline"} />{online ? "PC local" : tr("Hors ligne")}</span>
      </div>
      <button className="touch-system-new" onClick={onNew}>{tr("＋ Agent")}</button>
      <FullscreenToggle className="touch-system-fullscreen" />
      <button className="touch-system-sleep" onClick={sleepDisplay} disabled={sleeping} title={tr("Éteindre écran jusqu’au prochain toucher")}>{tr("◐ Écran")}</button>
      <time dateTime={now.toISOString()}><strong>{time}</strong><small>{date}</small></time>
    </header>
  );
}

const CONTEXT_DISMISS_KEY = "noyau:context-dismissed";
const CONTEXT_GAUGE_STEPS = 10;

function readDismissed() {
  try { return JSON.parse(localStorage.getItem(CONTEXT_DISMISS_KEY)) || {}; } catch { return {}; }
}

function writeDismissed(next) {
  try { localStorage.setItem(CONTEXT_DISMISS_KEY, JSON.stringify(next)); } catch { /* stockage optionnel */ }
}

// Jauge graduee: chaque cran represente 10% de fenetre consommee.
function ContextGauge({ advice, small = false }) {
  if (!advice) return null;
  const used = Math.max(0, Math.min(100, 100 - advice.percent));
  const lit = Math.round((used / 100) * CONTEXT_GAUGE_STEPS);
  return (
    <span className={`context-gauge ${advice.level}${small ? " small" : ""}`} title={`${advice.percent}% de contexte restant${advice.message ? ` · ${advice.message}` : ""}`}>
      <span className="context-gauge-steps" aria-hidden="true">
        {Array.from({ length: CONTEXT_GAUGE_STEPS }, (_, index) => <i key={index} className={index < lit ? "on" : ""} />)}
      </span>
      <b>{advice.estimated ? "~" : ""}{advice.percent}%</b>
    </span>
  );
}




function DashboardAgentCard({ session, onOpen, onEdit, onFavorite, onArchive }) {
  const [descOpen, setDescOpen] = useState(false);
  useEscape(descOpen, () => setDescOpen(false));
  return (
    <article className="agent-card">
      <button className="agent-card-open" onClick={() => onOpen(session.id)}>
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} />
        <span className="agent-info">
          <strong>
            <b className={`assistant-chip ${session.assistant}`} title={`${assistantMeta[session.assistant]?.label || session.assistant}${session.switchedFrom ? tr(" · basculé depuis {0}", assistantMeta[session.switchedFrom]?.label || session.switchedFrom) : ""}`}>{assistantMeta[session.assistant]?.glyph || "?"}</b>
            {session.switchedFrom && <i className="switched-mark" title={tr("Basculé depuis {0}", assistantMeta[session.switchedFrom]?.label || session.switchedFrom)}>↔</i>}
            {session.favorite && <b className="favorite-star" title={tr("Favori")} aria-label={tr("Favori")}>★</b>}
            <span className="agent-name">{session.name}</span>
            {session.canEdit === false && <b className="shared-chip" title={tr("Agent partagé par {0}", session.owner?.name || "autre profil")}>⇄ {session.owner?.name || tr("partagé")}</b>}
            {session.canEdit !== false && session.shared && <b className="shared-chip own" title={tr("Agent partagé avec les autres profils")}>⇄<span className="shared-chip-label">{" "}{tr("partagé")}</span></b>}
          </strong>
          {session.description ? (
            <small className="agent-desc-line" title={session.description}>
              <span className="agent-desc-text">{session.description}</span>
              <span className="agent-desc-sub"> · {session.project?.name || tr("Sans projet")}</span>
            </small>
          ) : (
            <small>{session.project?.name || tr("Sans projet")} · {session.cwd || session.id}</small>
          )}
          <em><i className={`agent-state-dot ${session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available"}`} /> {tr(session.agentStatus?.label || "Disponible")} · {session.contextAdvice ? <><ContextGauge advice={session.contextAdvice} small /> · </> : Number.isFinite(Number(session.usage?.contextPercent)) ? <>{session.usage.contextPercent}{tr("% contexte")} · </> : null}<RelativeTime date={session.activityAt} /></em>
        </span>
        <span className="open-arrow">›</span>
      </button>
      {descOpen && (
        <>
          <div className="agent-desc-backdrop" onClick={(e) => { e.stopPropagation(); setDescOpen(false); }} />
          <div className="agent-desc-popover card-desc-popover" onClick={(e) => e.stopPropagation()}>
          <div className="agent-desc-popover-head">
            <strong>{session.name}</strong>
            <button type="button" onClick={() => setDescOpen(false)} aria-label={tr("Fermer")}>×</button>
          </div>
          <p>{session.description || tr("Aucune description renseignée pour cet agent.")}</p>
          {session.managed && session.canEdit !== false && onEdit && (
            <button
              type="button"
              className="agent-desc-edit-link"
              onClick={() => {
                setDescOpen(false);
                onEdit(session.id);
              }}
            >
              {tr("Modifier")}
            </button>
          )}
        </div>
      </>)}
      {session.managed && session.canEdit !== false && (
        <div className="agent-card-actions">
          <button
            type="button"
            className="agent-desc-btn"
            title={session.description ? tr("Description : {0}", session.description) : tr("Voir la description de l'agent")}
            onClick={() => setDescOpen((v) => !v)}
            aria-label={tr("Description de l'agent")}
          >
            <AppIcon name="info" size={15} />
          </button>
          <button className={`agent-card-favorite ${session.favorite ? "active" : ""}`} onClick={() => onFavorite(session)} aria-label={`${session.favorite ? tr("Retirer") : tr("Ajouter")} favori`}>★</button>
          {!session.core && <button className="agent-card-archive" onClick={() => onArchive(session)} title={tr("Fermer l'agent (archiver ou quitter)")} aria-label={tr("Fermer {0}", session.name)}>⏻</button>}
          <button className="agent-card-edit" onClick={() => onEdit(session.id)} aria-label={tr("Éditer {0}", session.name)} title={tr("Éditer")}>✎<span className="agent-card-edit-label">{" "}{tr("Éditer")}</span></button>
        </div>
      )}
    </article>
  );
}


// Vue d'une tache ouverte depuis la conversation, avec retour vers l'agent.
function TodoDetailOverlay({ todo, onClose, onTag }) {
  const [entry, setEntry] = useState(todo);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addComment(event) {
    event.preventDefault();
    if (!comment.trim()) return;
    setBusy(true);
    try {
      const result = await api(`/api/todos/${encodeURIComponent(entry.id)}/comments`, { method: "POST", body: JSON.stringify({ text: comment }) });
      setEntry(result.todo || entry);
      setComment("");
      setError("");
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="todo-detail-overlay">
      <header>
        <button className="todo-detail-back" onClick={onClose}>{tr("‹ Retour à l’agent")}</button>
        <b className="todo-ref-pill">{todoRef(entry.id)}</b>
        <select
          className={`todo-assignee-select ${assigneeClass(getTodoAssignee(entry))}`}
          value={getTodoAssignee(entry)}
          onChange={async (e) => {
            const nextVal = e.target.value;
            const isBoth = nextVal === "all" || nextVal === "both";
            try {
              const res = await api(`/api/todos/${encodeURIComponent(entry.id)}`, {
                method: "PATCH",
                body: JSON.stringify({ assignee: nextVal, shared: isBoth }),
              });
              setEntry(res.todo || { ...entry, assignee: nextVal, shared: isBoth });
              window.dispatchEvent(new Event("noyau:todos"));
            } catch {}
          }}
          title={tr("Changer l'attribution")}
          aria-label={tr("Attribution de la tâche")}
        >
          <AssigneeOptions />
        </select>
        {onTag && <button className="ghost" onClick={() => { onTag(entry); onClose(); }}>{tr("Taguer dans la conversation")}</button>}
      </header>
      <div className="todo-detail-body">
        <h2>{entry.text}</h2>
        <p className="todo-detail-meta">
          {entry.status === "done" ? tr("Terminé") : entry.status === "review" ? tr("À tester / valider") : tr("À faire")}
          {entry.dueDate ? tr(" · échéance {0}", entry.dueDate.split("-").reverse().join("/")) : ""}
          {entry.activityAt ? tr(" · dernière activité {0}", formatCommentDate(entry.activityAt)) : ""}
        </p>
        <div className="todo-comments-list">
          {(entry.comments || []).map((item) => {
            const isAgent = isCommentByAgent(item);
            const authorText = item.author
              ? (isAgent ? (item.author.startsWith("IA ·") ? item.author : `IA · ${item.author}`) : item.author)
              : (isAgent ? "IA" : tr("Vous"));
            return (
              <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={item.id}>
                <div className="todo-comment-meta">
                  <CommentAvatar comment={item} isAgent={isAgent} />
                  <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                    {authorText}
                  </strong>
                  <span className="todo-comment-time">{formatCommentDate(item.createdAt)}</span>
                </div>
                <p className="todo-comment-text">{item.text}</p>
              </div>
            );
          })}
          {!(entry.comments || []).length && <p className="todo-comments-empty">{tr("Aucun commentaire pour le moment.")}</p>}
        </div>
        {error && <p className="form-error">{error}</p>}
        <form className="todo-comment-form" onSubmit={addComment}>
          <input value={comment} onChange={(event) => setComment(event.target.value)} placeholder={tr("Ajouter un commentaire…")} maxLength="2000" />
          <button className="primary" disabled={busy || !comment.trim()}>{busy ? "…" : tr("Commenter")}</button>
        </form>
      </div>
    </div>
  );
}

function AgentArchives({ onOpen, compact = false }) {
  const [archives, setArchives] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await api("/api/agents/archives");
      setArchives(result.archives || []);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // Un archivage ailleurs dans l'ecran rafraichit immediatement la liste.
    window.addEventListener("noyau:archives", load);
    const timer = setInterval(load, open ? 20_000 : 60_000);
    return () => { window.removeEventListener("noyau:archives", load); clearInterval(timer); };
  }, [open, load]);

  async function restore(archive) {
    setBusy(archive.id);
    try {
      const result = await api(`/api/agents/archives/${encodeURIComponent(archive.id)}/restore`, { method: "POST" });
      setArchives(result.archives || []);
      setError("");
      if (result.session?.id) onOpen?.(result.session.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function forget(archive) {
    if (!await noyauConfirm(tr("Oublier définitivement l'archive « {0} » ?", archive.name), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    setBusy(archive.id);
    try {
      const result = await api(`/api/agents/archives/${encodeURIComponent(archive.id)}`, { method: "DELETE" });
      setArchives(result.archives || []);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <details className={`agent-archives ${compact ? "compact" : ""}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="agent-group-chevron">›</span>
        <strong>{tr("Agents archivés")}</strong>
        <small>{archives.length ? tr(archives.length > 1 ? "{0} restaurables" : "{0} restaurable", archives.length) : tr("aucun")}</small>
      </summary>
      {error && <p className="finance-error">{error}</p>}
      <div className="agent-archive-list">
        {archives.map((archive) => (
          <article className="agent-archive-row" key={archive.id} title={archive.cwd || ""}>
            <div className="agent-archive-row__info">
              <strong>{archive.name}</strong>
              <small>
                {[assistantMeta[archive.assistant]?.label || archive.assistant, archive.cwd ? ` ${archive.cwd.split("/").filter(Boolean).pop()}` : null, formatCommentDate(archive.archivedAt)].filter(Boolean).join(" · ")}
                {archive.reason === "reaped" ? tr(" · fermé tout seul") : ""}
              </small>
            </div>
            <div className="agent-archive-actions">
              <button className="agent-archive-restore" aria-label={`Restaurer ${archive.name}`} onClick={() => restore(archive)} disabled={busy === archive.id} title={tr("Relancer cet agent avec son fil de discussion")}>
                {busy === archive.id ? "…" : <>↺<span>{" "}{tr("Restaurer")}</span></>}
              </button>
              <button className="agent-archive-forget" onClick={() => forget(archive)} disabled={busy === archive.id} title={tr("Oublier définitivement cette archive")} aria-label={`Oublier ${archive.name}`}><AppIcon name="trash" size={16}/></button>
            </div>
          </article>
        ))}
        {!archives.length && <p className="todo-column-empty">{tr("Aucun agent archivé pour le moment.")}</p>}
      </div>
    </details>
  );
}

function formatMb(value) {
  if (value === null || value === undefined) return "—";
  return value >= 1024 ? tr("{0} Go", (value / 1024).toFixed(1)) : tr("{0} Mo", value);
}

function resourceLevel(value, warn = 70, alert = 85) {
  if (!Number.isFinite(value)) return "idle";
  return value >= alert ? "alert" : value >= warn ? "warn" : "ok";
}

function ResourceGauge({ label, percent, detail, warn = 70, alert = 85 }) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null;
  return (
    <div className={`resource-gauge ${resourceLevel(value, warn, alert)}`} title={detail}>
      <span className="resource-gauge__label">{label}</span>
      <b>{value === null ? "—" : `${value}%`}</b>
      <i className="resource-gauge__bar"><i style={{ width: `${value ?? 0}%` }} /></i>
    </div>
  );
}

function ResourcesPanel({ onOpen, onSessionsChanged }) {
  // Derniere mesure connue affichee aussitot; la fraiche la remplace des qu'elle arrive.
  const [data, setData] = useState(() => cachedView("resources"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState("cpu");
  const [killing, setKilling] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(profileCacheKey("resources-open")) === "1"; } catch { return false; }
  });

  useEffect(() => {
    let disposed = false;
    let timer = null;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const next = await api("/api/system/resources");
          // An incomplete payload must not take the whole home screen down.
          if (!disposed && next?.cpu && next?.memory) { setData(next); storeView("resources", next); setError(""); }
        } catch (reason) {
          if (!disposed) setError(reason.message);
        }
      }
      if (!disposed) timer = setTimeout(tick, 8000);
    };
    tick();
    return () => { disposed = true; clearTimeout(timer); };
  }, [refreshKey]);

  async function kill(item) {
    const label = item.projectName ? `${item.name} (${item.projectName})` : item.name;
    const launched = (item.detachedApps || []).filter((app) => !app.gui);
    const spared = (item.detachedApps || []).filter((app) => app.gui);
    const message = item.kind === "session"
      ? [
        tr("Archiver « {0} » et tuer ses {1} processus ({2}) ?", label, item.processes, formatMb(item.rssMb)),
        launched.length ? tr("Aussi fermés (lancés par l'agent) : {0}.", launched.map((app) => `${app.name} ${formatMb(app.rssMb)}`).join(", ")) : "",
        spared.length ? tr("Conservés (applis graphiques) : {0}.", spared.map((app) => `${app.name} ${formatMb(app.rssMb)}`).join(", ")) : "",
        tr("L'agent reste restaurable depuis « Agents archivés »."),
      ].filter(Boolean).join("\n\n")
      : tr("Tuer « {0} » (pid {1}, {2} processus, {3}) ? Session hors Noyau : non restaurable.", label, item.pid, item.processes, formatMb(item.rssMb));
    if (!await noyauConfirm(message)) return;
    setKilling(item.id);
    try {
      const body = item.kind === "session" ? { sessionId: item.id } : { pid: item.pid };
      const result = await api("/api/system/resources/kill", { method: "POST", body: JSON.stringify(body) });
      const freed = item.rssMb + (item.detachedApps || []).filter((app) => !app.gui).reduce((total, app) => total + app.rssMb, 0);
      setStatus(tr("{0} fermé · ~{1} libérés", result.name, formatMb(freed)));
      setData((current) => current && { ...current, agents: current.agents.filter((a) => a.id !== item.id) });
      if (item.kind === "session") {
        window.dispatchEvent(new Event("noyau:archives"));
        onSessionsChanged?.();
      }
      setTimeout(() => setRefreshKey((k) => k + 1), 3000);
    } catch (reason) {
      noyauAlert(reason.message);
    } finally {
      setKilling("");
    }
  }

  function toggle(event) {
    const next = event.currentTarget.open;
    setOpen(next);
    try { localStorage.setItem(profileCacheKey("resources-open"), next ? "1" : "0"); } catch {}
  }

  async function optimize(event, focus = null) {
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setStatus("");
    try {
      const result = await api("/api/system/resources/optimize", { method: "POST", body: JSON.stringify(focus ? { focus } : {}) });
      setStatus(result.reused ? tr("Instantané envoyé") : tr("Agent lancé"));
      if (result.agentId) setTimeout(() => onOpen?.(result.agentId), 1200);
    } catch (reason) {
      setStatus(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const formatResourceHint = (hint) => {
    const v = hint?.vars || {};
    switch (hint?.key) {
      case "disk": return tr("Disque à {0}% ({1} Go libres)", v.percent, v.availableGb);
      case "ram_high": return tr("RAM à {0}% ({1} Mo dispo)", v.percent, v.availableMb);
      case "ram_medium": return tr("RAM à {0}%", v.percent);
      case "swap": return tr("Swap utilisé : {0} Mo", v.usedMb);
      case "load": return tr("Charge 5 min {0} > {1} cœurs", v.load, v.cores);
      case "cpu": return tr("CPU à {0}%", v.percent);
      case "hog": return tr("{0}{1} consomme {2}% d'un cœur", v.prefix, v.name, v.percent);
      case "heavy_agents": return v.count > 1 ? tr("{0} agents > 1,5 Go RAM", v.count) : tr("{0} agent > 1,5 Go RAM", v.count);
      case "gpu": return tr("{0} à {1}%", v.name, v.percent);
      case "docker": return tr("Docker : {0} Go sur {1} conteneurs", v.gb, v.count);
      default: return hint?.text || "";
    }
  };
  const memory = data?.memory;
  const gpus = data?.gpus || [];
  const hints = (data?.hints || []).map((hint) => ({ ...hint, label: formatResourceHint(hint) }));
  const worst = hints.some((h) => h.level === "high") ? "high" : hints.some((h) => h.level === "medium") ? "medium" : hints.length ? "low" : "";
  const rows = (tab === "ram" ? data?.topMemory : tab === "agents" ? data?.agents : tab === "swap" ? data?.topSwap : data?.topCpu) || [];
  const maxSwap = Math.max(1, ...rows.map((r) => r.swapMb || 0));
  const maxCpu = Math.max(100, ...rows.map((r) => r.cpuPercent || 0));
  const maxRss = Math.max(1, ...rows.map((r) => r.rssMb || 0));
  // Le Xe intégré ne sert qu'à l'écran: seul le Xe Max reste en bandeau, une alerte signale quand même une charge élevée.
  const summaryGpus = gpus.length > 1 ? gpus.filter((gpu) => !/iris xe(?! max)/i.test(gpu.name)) : gpus;
  const gpuShort = (name) => name.replace(/Graphics/i, "").replace(/Iris Xe/i, "Xe").trim() || "GPU";

  return (
    <details className="panel resources-panel" open={open} onToggle={toggle}>
      <summary className="resources-summary">
        <span className="resources-summary__title">
          <span className="resources-chevron" aria-hidden="true">›</span>
          <strong>{tr("Ressources")}</strong>
          {worst && <em className={`resources-alert-dot ${worst}`} title={hints.map((h) => h.label).join("\n")}>{hints.length}</em>}
        </span>
        {data ? (
          <span className="resource-gauges">
            <ResourceGauge label="CPU" percent={data.cpu.percent} detail={`Load ${data.cpu.loadAvg.join(" · ")} / ${data.cpu.cores} threads`} />
            <ResourceGauge label="RAM" percent={memory.percent} detail={`${formatMb(memory.usedMb)} / ${formatMb(memory.totalMb)} · ${formatMb(memory.availableMb)} ${tr("dispo")}`} />
            {memory.swapTotalMb > 0 && <ResourceGauge label={tr("Swap")} percent={memory.swapPercent} detail={`${formatMb(memory.swapUsedMb)} / ${formatMb(memory.swapTotalMb)}`} warn={50} alert={75} />}
            {data.disk && <ResourceGauge label={tr("Stockage")} percent={data.disk.percent} detail={`${formatKb(data.disk.usedKb)} / ${formatKb(data.disk.totalKb)} · ${formatKb(data.disk.availableKb)} ${tr("libres")}`} warn={80} alert={90} />}
            {summaryGpus.map((gpu) => (
              <ResourceGauge key={gpu.id} label={gpuShort(gpu.name)} percent={gpu.busyPercent} detail={`${gpu.name}${gpu.freqMhz ? ` · ${gpu.freqMhz}/${gpu.maxFreqMhz} MHz` : ""}`} />
            ))}
          </span>
        ) : (
          error ? <small className="resources-loading">{error}</small> : null
        )}
      </summary>
      <button type="button" className="resources-optimize" onClick={optimize} disabled={busy || !data} title={tr("Un agent analyse et propose des optimisations. Il ne stoppe rien sans ta confirmation.")}>
        {busy ? "…" : status || tr("Optimiser")}
      </button>
      {data && (
        <div className="resources-detail">
          {hints.length > 0 && (
            <ul className="resource-hints">
              {hints.map((hint) => <li key={hint.text} className={hint.level}>{hint.label}</li>)}
            </ul>
          )}
          <div className="resources-detail__bar">
            <div className="resource-tabs" role="tablist">
              {[["cpu", tr("Top CPU")], ["ram", tr("Top RAM")], ["swap", tr("Swap")], ["agents", tr("Sessions IA")], ["storage", tr("Stockage")]].map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <small>{data.processCount}{" "}{tr("processus ·")}{" "}{data.cpu.cores}{" "}{tr("threads · load")}{" "}{data.cpu.loadAvg[0]}</small>
          </div>
          {tab === "swap" && (
            <div className="resource-swap-help">
              <p>
                <b>{formatMb(memory.swapUsedMb)}</b> / {formatMb(memory.swapTotalMb)}{" "}{tr("utilisés · swappiness")}{" "}{memory.swappiness ?? "?"}
                <button type="button" className="resources-optimize" onClick={(event) => optimize(event, "swap")} disabled={busy}><AppIcon name="settings" size={15}/>{" "}{tr("Optimiser le swap")}</button>
              </p>
            </div>
          )}
          {tab === "storage" && <StorageDetails api={api}/>}
          <div className="resource-table" role="table" style={tab === "storage" ? { display: "none" } : undefined}>
            <div className={`resource-row head ${tab === "agents" ? "with-action" : ""}`} role="row"><span>{tab === "agents" ? tr("Session") : tr("Processus")}</span><span>{tab === "swap" ? tr("Swap") : "CPU"}</span><span>{tr("RAM")}</span>{tab === "agents" && <span />}</div>
            {rows.slice(0, tab === "agents" ? 20 : tab === "swap" ? 10 : 6).map((item) => (
              <div className={`resource-row ${tab === "agents" ? "with-action" : ""} ${item.kind === "external" ? "external" : ""}`} role="row" key={item.id || item.pid} title={item.command || item.name}>
                <span className="resource-row__name">
                  <b>{item.name}</b>
                  <small>
                    {tab === "agents"
                      ? [item.projectName ? ` ${item.projectName}` : item.kind === "session" ? tr("Sans projet") : null, item.assistant, `${item.processes} proc.`].filter(Boolean).join(" · ")
                      : item.agentName || `pid ${item.pid}`}
                  </small>
                  {tab === "agents" && item.detachedApps?.length > 0 && (
                    <small className="resource-row__launched" title={tr("Processus lancés par l'agent, détachés de sa session")}>
                      {tr("↳ a lancé :")}{" "}{item.detachedApps.slice(0, 3).map((app) => `${app.name} ${formatMb(app.rssMb)}${app.gui ? " " : ""}`).join(" · ")}
                    </small>
                  )}
                </span>
                {tab === "swap" ? (
                  <span className="resource-row__metric">
                    <i className="swap" style={{ width: `${(item.swapMb / maxSwap) * 100}%` }} />
                    <em>{formatMb(item.swapMb)}</em>
                  </span>
                ) : (
                  <span className="resource-row__metric">
                    <i className={resourceLevel(item.cpuPercent, 50, 90)} style={{ width: `${Math.min(100, (item.cpuPercent / maxCpu) * 100)}%` }} />
                    <em>{item.cpuPercent}%</em>
                  </span>
                )}
                <span className="resource-row__metric">
                  <i className="ram" style={{ width: `${(item.rssMb / maxRss) * 100}%` }} />
                  <em>{formatMb(item.rssMb)}</em>
                </span>
                {tab === "agents" && (
                  item.killable ? (
                    <button type="button" className="resource-kill" onClick={() => kill(item)} disabled={killing === item.id} title={item.kind === "session" ? tr("Archiver et tuer tous ses processus") : tr("Tuer cette session hors Noyau")}>
                      {killing === item.id ? "…" : item.kind === "session" ? tr("Archiver") : tr("Kill")}
                    </button>
                  ) : <span className="resource-kill-locked" title={tr("Agent de base ou d'un autre profil")}><AppIcon name="lock" size={14}/></span>
                )}
              </div>
            ))}
            {tab === "agents" && rows.length === 0 && <p className="resource-empty">{tr("Aucune session IA détectée.")}</p>}
            {tab === "swap" && rows.length === 0 && <p className="resource-empty">{tr("Aucun processus notable dans le swap.")}</p>}
          </div>
        </div>
      )}
    </details>
  );
}

function Dashboard({ primaryProfile = false, sessions, projects, onProject, onView, profileName, quotas, onSessionsChanged, onOpen, onNew, onCreate, onEdit, onFavorite, onArchive, onProjects, onRefreshQuotas, voice, onVoice, muted, onMuted, power, onTogglePower, powerBusy, sortMode = "recent", onSetSortMode, profileId, lastInteractedMap = {}, usageRequest = 0, onUsageHandled, widgets = {}, assistants = null }) {
  const [refreshingQuotas, setRefreshingQuotas] = useState(false);
  const [quotaStatsOpen, setQuotaStatsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(() => new URLSearchParams(window.location.search).has("usage"));
  useEffect(() => { if (!usageRequest) return; setUsageOpen(true); onUsageHandled?.(); }, [usageRequest, onUsageHandled]);
  const [quotaRefreshState, setQuotaRefreshState] = useState("");
  const [hardware, setHardware] = useState(() => cachedView("hardware"));
  const [weather, setWeather] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem("noyau-weather"));
      return cached && Date.now() - new Date(cached.retrievedAt).getTime() < 30 * 60 * 1000 ? cached : null;
    } catch {
      return null;
    }
  });
  const [expandedProjects, setExpandedProjects] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(profileCacheKey("agents-expanded-projects-dashboard"))) || {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(profileCacheKey("agents-expanded-projects-dashboard")));
      setExpandedProjects(stored || {});
    } catch {
      setExpandedProjects({});
    }
  }, [profileId]);

  const toggleProjectCollapse = useCallback((projectId, isOpen) => {
    setExpandedProjects((prev) => {
      const isCurrentlyOpen = Boolean(prev[projectId]);
      if (isCurrentlyOpen === isOpen) return prev;
      const next = { ...prev };
      if (isOpen) {
        next[projectId] = true;
      } else {
        delete next[projectId];
      }
      try {
        localStorage.setItem(profileCacheKey("agents-expanded-projects-dashboard"), JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const codexCount = sessions.filter((session) => session.assistant === "codex").length;
  const claudeCount = sessions.filter((session) => ["claude", "claude-design"].includes(session.assistant)).length;
  const shellCount = sessions.filter((session) => session.assistant === "shell").length;
  const antigravityCount = sessions.filter((session) => session.assistant === "antigravity").length;
  const linkedProjects = new Set(sessions.map((session) => session.projectId).filter(Boolean)).size;
  const favoriteCount = sessions.filter((session) => session.favorite).length;

  const antigravityWindows = [...(quotas.antigravity?.windows || []), ...(quotas.antigravity?.unavailableWindows || []).filter((disabled) => !(quotas.antigravity?.windows || []).some((window) => window.windowMinutes === disabled.windowMinutes))].sort((a, b) => (a.windowMinutes || 0) - (b.windowMinutes || 0));
  const codexWindows = (quotas.codex?.windows || []).map((item) => ({ ...item, label: item.windowMinutes >= 10_080 ? "7 j" : item.label }));
  const claudeAccounts = visibleClaudeAccounts(quotas.claudeAccounts);
  const multiClaude = claudeAccounts.length > 1;
  const claudeRows = claudeAccounts.map((account, index) => ({ ...account, ...claudeAccountView(account), sameAs: sameClaudeAccountAs(claudeAccounts, account), label: `Claude ${index + 1} · ${account.id === "primary" ? tr("Principal") : account.name}` }));
  // Un seul compte Claude : l'offre du compte principal, sinon celle du relevé de quota (profils membres).
  const claudePlan = (claudeRows[0]?.connected ? claudeRows[0].plan : null) || quotas.claude?.plan || null;
  const claudeNotice = (kind, account) => ({ checking: tr("Vérification du compte…"), disconnected: tr("Connexion à terminer"), identityUnknown: tr("Identité non vérifiable"), router: tr("Fournisseur API : quota non suivi"), duplicate: tr("Reconnexion nécessaire"), unavailable: tr("Quota indisponible ou ancien"), resetPending: tr("Renouvellement à vérifier") })[kind] || "";
  const claudeWindows = claudeRows.length ? (claudeRows[0]?.windows || []) : [
    quotas.claude?.fiveHour && { label: "5 h", ...quotas.claude.fiveHour },
    quotas.claude?.sevenDay && { label: "7 j", ...quotas.claude.sevenDay },
  ].filter(Boolean);

  // Comptes Codex : route du profil principal ; un membre recevait un 403 à chaque minute.
  const codexAccountRows = useCodexAccountRows(api, primaryProfile);
  // Moteur absent de cette machine : pas de ligne de quota vide. Liste inconnue (démarrage) : on montre tout.
  const installedEngine = (provider) => !assistants || assistants[provider] !== false;
  const quotaRows = [
    { key: "codex", provider: "codex", name: codexAccountRows.length ? tr("Codex · Principal") : tr("Codex"), plan: quotas.codex?.plan, windows: codexWindows },
    ...codexAccountRows.filter((account) => account.connected !== false).map((account) => ({ key: `codex-${account.id}`, provider: "codex", name: `Codex · ${account.name}`, plan: account.plan, windows: account.quota || [], empty: account.quota ? "" : tr("Relevé en cours…") })),
    ...(multiClaude
      ? claudeRows.map((account) => ({ key: `claude-${account.id}`, provider: "claude", name: account.label, plan: account.plan, windows: account.windows || [], notice: account.notice ? claudeNotice(account.notice, account) : "" }))
      : [{ key: "claude", provider: "claude", name: tr("Claude"), plan: claudePlan, windows: claudeWindows, empty: quotas.claude?.status === "loggedOut" ? tr("Déconnecté · reconnecte Claude") : tr("Renouvellement inconnu") }]),
    { key: "antigravity", provider: "antigravity", name: tr("Antigravity"), plan: quotas.antigravity?.plan, windows: antigravityWindows },
  ].filter((row) => installedEngine(row.provider)).map((row) => ({ ...row, empty: row.empty || tr("Pas encore de relevé"), emptyHint: tr("Le relevé arrive dès qu'un agent de ce moteur a répondu.") }));
  const quotaList = [{name:tr("Codex"),provider:"codex",plan:quotas.codex?.plan,windows:codexWindows},{name:tr("Antigravity"),provider:"antigravity",plan:quotas.antigravity?.plan,windows:antigravityWindows},...(multiClaude ? claudeRows.map((account) => ({ name: account.label, provider: "claude", plan: account.plan, windows: account.windows, notice: claudeNotice(account.notice, account), account })) : [{name:tr("Claude"),provider:"claude",plan:claudePlan,windows:claudeWindows}])].filter((quota) => installedEngine(quota.provider));
  const connectEngine = () => { openSettingsSection("moteurs"); onView("settings"); };

  const projectGroups = useMemo(() => {
    if (sortMode !== "project") return [];
    const groupsMap = new Map();
    const noProjectSessions = [];

    sessions.forEach((session) => {
      const pId = session.projectId;
      if (!pId) {
        noProjectSessions.push(session);
        return;
      }
      let group = groupsMap.get(pId);
      if (!group) {
        const projectObj = projects.find((p) => p.id === pId) || session.project || { id: pId, name: session.project?.name || tr("Projet") };
        group = {
          projectId: pId,
          project: projectObj,
          name: projectObj.name || session.project?.name || tr("Projet"),
          sessions: [],
          hasWorking: false,
        };
        groupsMap.set(pId, group);
      }
      group.sessions.push(session);
      if (session.agentStatus?.state === "working") {
        group.hasWorking = true;
      }
    });

    const list = Array.from(groupsMap.values());
    if (noProjectSessions.length > 0) {
      list.push({
        projectId: "__none__",
        project: null,
        name: tr("Sans projet"),
        sessions: noProjectSessions,
        hasWorking: noProjectSessions.some((s) => s.agentStatus?.state === "working"),
      });
    }
    return list;
  }, [sessions, projects, sortMode]);
  useEffect(() => {
    // Météo coupée : ni position demandée, ni appel à Open-Meteo.
    if (!widgets.weather) return undefined;
    let disposed = false;
    const apply = (next) => {
      if (disposed || !next || !Number.isFinite(Number(next.temperature))) return;
      setWeather(next);
      try { localStorage.setItem("noyau-weather", JSON.stringify(next)); } catch { /* cache optional */ }
    };
    // iOS refuse la geolocalisation hors HTTPS de confiance: on demande quand meme la meteo,
    // le serveur repond avec la derniere position connue.
    const lastKnown = () => api("/api/weather").then(apply).catch(() => {});
    if (demoRequested()) {
      lastKnown();
      return () => { disposed = true; };
    }
    // Never prompts here: the prompt only follows turning the widget on in Settings.
    silentWeatherPosition().then((coords) => {
      if (disposed) return;
      if (!coords) { lastKnown(); return; }
      api(`/api/weather?latitude=${encodeURIComponent(coords.latitude)}&longitude=${encodeURIComponent(coords.longitude)}`).then(apply).catch(lastKnown);
    });
    return () => { disposed = true; };
  }, [widgets.weather]);

  useEffect(() => {
    if (!widgets.sensors) return undefined;
    let disposed = false;
    const fetchHw = () => {
      api("/api/system/hardware")
        .then((data) => {
          if (!disposed && data) { setHardware(data); storeView("hardware", data); }
        })
        .catch(() => {});
    };
    fetchHw();
    const visible = () => { if (!document.hidden) fetchHw(); };
    const interval = setInterval(visible, 6000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [widgets.sensors]);

  const [isNarrowDashboard, setIsNarrowDashboard] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 759px)").matches);
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 759px)");
    const sync = () => setIsNarrowDashboard(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);

  const now = new Date();
  const weekday = new Intl.DateTimeFormat(LOCALE, { weekday: "long" }).format(now).toLocaleUpperCase(LOCALE);
  const greeting = now.getHours() < 12 ? tr("Bonjour") : now.getHours() < 18 ? tr("Bon après-midi") : tr("Bonsoir");
  const DesktopHeading = isNarrowDashboard ? "h2" : "h1";
  return (
    <div className="page dashboard">
      {quotaStatsOpen && <QuotaStatsDialog api={api} onClose={() => setQuotaStatsOpen(false)}/>}
      {usageOpen && <UsageDialog api={api} quotas={quotaList} onClose={() => setUsageOpen(false)} onByAgent={() => { setUsageOpen(false); setQuotaStatsOpen(true); }}/>}
      {isNarrowDashboard && <MobileDashboard api={api} onConnectEngine={connectEngine} onQuotaStats={() => setQuotaStatsOpen(true)} onUsage={() => setUsageOpen(true)} sessions={sessions} projects={projects} greeting={greeting} profileName={profileName} onOpenAgent={onOpen} onOpenProject={onProject} onView={onView} onNew={onNew} onCreate={onCreate} agentIcon={(session) => <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />} projectIcon={(project) => <ProjectIcon project={project} small />} hardware={widgets.sensors ? hardware : null} weather={widgets.weather ? weather : null} widgets={widgets} power={power} powerBusy={powerBusy} onTogglePower={onTogglePower} voice={voice} onVoice={onVoice} quotas={quotaList} onRefreshQuotas={() => onRefreshQuotas().catch((error) => noyauAlert(error.message))} resources={() => <>{widgets.resources && <ResourcesPanel onOpen={onOpen} onSessionsChanged={onSessionsChanged}/>}<AgentArchives onOpen={onOpen}/></>} />}
      <div className="dashboard-desktop-details">
      <section className="hero-row">
        <div>
          <p className="eyebrow">{weekday}{" "}{tr("· CENTRE DE COMMANDE")}</p>
          <div className="hero-title">
            <DesktopHeading>{greeting}</DesktopHeading>
            {isNative && (widgets.weather || widgets.sensors) && <div className="native-dashboard-sensors">{widgets.weather && <span className={`weather-inline ${weather?.isDay ? "day" : "night"}`}><i /><b>{weather ? `${Math.round(weather.temperature)}°` : "—"}</b><span>{weather ? weatherLabel(weather.code) : tr("Météo")}</span></span>}{widgets.sensors && <span className={`hardware-inline ${hardware?.state || "normal"}`}><i className="hardware-pulse-dot" /><b>{hardware?.cpuTemp != null ? `${hardware.cpuTemp}°` : "—"}</b><span>{tr("CPU")}</span></span>}</div>}
            {!isNative && widgets.weather && weather && <span className={`weather-inline ${weather.isDay ? "day" : "night"}`} title={`Ressenti ${Math.round(weather.apparentTemperature)}°C`}><i /><b>{Math.round(weather.temperature)}°</b><span>{weatherLabel(weather.code)}</span><small>{tr("Open-Meteo")}</small></span>}
            {!isNative && widgets.sensors && hardware?.cpuTemp != null && (
              <span
                className={`hardware-inline ${hardware.state || "normal"}`}
                title={tr("{0} — CPU : {1} °C · Coque : {2} °C · Ventilateur : {3}", tr(hardware.alertLabel || "Monitoring PC"), hardware.cpuTemp || "—", hardware.skinTemp || "—", hardware.fanRpm ? `${hardware.fanRpm} RPM` : tr("inactif"))}
              >
                <i className="hardware-pulse-dot" />
                <b>{hardware.cpuTemp !== null && hardware.cpuTemp !== undefined ? `${hardware.cpuTemp}°` : "—"}</b>
                <span>{tr("CPU")}</span>
                {hardware.skinTemp !== null && hardware.skinTemp !== undefined && (
                  <>
                    <small className="hw-sep">·</small>
                    <b>{hardware.skinTemp}°</b>
                    <span>{tr("Coque")}</span>
                  </>
                )}
                {hardware.fanRpm ? (
                  <>
                    <small className="hw-sep">·</small>
                    <span className="hw-fan"> {Math.round(hardware.fanRpm / 100) / 10}k</span>
                  </>
                ) : null}
              </span>
            )}
          </div>
        </div>
        <div className="system-state">
          <div className="system-state__row" title={tr("Connexion locale, chiffrable via VPN")}><i /><span><strong>{tr("Tout fonctionne")}</strong><small>{tr("Accessible depuis tes appareils")}</small></span></div>
          <div className="system-controls">
            {onTogglePower && (
              <button
                type="button"
                className={`system-power__toggle ${power?.sleeping ? "sleeping" : ""}`}
                onClick={onTogglePower}
                disabled={powerBusy}
                aria-pressed={Boolean(power?.sleeping)}
                title={power?.sleeping ? tr("Mode basse consommation actif (conteneurs Docker gelés) · Cliquer pour réveiller") : tr("Mettre en veille basse consommation (pause conteneurs Docker)")}
              >
                <span className="system-power__icon" aria-hidden="true"><AppIcon name={power?.sleeping ? "sun" : "moon"}/></span>
                <span>
                  <strong>{powerBusy ? tr("Action en cours…") : power?.sleeping ? tr("Sortir de veille") : tr("Veille éco")}</strong>
                  <small>
                    {power?.sleeping
                      ? trCount(power?.pausedContainers?.length || 0, "{0} conteneur gelé", "{0} conteneurs gelés")
                      : tr("Pause Docker · 0% CPU")}
                  </small>
                </span>
              </button>
            )}
            <div className={`system-voice ${voice?.listening ? "listening" : ""}`}>
              <button
                className="system-voice__toggle"
                onClick={() => onVoice(!voice?.listening)}
                disabled={voice?.installed === false}
                aria-pressed={Boolean(voice?.listening)}
                title={voice?.installed === false ? tr("Moteurs vocaux absents · scripts/voice-install.sh") : voice?.listening ? tr("Couper le micro") : tr("Activer le micro")}
              >
                <span className="system-voice__dot" aria-hidden="true" />
                <span>
                  <strong>{voice?.listening ? tr("Micro actif") : tr("Micro éteint")}</strong>
                  <small>
                    {voice?.error ? voice.error
                      : voice?.installed === false ? tr("Voix non installée")
                      : voice?.lastHeard ? `« ${voice.lastHeard.text} »`
                      : voice?.listening ? tr("Dis « Noyau, … »") : tr("Pilotage vocal")}
                  </small>
                </span>
              </button>
              <button
                className={`system-voice__mute ${muted ? "muted" : ""}`}
                onClick={() => onMuted(!muted)}
                title={muted ? tr("Réactiver les sons") : tr("Couper les sons")}
                aria-label={muted ? tr("Réactiver les sons") : tr("Couper les sons")}
              ><AppIcon name="volume" size={17}/>{muted && <span className="sr-only">{tr("Sons coupés")}</span>}</button>
            </div>
          </div>
        </div>
      </section>

      <section className="metrics">
        <article className="active-agents-metric"><span className="metric-symbol green">◎</span><div className="active-agents-content"><small>{tr("AGENTS ACTIFS")}</small><div className="active-agents-data"><div className="active-total-block"><strong className="active-total">{sessions.length}</strong><em>{tr("en ligne")}</em></div><div className="agent-breakdown"><span><b>{codexCount}</b><em><EngineLogo id="codex" size={13}/>{tr("Codex")}</em></span><span><b>{claudeCount}</b><em><EngineLogo id="claude" size={13}/>{tr("Claude")}</em></span>{antigravityCount > 0 && <span><b>{antigravityCount}</b><em><EngineLogo id="antigravity" size={13}/>{tr("Antigravity")}</em></span>}<span><b>{shellCount}</b><em>{tr("Terminal")}</em></span></div></div><p className="active-agents-footer"><span>{linkedProjects} {trPlural(linkedProjects, "projet", "projets")}{" "}{trPlural(linkedProjects, "lié", "liés")}</span><span>{favoriteCount} {trPlural(favoriteCount, "favori", "favoris")}</span></p></div></article>
        <article className="quota-metric" data-tour="quotas"><span className="metric-symbol blue">↗</span><div><small className="quota-title">{tr("QUOTAS IA")}<button className={refreshingQuotas ? "quota-refresh updating" : "quota-refresh"} onClick={async () => { setRefreshingQuotas(true); setQuotaRefreshState(tr("Actualisation…")); try { const result = await onRefreshQuotas(); const failed = Object.entries(result?.refreshed || {}).filter(([, state]) => !state.ok).map(([provider]) => provider); setQuotaRefreshState(failed.length ? tr("Échec: {0}", failed.join(", ")) : tr("Actualisé {0}", new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit" }))); } catch (error) { setQuotaRefreshState(error.message || tr("Actualisation impossible")); } finally { setRefreshingQuotas(false); } }} disabled={refreshingQuotas} aria-label={tr("Rafraîchir quotas")} title={tr("Rafraîchir quotas")}><span aria-hidden="true">↻</span></button><button type="button" className="quota-refresh quota-info" onClick={() => setQuotaStatsOpen(true)} aria-label={tr("Voir les stats détaillées")} title={tr("Voir les stats détaillées")}><span aria-hidden="true">i</span></button><button type="button" className="quota-refresh quota-info" onClick={() => setUsageOpen(true)} aria-label={tr("Consommation et coûts")} title={tr("Consommation et coûts")}><span aria-hidden="true">$</span></button><em className="quota-refresh-state">{quotaRefreshState}</em></small>{quotaRows.length ? <QuotaBoard rows={quotaRows} onOpen={() => setQuotaStatsOpen(true)} reset={(item, row) => ({ label: row.provider === "claude" && multiClaude && item.remainingPercent === 0 && Date.parse(item.resetsAt || "") <= Date.now() ? tr("À vérifier") : resetShort(item.resetsAt), title: `${formatReset(item.resetsAt)} · ${resetCountdown(item.resetsAt)}` })} /> : <div className="quota-board-none"><span>{tr("Aucun moteur connecté pour l'instant.")}</span><button type="button" onClick={connectEngine}>{tr("Connecter un moteur")}</button></div>}</div></article>
      </section>

      {widgets.resources && <ResourcesPanel onOpen={onOpen} onSessionsChanged={onSessionsChanged} />}

      <section className="panel agents-panel">
        <div className="panel-head">
          <div>
            <h3>{tr("Agents actifs")}</h3>
            <p title={tr("Sessions tmux sur ce PC")}>{tr("Agents sur cette machine")}</p>
          </div>
          <div className="panel-head-actions">
            {onSetSortMode && (
              <div className="agent-sort-switcher" role="group" aria-label={tr("Mode de tri des agents")}>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "recent" ? "active" : ""}`}
                  onClick={() => onSetSortMode("recent")}
                  title={AGENT_SORT_TOOLTIPS.recent || tr("Plus récemment utilisés")}
                >
                  {tr("Récents")}
                </button>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "alpha" ? "active" : ""}`}
                  onClick={() => onSetSortMode("alpha")}
                  title={AGENT_SORT_TOOLTIPS.alpha || tr("Alphabétique A-Z")}
                >
                  A-Z
                </button>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "project" ? "active" : ""}`}
                  onClick={() => onSetSortMode("project")}
                  title={AGENT_SORT_TOOLTIPS.project || tr("Par projet (accordéons)")}
                >
                  {tr("Par projet")}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="agent-grid grouped-agent-grid">
          {sortMode === "project" ? (
            projectGroups.map((group) => group.sessions.length === 1 ? (
              <DashboardAgentCard
                key={group.sessions[0].id}
                session={group.sessions[0]}
                onOpen={onOpen}
                onEdit={onEdit}
                onFavorite={onFavorite}
                onArchive={onArchive}
              />
            ) : (
              <details
                className="agent-group"
                key={group.projectId}
                open={Boolean(expandedProjects[group.projectId])}
                onToggle={(e) => toggleProjectCollapse(group.projectId, e.currentTarget.open)}
              >
                <summary>
                  <span className="agent-group-chevron">›</span>
                  <div className="agent-group-title">
                    <ProjectIcon project={group.project} small />
                    <strong>{group.name}</strong>
                  </div>
                  <div className="agent-group-meta">
                    {group.hasWorking && (
                      <span className="agent-group-badge working" title={tr("Un agent travaille actuellement")}>
                        <i className="agent-state-dot working" />{" "}{tr("En cours")}
                      </span>
                    )}
                    <small className="agent-group-count">
                      {group.sessions.length} {trPlural(group.sessions.length, "agent", "agents")}
                    </small>
                  </div>
                </summary>
                <div className="agent-group-grid">
                  {lazyList(group.sessions.map((session) => (
                    <DashboardAgentCard
                      key={session.id}
                      session={session}
                      onOpen={onOpen}
                      onEdit={onEdit}
                      onFavorite={onFavorite}
                      onArchive={onArchive}
                    />
                  )), { name: `agent-cards-${group.projectId}`, estimate: 106, grid: true })}
                </div>
              </details>
            ))
          ) : (
            lazyList(sessions.map((session) => (
              <DashboardAgentCard
                key={session.id}
                session={session}
                onOpen={onOpen}
                onEdit={onEdit}
                onFavorite={onFavorite}
                onArchive={onArchive}
              />
            )), { name: "agent-cards", estimate: 106, grid: true })
          )}
          {!sessions.length && (
            <button className="empty-agent" onClick={onNew}>
              <span>+</span>
              <strong>{tr("Nouvel agent")}</strong>
              <small>{tr("Codex, Claude ou terminal")}</small>
            </button>
          )}
        </div>
        <AgentArchives onOpen={onOpen} />
      </section>

      <section className="panel project-preview">
        <div className="panel-head"><div><h3>{tr("Projets")}</h3><p>{tr("Agents rattachés par travail")}</p></div><button className="ghost" onClick={onProjects}>{tr("Gérer")}</button></div>
        <div className="project-preview-grid">
          {projects.slice(0, 4).map((project) => {
            const count = sessions.filter((session) => session.projectId === project.id).length;
            return <button key={project.id} onClick={onProjects}><ProjectIcon project={project} small /><span><strong>{project.name}</strong><small>{count} {trPlural(count, "agent", "agents")} {trPlural(count, "actif", "actifs")}</small></span><b>›</b></button>;
          })}
          {!projects.length && <button className="empty-project" onClick={onProjects}><span>＋</span><strong>{tr("Créer premier projet")}</strong></button>}
        </div>
      </section>

      </div>
    </div>
  );
}



















const projectFilesKit = { api, memo: projectFilesMemo, profileId: () => activeProfileId(), assistantMeta, dateLabel: (value) => fileDateLabel(value) };

function ProjectFilesSection({ project, agents, onOpenAgent }) {
  return <React.Suspense fallback={<LazyViewLoading />}><ProjectFiles project={project} agents={agents} onOpenAgent={onOpenAgent} kit={projectFilesKit} /></React.Suspense>;
}




// Coéquipiers regroupés sous leur sujet, reliés par un trait : barre latérale (En cours, projets) et page projet.
function renderTeamGroups(list, render) {
  return groupByTeam(list).map((item) => item.team
    ? <div className="sidebar-team" key={`team-${item.team.key}`} role="group" aria-label={tr("Équipe {0}", item.team.name)}>
        <div className="sidebar-team-head"><AppIcon name="people" size={13}/><span title={item.team.name}>{item.team.name}</span><small>{tr("équipe · {0}", item.team.sessions.length)}</small></div>
        <div className="sidebar-team-members">{item.team.sessions.map(render)}</div>
      </div>
    : render(item.session));
}






function formatCommentDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function isCommentByAgent(comment) {
  if (!comment) return false;
  if (comment.kind === "agent" || comment.authorKind === "agent") return true;
  if (comment.kind === "user" || comment.authorKind === "user") return false;
  const author = String(comment.author || "").toLowerCase();
  if (["antigravity", "codex", "claude", "laptop", "noyau", "agent"].includes(author)) {
    if (/demandé à nouveau/i.test(comment.text)) return false;
    return true;
  }
  return false;
}









const getTodoAssignee = resolveAssignee;


function getPasswordFeedback(pwd) {
  if (!pwd) return null;
  const clean = String(pwd).trim();
  if (!clean) return null;
  if (clean.length < 8) return { level: "weak", label: `${clean.length}/8 car. min` };
  if (/^(.)\1+$/.test(clean)) return { level: "weak", label: tr("Caractère répété") };
  const common = ["12345678", "password", "azertyuiop", "qwertyuiop", "admin123", "noyau123"];
  if (common.includes(clean.toLowerCase())) return { level: "weak", label: tr("Trop simple à deviner") };
  const hasLetters = /[a-zA-Z]/.test(clean);
  const hasDigitsOrSymbols = /[\d\W_]/.test(clean);
  if (clean.length < 12 && (!hasLetters || !hasDigitsOrSymbols)) {
    return { level: "weak", label: tr("Ajouter chiffres ou symboles") };
  }
  if (clean.length >= 12 && hasLetters && hasDigitsOrSymbols) {
    return { level: "strong", label: tr("Fort (robuste)") };
  }
  return { level: "medium", label: tr("Correct") };
}











function TerminalView(props) {
  const [ready, setReady] = useState(() => Boolean(LoadedTerminalView));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ready || failed) return undefined;
    let alive = true;
    loadAgentView().then(() => { if (alive) setReady(true); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [ready, failed]);
  if (failed) return <div className="lazy-view-loading" role="alert">{tr("Terminal indisponible.")} <button type="button" className="ghost" onClick={() => setFailed(false)}>{tr("Réessayer")}</button></div>;
  return ready ? <LoadedTerminalView {...props} /> : <LazyViewLoading />;
}


const SCRATCH_PROJECT = "__scratch__";

// État affiché sur la carte d'un moteur : absent, déconnecté, quota restant ou prêt.
function engineCardStatus(id, assistants, quotas) {
  if (assistants?.[id] === false) return { status: tr("Non installé"), tone: "off" };
  if (id === "shell") return { status: tr("Sur ce PC"), tone: "neutral" };
  if (id === "claude" && quotas?.claude?.status === "loggedOut") return { status: tr("Déconnecté"), tone: "error" };
  const quota = providerQuota(quotas, id);
  const percent = Number(quota?.percent);
  if (quota && Number.isFinite(percent)) return { status: tr("{0} % restant", Math.max(0, Math.round(percent))), tone: percent <= 0 ? "error" : percent < 20 ? "warn" : "ok" };
  return { status: tr("Prêt"), tone: "ok" };
}

function NewSessionModal({ projects, sessions, assistants, quotas = null, initialProjectId = null, scratch = false, onClose, onCreated }) {
  const [assistant, setAssistant] = useState(() => ["codex", "claude", "antigravity"].find((id) => engineOffered(assistants, id)) || "shell");
  const [compareWith, setCompareWith] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const projectDefaultMode = (id) => validPermissionMode(projects.find((project) => project.id === id)?.defaultPermissionMode) || "full";
  const [permissionMode, setPermissionMode] = useState(() => projectDefaultMode(initialProjectId));
  const yolo = permissionMode === "full";
  const [projectLogo, setProjectLogo] = useState(true);
  const [projectId, setProjectId] = useState(initialProjectId || (scratch ? SCRATCH_PROJECT : ""));
  const [cwd, setCwd] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [autonomy, setAutonomy] = useState(() => emptyAutonomyForm());
  const [restrictions, setRestrictions] = useState(null);
  const canBeAutonomous = assistant === "claude" || assistant === "codex";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [registry, reloadRegistry] = useEngineRegistry(api);
  const [customCommand, setCustomCommand] = useState({ command: "", args: "" });
  const yoloFlag = yoloFlagFor(assistant, registry, assistantMeta[assistant]?.label);

  // Ctrl+Alt+Entrée : lance en arrière-plan et garde la fenêtre ouverte, mêmes réglages, pour enchaîner un autre fil.
  async function submit(event, { background = false } = {}) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const engines = [assistant, ...compareWith.filter((id) => id !== assistant)];
      const scratchThread = projectId === SCRATCH_PROJECT;
      const base = {
        assistant,
        name,
        description: description.trim() || undefined,
        cwd: cwd.trim() || undefined,
        permissionMode: yoloFlag || permissionMode !== "full" ? permissionMode : "supervised",
        ...(COMMAND_ASSISTANTS.includes(assistant) ? { customCommand } : {}),
        projectLogo,
        projectId: scratchThread ? null : projectId || null,
        ...(scratchThread ? { scratch: true } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        favorite,
        ...(autonomy.enabled && canBeAutonomous && engines.length === 1 ? { autonomy: autonomyPayload(autonomy, assistant, restrictions) } : {}),
        ...(restrictions ? { restrictions } : {}),
      };
      const { created, errors } = await launchThreads(api, threadLaunchPlans(base, engines, (id) => assistantMeta[id]?.label || id));
      if (!created.length) throw new Error(errors[0]?.message || tr("Lancement impossible."));
      if (errors.length) showThreadToast(trCount(created.length, "{0} lancé, échec : {1}", "{0} lancés, échec : {1}", errors.map((item) => `${assistantMeta[item.assistant]?.label || item.assistant} (${item.message})`).join(", ")), "error");
      if (background) {
        showThreadToast(created.length > 1 ? tr("{0} fils lancés en arrière-plan", created.length) : tr("« {0} » lancé en arrière-plan", created[0].name));
        setPrompt("");
        setName("");
        setDescription("");
        setLoading(false);
        onCreated(created[0], { background: true });
      } else onCreated(created[0], { all: created });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="new-agent-modal ny-create-modal" title={tr("Nouvel agent")}
      dirty={!loading && [prompt, name, description, cwd, customCommand.command].some((value) => String(value || "").trim())}
      footer={loading && <div className="ny-launch-progress" role="progressbar" aria-label={tr("Création de l'agent en cours")}><i /></div>}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "bg", label: tr("Lancer en arrière-plan"), disabled: loading, title: tr("Ctrl+Alt+Entrée"), onClick: (event) => submit(event, { background: true }) },
        { key: "go", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Lancement…") : compareWith.length ? tr("Lancer {0} fils", compareWith.length + 1) : tr("Lancer") },
      ]}>
            <span className="ny-field-label" id="new-agent-engine">{tr("Moteur")}</span>
            <div className="assistant-choice ny-engine-tiles" role="group" aria-labelledby="new-agent-engine">
              {LAUNCHABLE_ASSISTANTS.filter((id) => !assistants?.adminDisabled?.includes(id)).map((id) => {
                const meta = assistantMeta[id];
                const missing = assistants?.[id] === false;
                const { status, tone } = engineCardStatus(id, assistants, quotas);
                return <EngineTile key={id} id={id} label={meta.label} status={status} tone={tone} selected={assistant === id || compareWith.includes(id)} disabled={missing}
                  title={missing ? tr("{0} n'est pas installé sur ce PC", meta.label) : tr("{0} · Maj+clic pour comparer plusieurs modèles", meta.label)}
                  onClick={(event) => { if (event.shiftKey && id !== assistant) setCompareWith((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]); else { setAssistant(id); setCompareWith((list) => list.filter((item) => item !== id)); } }} />;
              })}
            </div>
            <MoreEnginesChoice api={api} registry={registry} reload={reloadRegistry} assistant={assistant} onSelect={setAssistant} AgentIcon={AgentIcon} />
            {compareWith.length > 0 && <p className="form-hint ny-compare-hint">{tr("Même demande envoyée à {0} : un fil par modèle, regroupés en équipe.", [assistant, ...compareWith].map((id) => assistantMeta[id]?.label || id).join(", "))} <button type="button" className="suggest-link" onClick={() => setCompareWith([])}>{tr("Un seul modèle")}</button></p>}
            {COMMAND_ASSISTANTS.includes(assistant) && <CustomCommandFields value={customCommand} onChange={setCustomCommand} acp={assistant === "acp"} />}
            <label htmlFor="name">{tr("Nom")}</label>
            <input id="name" value={name} onChange={(event) => setName(event.target.value)} placeholder={`Ex. ${assistant === "shell" ? tr("Serveur local") : tr("Refonte dashboard")}`} />
            <div className="form-row-between">
              <label htmlFor="description">{tr("Description")}{" "}<small className="label-optional">{tr("(rôle et utilité)")}</small></label>
              <button
                type="button"
                className="suggest-link"
                onClick={async () => {
                  setSuggesting(true);
                  try {
                    const q = new URLSearchParams({ name, assistant, cwd, projectId: projectId === SCRATCH_PROJECT ? "" : projectId });
                    const res = await api(`/api/sessions/suggest-description?${q}`);
                    if (res.description) setDescription(res.description);
                  } catch {} finally {
                    setSuggesting(false);
                  }
                }}
                disabled={suggesting}
              >
                {suggesting ? tr("Génération…") : tr(" Suggérer")}
              </button>
            </div>
            <textarea
              id="description"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={tr("À quoi sert cet agent ? Ex. Scraping web, tests mocks, refonte frontend...")}
            />
            <label htmlFor="first-prompt">{tr("Première demande")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
            <textarea id="first-prompt" rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={tr("Ce que l'agent doit faire dès son lancement")}
              onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(event, { background: event.altKey }); }} />
            <label htmlFor="project">{tr("Projet")}</label>
            <select id="project" value={projectId} onChange={(event) => {
              const nextProj = event.target.value;
              setProjectId(nextProj);
              setPermissionMode(projectDefaultMode(nextProj));
              if (nextProj && nextProj !== SCRATCH_PROJECT) setProjectLogo(true);
            }}><option value={SCRATCH_PROJECT}>{tr("Sans projet · brouillon")}</option><option value="">{tr("Sans projet · dossier nommé")}</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select>
            {assistant !== "shell" && <PermissionModeField value={permissionMode} onChange={setPermissionMode} assistant={assistant} yoloAvailable={Boolean(yoloFlag)}/>}
            {canBeAutonomous && <AutonomyFields yolo={yolo} agentName={name} agentDescription={description} projectId={projectId === SCRATCH_PROJECT ? null : projectId || null} value={autonomy} onChange={setAutonomy} assistant={assistant} restrictions={restrictions} hasProject={Boolean(projectId) && projectId !== SCRATCH_PROJECT} api={api}/>}
            <p className="form-hint">{cwd.trim() ? "" : projectId === SCRATCH_PROJECT ? tr("Dossier : brouillon à part, à transformer en projet plus tard depuis le menu du fil.") : projects.find((project) => project.id === projectId)?.rootPath ? tr("Dossier : celui du projet.") : projectId ? tr("Dossier : créé au nom du projet.") : name.trim() ? tr("Dossier : créé au nom de l’agent.") : tr("Dossier : dossier projets.")}</p>
            <details className="new-agent-options"><summary>{tr("Options")}</summary>
            <label htmlFor="cwd">{tr("Dossier de travail")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
            <input id="cwd" list="agent-directories" value={cwd} onChange={(event) => setCwd(event.target.value)} placeholder={tr("mon-dossier")} autoComplete="off" spellCheck="false" />
            <datalist id="agent-directories">{[...new Set(sessions.map((session) => session.cwd).filter(Boolean))].map((directory) => <option value={directory} key={directory} />)}</datalist>
            <p className="form-hint">{tr("Nom ou chemin. Créé automatiquement dans le dossier projets s’il n’existe pas.")}</p>
            <label className="checkbox-option"><input type="checkbox" checked={projectLogo} onChange={(event) => setProjectLogo(event.target.checked)} /><span><strong>{tr("Logo projet auto")}</strong><small>{tr("Cherche logo/icon dans dossier projet")}</small></span></label>
            <label className="checkbox-option"><input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} /><span><strong>{tr("Agent favori")}</strong><small>{tr("Affiché avant autres agents")}</small></span></label>
            {assistant !== "shell" && <RestrictionFields value={restrictions} onChange={setRestrictions} assistant={assistant} api={api}/>}
            </details>
            {error && <p className="form-error">{error}</p>}
            <p className="form-hint keyboard-hint">{tr("Ctrl+Entrée lance · Ctrl+Alt+Entrée lance en arrière-plan et prépare le suivant · Maj+clic sur un modèle pour en comparer plusieurs")}</p>
    </Modal>
  );
}

function EditSessionModal({ session, projects, onClose, onSaved }) {
  const [name, setName] = useState(session.name);
  const [description, setDescription] = useState(session.description || "");
  const [suggesting, setSuggesting] = useState(false);
  const [assistant, setAssistant] = useState(session.assistant);
  const [permissionMode, setPermissionMode] = useState(permissionModeOf(session));
  const yolo = permissionMode === "full";
  const [editRegistry] = useEngineRegistry(api);
  const editYoloFlag = yoloFlagFor(session.assistant, editRegistry, assistantMeta[session.assistant]?.label);
  const [projectLogo, setProjectLogo] = useState(session.projectId ? session.projectLogo !== false : Boolean(session.projectLogo));
  const [projectId, setProjectId] = useState(session.projectId || "");
  const [favorite, setFavorite] = useState(Boolean(session.favorite));
  const [shared, setShared] = useState(Boolean(session.shared));
  const [todoTracking, setTodoTracking] = useState(session.todoTracking !== false);
  const [autoFresh, setAutoFresh] = useState(session.autoFresh !== false);
  const [autonomy, setAutonomy] = useState(null);
  const [restrictions, setRestrictions] = useState(session.restrictions || null);
  const savedSettings = useRef(null);
  const canBeAutonomous = session.assistant === "claude" || session.assistant === "codex";
  useEffect(() => {
    if (!canBeAutonomous && session.assistant === "shell") return undefined;
    let active = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/autonomy`).then((result) => {
      if (!active) return;
      savedSettings.current = result.settings;
      setAutonomy(autonomyFormFrom(result.settings));
      setRestrictions(result.settings?.restrictions || null);
    }).catch(() => {});
    return () => { active = false; };
  }, [session.id]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (assistant !== session.assistant && !(await noyauConfirm(tr("Basculer « {0} » vers {1} ? L'agent actuel est arrêté et le nouveau reprend la dernière conversation.", name, assistantMeta[assistant]?.label), { title: tr("Changer de fournisseur"), confirmLabel: tr("Basculer") }))) {
        setLoading(false);
        return;
      }
      // A teammate with write access may only change the engine; the other settings stay with the owner.
      if (session.canEdit === false) {
        if (assistant !== session.assistant) {
          const moved = await api(`/api/sessions/${session.id}/migrate`, { method: "POST", body: JSON.stringify({ target: assistant }) });
          onSaved(moved.session || { ...session, assistant }, { switched: true });
        } else onClose();
        return;
      }
      const result = await api(`/api/sessions/${session.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          description: description.trim(),
          assistant,
          permissionMode,
          projectLogo,
          projectId: projectId || null,
          favorite,
          shared,
          todoTracking,
          autoFresh,
        }),
      });
      if (session.assistant !== "shell" && autonomy) await saveAgentControls(session.id, { autonomy, restrictions, assistant, saved: savedSettings.current }, api);
      onSaved(result.session, { switched: Boolean(result.switched) });
      if (result.switched && !result.history) noyauAlert(tr("Aucun historique lisible: le nouvel agent repart de l'état du dépôt."));
      if (result.pending) noyauAlert(tr("Mode permissions appliqué après prochaine réponse agent."));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  const fieldsDirty = useDirty({ name, description, assistant, permissionMode, projectLogo, projectId, favorite, shared, todoTracking, autoFresh });
  const controlsDirty = useDirty({ autonomy, restrictions }, autonomy !== null);
  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="edit-agent-modal" title={tr("Éditer")} dirty={!loading && (fieldsDirty || controlsDirty)}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "save", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Application…") : tr("Enregistrer") },
      ]}>
          <label htmlFor="edit-name">{tr("Nom")}</label>
          <input id="edit-name" value={name} onChange={(event) => setName(event.target.value)} />
          <div className="form-row-between">
            <label htmlFor="edit-description">{tr("Description")}{" "}<small className="label-optional">{tr("(rôle et utilité)")}</small></label>
            <button
              type="button"
              className="suggest-link"
              onClick={async () => {
                setSuggesting(true);
                try {
                  const q = new URLSearchParams({ name, assistant, cwd: session.cwd || "", projectId });
                  const res = await api(`/api/sessions/suggest-description?${q}`);
                  if (res.description) setDescription(res.description);
                } catch {} finally {
                  setSuggesting(false);
                }
              }}
              disabled={suggesting}
            >
              {suggesting ? tr("Génération…") : tr(" Suggérer")}
            </button>
          </div>
          <textarea
            id="edit-description"
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={tr("À quoi sert cet agent ?")}
          />
          {["codex", "claude", "antigravity"].includes(session.assistant) && <>
            <label htmlFor="edit-assistant">{tr("Agent")}</label>
            <select id="edit-assistant" value={assistant} onChange={(event) => setAssistant(event.target.value)}>
              {[["codex", tr("Codex")], ["claude", tr("Claude")], ["antigravity", tr("Antigravity")]].filter(([id]) => id === session.assistant || !restrictions || restrictions.engines.includes(id)).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
            </select>
            {assistant !== session.assistant && <p className="form-hint">{tr("Bascule immédiate: historique de la dernière conversation transmis au nouvel agent.")}</p>}
          </>}
          <label htmlFor="edit-project">{tr("Projet")}</label>
          <select id="edit-project" value={projectId} onChange={(event) => {
            const nextProj = event.target.value;
            setProjectId(nextProj);
            if (nextProj) setProjectLogo(true);
          }}><option value="">{tr("Sans projet")}</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select>
          {session.assistant !== "shell" && <PermissionModeField value={permissionMode} onChange={setPermissionMode} assistant={session.assistant} yoloAvailable={Boolean(editYoloFlag)} name="edit-permission-mode"/>}
          <label className="checkbox-option"><input type="checkbox" checked={projectLogo} onChange={(event) => setProjectLogo(event.target.checked)} /><span><strong>{tr("Logo projet auto")}</strong><small>{tr("Remplace icône agent si logo trouvé")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} /><span><strong>{tr("Agent favori")}</strong><small>{tr("Affiché avant autres agents")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={shared} onChange={(event) => setShared(event.target.checked)} /><span><strong>{tr("Partager l’agent")}</strong><small>{tr("Visible et utilisable depuis les autres profils")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={todoTracking} onChange={(event) => setTodoTracking(event.target.checked)} /><span><strong>{tr("Suivre les demandes dans Tâches")}</strong><small>{tr("Chaque demande envoyée à cet agent est notée dans les tâches du projet.")}</small></span></label>
          {["codex", "claude", "antigravity"].includes(session.assistant) && <label className="checkbox-option"><input type="checkbox" checked={autoFresh} onChange={(event) => setAutoFresh(event.target.checked)} /><span><strong>{tr("Relance automatique si contexte saturé")}</strong><small>{tr("Repart sur un contexte propre quand il est libre, au plus une fois par heure")}</small></span></label>}
          {canBeAutonomous && assistant === session.assistant && autonomy && <AutonomyFields yolo={yolo} agentName={name} agentDescription={description} projectId={projectId || null} value={autonomy} onChange={setAutonomy} assistant={session.assistant} restrictions={restrictions} hasProject={Boolean(projectId)} api={api} sessionId={session.id} wasEnabled={Boolean(savedSettings.current?.enabled)}/>}
          {session.assistant !== "shell" && <details className="new-agent-options"><summary>{tr("Moteurs et modèles autorisés")}</summary><RestrictionFields value={restrictions} onChange={setRestrictions} assistant={assistant} api={api}/></details>}
          {session.permissionRestartPending && <p className="form-hint">{tr("Changement permissions en attente prochaine réponse.")}</p>}
          {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}



// Un ecran qui plante ne doit pas laisser une page noire: on affiche l'erreur et un retour possible.
class ViewBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    reportClientError(error, { boundary: "view", componentStack: info?.componentStack, view: String(this.props.viewKey || "").split(":")[0], version: RUNNING_VERSION });
  }

  componentDidUpdate(previous) {
    if (previous.viewKey !== this.props.viewKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <section className="panel view-error">
          <strong>{tr("Cet écran a planté.")}</strong>
          <p>{String(this.state.error?.message || this.state.error)}</p>
          <div className="ny-boundary-actions">
            {this.props.onTerminal && (
              <button className="primary" onClick={() => { this.setState({ error: null }); this.props.onTerminal(); }}>
                {tr("Passer en vue terminal")}
              </button>
            )}
            <button className="ghost" onClick={() => this.setState({ error: null })}>{tr("Réessayer")}</button>
            <button className={this.props.onTerminal ? "ghost" : "primary"} onClick={() => location.reload()}>{tr("Recharger")}</button>
          </div>
        </section>
      </div>
    );
  }
}


// Micro du navigateur: le poste qui pilote envoie son son a Noyau, qui transcrit chez lui.
// Sans cela, piloter depuis un autre ordinateur ecouterait le micro de la machine hote.
const voiceCapture = (() => {
  let socket = null;
  let context = null;
  let stream = null;
  let processor = null;
  let source = null;
  let mute = null;
  let wanted = false;
  let reconnecting = null;
  const levelListeners = new Set();
  const statusListeners = new Set();
  const emitLevel = (value) => { for (const listener of levelListeners) listener(value); };
  // "live" | "reconnecting" | "lost": the overlay tells the person when their mic link wavers.
  const emitStatus = (value) => { for (const listener of statusListeners) listener(value); };

  function release() {
    wanted = false;
    clearTimeout(reconnecting);
    reconnecting = null;
    try { processor?.disconnect(); } catch { /* deja detache */ }
    try { source?.disconnect(); } catch { /* deja detache */ }
    try { mute?.disconnect(); } catch { /* deja detache */ }
    for (const track of stream?.getTracks() || []) track.stop();
    try { context?.close(); } catch { /* deja ferme */ }
    const previous = socket;
    socket = null; context = null; stream = null; processor = null; source = null; mute = null;
    try { previous?.close(); } catch { /* deja ferme */ }
    emitLevel(0);
  }

  async function openSocket() {
    const next = openAppSocket(await nativeSocketUrl("/ws/voice", new URLSearchParams({ lang: currentLanguage() }).toString()), { pinned: false });
    next.binaryType = "arraybuffer";
    await new Promise((resolve, reject) => {
      next.addEventListener("open", resolve, { once: true });
      next.addEventListener("error", () => reject(new Error(tr("Liaison micro refusée."))), { once: true });
    });
    // A dropped link (network switch, app in the background) is reopened: the mic itself stays on.
    next.addEventListener("close", () => { if (socket === next && wanted) reconnect(0); });
    socket = next;
    emitStatus("live");
    return next;
  }

  function reconnect(attempt) {
    socket = null;
    emitStatus("reconnecting");
    clearTimeout(reconnecting);
    // The server keeps the dictation 15 s for us: 1 s, 2 s, 4 s, 6 s fits inside it.
    reconnecting = setTimeout(() => {
      reconnecting = null;
      if (!wanted) return;
      openSocket().catch(() => {
        if (!wanted) return;
        if (attempt < 3) reconnect(attempt + 1);
        else { release(); emitStatus("lost"); }
      });
    }, [1000, 2000, 4000, 6000][attempt] || 6000);
  }

  // iOS pauses the audio session for a call, Siri or the app going to the background: resume it when allowed.
  function keepAudioAlive() {
    if (!wanted || !context || context.state === "running" || context.state === "closed") return;
    context.resume().catch(() => {});
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") keepAudioAlive(); });

  return {
    get active() { return Boolean(wanted && socket?.readyState === WebSocket.OPEN); },
    get on() { return wanted; },
    onLevel(listener) { levelListeners.add(listener); return () => levelListeners.delete(listener); },
    onStatus(listener) { statusListeners.add(listener); return () => statusListeners.delete(listener); },
    async start() {
      if (this.active) return true;
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) throw new Error(tr("Micro du navigateur indisponible ici."));
      release();
      wanted = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        // The device's own rate: forcing 16 kHz makes iOS resample badly or stall the input when another sound plays.
        context = new (window.AudioContext || window.webkitAudioContext)();
        context.onstatechange = keepAudioAlive;
        await context.resume();
        await openSocket();
      } catch (error) {
        release();
        throw error;
      }
      for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => { if (wanted) { release(); emitStatus("lost"); } });
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      const ratio = context.sampleRate / 16000;
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        let energy = 0;
        for (let index = 0; index < input.length; index += 4) energy += input[index] * input[index];
        emitLevel(Math.min(1, Math.sqrt(energy / (input.length / 4)) * 6));
        if (socket?.readyState !== WebSocket.OPEN) return;
        // Averaging each window down to 16 kHz keeps quiet speech readable for the recogniser.
        const length = Math.floor(input.length / ratio);
        const pcm = new Int16Array(length);
        for (let index = 0; index < length; index += 1) {
          const from = Math.floor(index * ratio);
          const to = Math.max(from + 1, Math.min(input.length, Math.floor((index + 1) * ratio)));
          let sum = 0;
          for (let at = from; at < to; at += 1) sum += input[at];
          const sample = Math.max(-1, Math.min(1, sum / (to - from)));
          pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        }
        socket.send(pcm.buffer);
      };
      // Un gain nul garde le traitement vivant sans renvoyer la voix dans les haut-parleurs.
      mute = context.createGain();
      mute.gain.value = 0;
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      return true;
    },
    stop() {
      release();
    },
  };
})();

// Une action vocale se raconte en une ligne: on doit la reconnaitre du coin de l'oeil.
function describeVoiceAction(action) {
  if (action.action === "open-agent") return `Ouvre l'agent ${action.name || ""}`.trim();
  if (action.action === "open-project") return tr("Ouvre le projet {0}", action.name || "").trim();
  if (action.action === "view") return `Ouvre ${action.view}`;
  if (action.action === "send-agent") return `À ${action.name}: « ${action.text} »`;
  if (action.action === "interrupt") return action.name ? tr("Arrête {0}", action.name) : tr("Arrête la tâche en cours");
  if (action.action === "optimize") return `${action.mode === "clear" ? tr("Repart propre") : tr("Compacte")} ${action.name}`;
  if (action.action === "restart") return `Relance ${action.name}`;
  if (action.action === "dictate" && action.send) return action.text ? tr("Envoyé : « {0} »", action.text) : tr("Message envoyé");
  if (action.action === "dictate") return tr("Dicté: « {0} »", action.text);
  if (action.action === "mute") return tr("Coupe le son");
  if (action.action === "unmute") return tr("Remet le son");
  if (action.action === "stop-listening") return tr("Arrête d'écouter");
  if (action.action === "unknown") return tr("Pas compris: « {0} »", action.target || "");
  return action.action;
}

// Mic overlay: what Noyau hears, what it does with it, and how to stop, without leaving the current screen.
function VoiceMeter({ live }) {
  const [level, setLevel] = useState(0);
  useEffect(() => voiceCapture.onLevel(setLevel), []);
  // Server mic (no browser capture): no level, the bars just breathe.
  const idle = !voiceCapture.active;
  return (
    <span className={`voice-meter${idle ? " idle" : ""}${live ? " live" : ""}`} aria-hidden="true">
      {[0.55, 0.85, 1, 0.75, 0.5].map((weight, index) => <i key={index} style={idle ? { "--i": index } : { transform: `scaleY(${Math.max(0.18, Math.min(1, level * weight * 1.6))})` }} />)}
    </span>
  );
}

function VoiceOverlay({ voice, feed, sessions, onVoice, onOpenAgent }) {
  const [folded, setFolded] = useState(false);
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState("live");
  const [viewportTop, setViewportTop] = useState(0);
  useEffect(() => voiceCapture.onStatus(setLink), []);
  // iOS pans the page up when the keyboard opens: a fixed top sheet would slide out of sight, so it follows the visible area.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !voice?.listening) return undefined;
    const follow = () => setViewportTop(Math.max(0, Math.round(viewport.offsetTop)));
    follow();
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    return () => { viewport.removeEventListener("resize", follow); viewport.removeEventListener("scroll", follow); };
  }, [voice?.listening]);
  if (!voice?.listening) return null;
  const fallback = voice.requestedLanguage && voice.language && voice.requestedLanguage !== voice.language;
  const target = sessions.find((session) => session.id === voice.dictation) || null;
  const working = target ? [] : sessions.filter((session) => session.agentStatus?.state === "working").slice(0, 3);
  const heard = feed.partial || "";

  async function interrupt(id) {
    setBusy(id);
    try {
      await api(`/api/sessions/${id}/interrupt`, { method: "POST" });
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <aside className={`voice-overlay${folded ? " folded" : ""}${target ? " dictation" : ""}`} style={viewportTop ? { "--voice-overlay-shift": `${viewportTop}px` } : undefined} role="status" aria-live="polite" aria-label={target ? tr("Dictée pour {0}", target.name) : tr("Pilotage vocal")}>
      <header>
        <VoiceMeter live={Boolean(feed.partial)} />
        <div className="voice-overlay-title">
          <strong>{target ? tr("Dictée pour {0}", target.name) : tr("Pilotage vocal")}</strong>
          {!folded && <small>{target ? tr("Parlez : le texte s'écrit dans la zone de saisie.") : tr("Dites « Noyau, … » : ouvre Atlas, arrête l'agent, coupe le son.")}</small>}
        </div>
        <button type="button" className="voice-overlay-icon" onClick={() => setFolded((value) => !value)} aria-label={folded ? tr("Déplier") : tr("Replier")} title={folded ? tr("Déplier") : tr("Replier")}><AppIcon name={folded ? "expand" : "minimize"} size={15}/></button>
        <button type="button" className="voice-overlay-off" onClick={() => onVoice(false)}><AppIcon name="stop" size={13}/>{tr("Couper le micro")}</button>
      </header>
      {!folded && (
        <div className="voice-overlay-body">
          <p className={`voice-overlay-heard${heard ? " live" : ""}`}>{link === "reconnecting" ? tr("Liaison micro perdue, reconnexion…") : heard || tr("À l'écoute…")}</p>
          {target && <small className="voice-overlay-hint">{fallback ? tr("Reconnaissance en français : le modèle de votre langue n'est pas installé.") : tr("Dites « {0} » à la fin pour envoyer.", tr("envoie"))}</small>}
          {feed.events.length > 0 && (
            <ul className="voice-overlay-events">
              {feed.events.slice(0, 3).map((event) => <li key={event.key} className={event.sent ? "sent" : undefined}><AppIcon name="check" size={13}/><span>{event.label}</span></li>)}
            </ul>
          )}
          {working.length > 0 && (
            <div className="voice-overlay-tasks">
              {working.map((session) => (
                <div key={session.id} className="voice-overlay-task">
                  <button type="button" className="voice-overlay-agent" onClick={() => onOpenAgent(session.id)}>
                    <i aria-hidden="true" /><strong>{session.name}</strong><small>{tr("travaille")}</small>
                  </button>
                  <button type="button" className="voice-overlay-stop" disabled={busy === session.id} onClick={() => interrupt(session.id)}>{busy === session.id ? "…" : tr("Arrêter")}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

// Former built-in pages kept as addresses (saved view, deep link) and sent to the plugin page that declares them as alias.
const LEGACY_PLUGIN_PAGES = ["calendar", "groceries", "finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking"];

function App() {
  const [vpnError, setVpnError] = useState("");
  // Le signe d'une session ouverte suffit a peindre le dernier etat connu: le reseau le corrige ensuite.
  const [auth, setAuth] = useState(() => { try { return localStorage.getItem(SIGNED_IN_KEY) === "1" && cachedView("projects") ? true : null; } catch { return null; } });
  const [sessions, setSessions] = useState(() => cachedView("sessions") || []);
  const [projects, setProjects] = useState(() => cachedView("projects") || []);
  const [modules, setModules] = useState(() => cachedView("modules") || []);
  const [moduleProposals, setModuleProposals] = useState([]);
  const [quotas, setQuotas] = useState(() => cachedView("quotas") || { codex: null, claude: null });
  const [assistants, setAssistants] = useState(() => cachedView("assistants"));
  // Le flux vocal vit hors du rendu: il lui faut l'agent regarde a l'instant, pas celui du montage.
  const activeIdRef = React.useRef(null);
  const initialNativeNavigation = useState(() => isNative ? readNativeNavigation(sessionStorage, activeProfileId()) : null)[0];
  const [activeId, setActiveId] = useState(() => { const query = new URLSearchParams(location.search); return query.has("session") || query.has("view") ? query.get("session") : initialNativeNavigation?.session || null; });
  activeIdRef.current = activeId;
  const [view, setView] = useState(() => ["projects", "map", "groceries", "calendar", "todos", "notes", "settings", "admin", "setup", "skills", "shared", "playbooks"].includes(new URLSearchParams(location.search).get("view")) || isPluginView(new URLSearchParams(location.search).get("view")) ? new URLSearchParams(location.search).get("view") : (!new URLSearchParams(location.search).has("session") && isNative && ["projects", "map", "groceries", "calendar", "todos", "settings", "dashboard"].includes(initialNativeNavigation?.view) ? initialNativeNavigation.view : "dashboard"));
  // Vue d'où l'on est venu sur l'écran Skills : le retour y ramène (Réglages si ouvert directement par l'URL).
  const lastView = useRef(view);
  const skillsOrigin = useRef("settings");
  const skillsSection = useRef("skills");
  useEffect(() => {
    if (view === lastView.current) return;
    if (view === "skills" && lastView.current !== "skills") { skillsOrigin.current = lastView.current; skillsSection.current = new URLSearchParams(location.search).get("section") || "skills"; }
    lastView.current = view;
  }, [view]);
  const skillsFrom = view === "skills" && lastView.current !== "skills" ? lastView.current : skillsOrigin.current;
  const skillsBackLabel = skillsFrom === "settings" ? tr("Retour aux Réglages") : skillsFrom === "dashboard" ? tr("Retour à l'accueil") : skillsFrom === "playbooks" ? tr("Retour aux Playbooks") : tr("Retour à la vue précédente");
  const leaveSkills = useCallback(() => {
    const target = skillsOrigin.current && skillsOrigin.current !== "skills" ? skillsOrigin.current : "settings";
    const url = new URL(location.href);
    if (target === "dashboard") url.searchParams.delete("view"); else url.searchParams.set("view", target);
    // Les Réglages n'affichent qu'une section à la fois : on rouvre celle d'où l'on est venu.
    if (target === "settings") { url.searchParams.set("section", skillsSection.current); openSettingsSection(skillsSection.current); }
    history.replaceState(history.state, "", `${url.pathname}${url.search}`);
    setView(target);
  }, []);
  // Réglages et Administration gardent leur vue dans l'adresse : un rechargement rouvre la même section.
  useEffect(() => {
    const url = new URL(location.href);
    const current = url.searchParams.get("view");
    const paged = (name) => name === "settings" || name === "admin";
    // Skills s'ouvre depuis les Réglages et y revient : l'adresse reste celle des Réglages.
    if (view === "skills") return;
    if (paged(view) && current !== view) url.searchParams.set("view", view);
    else if (!paged(view) && paged(current)) { url.searchParams.delete("view"); url.searchParams.delete("section"); }
    else return;
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [view]);
  useEffect(() => { if (isNative && auth) saveNativeNavigation(sessionStorage, activeProfileId(), activeId, view); }, [auth, activeId, view]);
  const enabledModules = useModules();
  const pluginContributions = usePluginContributions();
  useEffect(() => { if (auth) void refreshPluginContributions(); }, [auth]);
  useEffect(() => { if (auth) api("/api/config").then((config) => { setFeatureModules(config.modules); setAllowedWidgets(config.homeWidgets); setSetupCompleted(config.setupCompleted !== false); try { if (config.setupCompleted === false) localStorage.removeItem(SETUP_DONE_KEY); else localStorage.setItem(SETUP_DONE_KEY, "1"); } catch {} if (config.setupCompleted === false && !new URLSearchParams(location.search).has("view") && !new URLSearchParams(location.search).has("session")) setView((current) => current === "dashboard" ? "setup" : current); }).catch(() => setSetupCompleted((current) => current ?? true)); }, [auth]);
  // Module coupe: sa vue retombe sur l'accueil.
  useEffect(() => { const module = viewModule(view); if (module && enabledModules[module] === false) setView("dashboard"); }, [view, enabledModules]);
  const startupInteracted = React.useRef(false);
  useEffect(() => { if (!isNative) return; const mark = () => { startupInteracted.current = true; }; window.addEventListener("pointerdown", mark, { once: true }); window.addEventListener("keydown", mark, { once: true }); return () => { window.removeEventListener("pointerdown", mark); window.removeEventListener("keydown", mark); }; }, []);
  const [nativeSetupSkipped, setNativeSetupSkipped] = useState(() => Boolean(isNative && (activeProfileId() || nativeDemoActive())));
  const [nativeSetupOpen, setNativeSetupOpen] = useState(false);
  const nativeOfflineExplicit = React.useRef(false);
  useEffect(() => { const configure = () => setNativeSetupOpen(true); window.addEventListener("noyau:configure-native", configure); return () => window.removeEventListener("noyau:configure-native", configure); }, []);
  const [nativeSetupHome, setNativeSetupHome] = useState(false);
  useEffect(() => { const openHome = () => { setNativeSetupHome(true); setNativeSetupOpen(true); }; window.addEventListener(OPEN_NOYAU_HOME_EVENT, openHome); return () => window.removeEventListener(OPEN_NOYAU_HOME_EVENT, openHome); }, []);
  useEffect(() => { const navigate = (event) => { const { view: target, session } = event.detail || {}; setActiveId(session || null); if (target) setView(target); }; window.addEventListener("noyau:native-navigation", navigate); return () => window.removeEventListener("noyau:native-navigation", navigate); }, []);
  useEffect(() => {
    const onNavigateTodo = (event) => {
      const detail = event.detail || {};
      setActiveId(null);
      setView("todos");
      if (detail.id || detail.ref) {
        try {
          sessionStorage.setItem("noyau-target-todo", JSON.stringify(detail));
        } catch {}
      }
    };
    window.addEventListener("noyau:navigate-todo", onNavigateTodo);
    return () => window.removeEventListener("noyau:navigate-todo", onNavigateTodo);
  }, []);
  // Note ouverte depuis une notification : l'URL porte la cible si la vue Notes n'est pas encore montée.
  useEffect(() => {
    const onNavigateNote = (event) => {
      const id = event.detail?.id;
      if (!id) return;
      history.replaceState(history.state, "", `${location.pathname}?view=notes&note=${encodeURIComponent(id)}`);
      setActiveId(null);
      setView("notes");
    };
    window.addEventListener("noyau:navigate-note", onNavigateNote);
    return () => window.removeEventListener("noyau:navigate-note", onNavigateNote);
  }, []);
  const [modal, setModal] = useState(false);
  const [newAgentProject, setNewAgentProject] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [projectModalId, setProjectModalId] = useState(null);
  // Projet créé depuis l'assistant : présélectionné pour le premier agent.
  const [createdProjectId, setCreatedProjectId] = useState(null);
  const [menu, setMenu] = useState(false);
  // Barre latérale repliée (tablette, petit écran) : la page prend toute la largeur, « Menu » la rouvre par-dessus.
  // Repli le temps d'une page seulement : gardé d'une visite à l'autre, la barre semblait disparaître seule (accueil sans menu, conversation avec).
  const [sidebarFolded, setSidebarFolded] = useState(false);
  useEffect(() => { try { localStorage.removeItem("noyau:sidebar-folded"); } catch { /* stockage optionnel */ } }, []);
  const toggleSidebarFold = () => { setMenu(false); setSidebarFolded((value) => !value); };
  // Une conversation affiche toujours la barre : en revenant à une page, on la retrouve ouverte.
  useEffect(() => { if (activeId) setSidebarFolded(false); }, [activeId]);
  // Connu d'une visite à l'autre : au premier lancement, l'accueil attend la réponse au lieu de s'afficher avant l'assistant.
  const [setupCompleted, setSetupCompleted] = useState(() => { try { return localStorage.getItem(SETUP_DONE_KEY) === "1" ? true : null; } catch { return null; } });
  const [setupStep, setSetupStep] = useState(null);
  // Tiroir ouvert: la page dessous ne defile plus avec le doigt.
  useEffect(() => {
    document.documentElement.classList.toggle("menu-open", menu);
    return () => document.documentElement.classList.remove("menu-open");
  }, [menu]);
  const [bootOffline, setBootOffline] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  useEffect(() => { registerNativeOfflineShell({ native: isNative, origin: location.origin, server: nativeServer(), serviceWorker: navigator.serviceWorker }); }, []);
  const [nativeNetwork, setNativeNetwork] = useState(null);
  useEffect(() => { nativeOffline = Boolean(isNative && offlineMode); return () => { nativeOffline = false; }; }, [offlineMode]);
  useEffect(() => { if (!isNative) return; let disposed = false; const update = () => nativeNetworkStatus().then((value) => { if (!disposed) setNativeNetwork(value); }).catch(() => {}); update(); window.addEventListener("noyau:network-return", update); window.addEventListener("online", update); window.addEventListener("offline", update); return () => { disposed = true; window.removeEventListener("noyau:network-return", update); window.removeEventListener("online", update); window.removeEventListener("offline", update); }; }, []);
  const [bootAttempts, setBootAttempts] = useState(0);
  const [bootNonce, setBootNonce] = useState(0);
  const [bootPercent, setBootPercent] = useState(8);
  const [bootStep, setBootStep] = useState(tr("Démarrage…"));
  const [bootDetail, setBootDetail] = useState("");
  const [bootNextRetry, setBootNextRetry] = useState(0);
  const [permission, setPermission] = useState(() => isNative ? (nativeLocalAlertsEnabled(activeProfileId()) ? "local" : "default") : !window.isSecureContext ? "insecure" : (typeof Notification === "undefined" ? "denied" : Notification.permission));
  const enableRef = useRef(null);
  enableRef.current = enableNotifications;
  useEffect(() => { setPushState({ permission, enable: () => enableRef.current() }); }, [permission]);
  const [notificationInfo, setNotificationInfo] = useState("");
  // Le dernier nom connu s'affiche tout de suite au lieu de "Session locale" pendant le chargement.
  const [profiles, setProfiles] = useState(() => { const saved = cachedView("profiles"); if (Array.isArray(saved)) setAssigneeProfiles(saved); return saved || []; });
  const [profileId, setProfileId] = useState(() => activeProfileId());
  const allowedWidgets = useAllowedWidgets();
  const homeWidgets = useMemo(() => effectiveHomeWidgets(profiles.find((profile) => profile.id === profileId)?.homeWidgets, allowedWidgets), [profiles, profileId, allowedWidgets]);
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [lastAgentId, setLastAgentId] = useState(() => { try { return sessionStorage.getItem(`noyau:last-agent:${activeProfileId()}`) || ""; } catch { return ""; } });
  // Premier profil appris en retard (navigateur neuf, serveur lent) : pas un changement de profil, l'agent ouvert reste. Après une déconnexion, on vide comme avant.
  const profileSeenRef = useRef({ previous: undefined, hadProfile: false });
  useEffect(() => { const seen = profileSeenRef.current; const firstDiscovery = seen.previous === "" && profileId && !seen.hadProfile; seen.previous = profileId; if (profileId) seen.hadProfile = true; if (firstDiscovery) return; try { setLastAgentId(sessionStorage.getItem(`noyau:last-agent:${profileId}`) || ""); } catch { setLastAgentId(""); } setSelectedProjectId(null); setProjects(cachedView("projects") || []); setSessions(cachedView("sessions") || []); setQuotas(cachedView("quotas") || { codex: null, claude: null }); setModules(cachedView("modules") || []); }, [profileId]);
  useEffect(() => { if (!activeId || !profileId) return; setLastAgentId(activeId); try { sessionStorage.setItem(`noyau:last-agent:${profileId}`, activeId); } catch {} }, [activeId, profileId]);
  const draftServer = isNative ? nativeServer() : location.origin;
  const conversationDrafts = useMemo(() => createConversationDraftStore({ storage: localStorage, server: draftServer, profile: profileId }), [profileId, draftServer]);
  useEffect(() => { if (!isNative) return; setPermission(nativeLocalAlertsEnabled(profileId) ? "local" : localStorage.getItem(`noyau:push-active:${nativeServer()}:${profileId}`) ? "active" : "default"); setNotificationInfo(""); }, [profileId]);
  useEffect(() => { if (!isNative || !auth) return; upgradeNativeBackgroundAlerts(api, activeProfileId(), deviceId()).catch(() => {}); }, [auth, profileId]);
  const [todoUnread, setTodoUnread] = useState(0);
  // L'entrée « Partages » n'apparaît que si quelque chose est partagé, avec moi ou par moi.
  const [shareCount, setShareCount] = useState(0);
  useEffect(() => {
    if (!auth || offlineMode) return undefined;
    const refresh = () => api("/api/shares").then((value) => setShareCount((value.withMe?.length || 0) + (value.byMe?.length || 0))).catch(() => {});
    refresh();
    window.addEventListener("noyau:shares-changed", refresh);
    return () => window.removeEventListener("noyau:shares-changed", refresh);
  }, [auth, offlineMode, profileId]);
  const [power, setPower] = useState(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [agentSortMode, setAgentSortMode] = useState(() => {
    try { return localStorage.getItem(profileCacheKey("agents-sort-mode")) || "recent"; } catch { return "recent"; }
  });
  const [lastInteractedMap, setLastInteractedMap] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(profileCacheKey("agents-last-interacted")))
        || JSON.parse(localStorage.getItem(profileCacheKey("agents-last-opened")))
        || {};
    } catch {
      return {};
    }
  });

  const registerAgentInteraction = useCallback((id) => {
    if (!id) return;
    const now = Date.now();
    setLastInteractedMap((prev) => {
      if (now - (prev[id] || 0) < 3000) return prev;
      const next = { ...prev, [id]: now };
      try { localStorage.setItem(profileCacheKey("agents-last-interacted"), JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const handler = (event) => {
      if (event.detail?.id) registerAgentInteraction(event.detail.id);
    };
    window.addEventListener("noyau:agent-interact", handler);
    return () => window.removeEventListener("noyau:agent-interact", handler);
  }, [registerAgentInteraction]);

  const [mapProjectId, setMapProjectId] = useState(null);
  const [mapMode, setMapMode] = useState("map");
  const [mapScope, setMapScope] = useState("project");
  const [mapFocus, setMapFocus] = useState(null);
  const openProjectMap = useCallback((projectId, mode = "map") => {
    setMapProjectId(projectId);
    setMapMode(mode);
    setActiveId(null);
    setView("map");
  }, []);
  const [teamLaunch, setTeamLaunch] = useState(null);
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  useEffect(() => {
    const open = (event) => setTeamLaunch({ projectId: event.detail?.projectId || null });
    window.addEventListener("noyau:team-launch", open);
    return () => window.removeEventListener("noyau:team-launch", open);
  }, []);
  const [skillsInitialScope, setSkillsInitialScope] = useState(null);
  const [skillsInitialSkill, setSkillsInitialSkill] = useState(null);
  useEffect(() => {
    const openSkills = (event) => {
      setSkillsInitialScope(event?.detail?.scopeId || null);
      setSkillsInitialSkill(event?.detail?.skill ? { ...event.detail.skill } : null);
      setActiveId(null);
      setView("skills");
    };
    window.addEventListener("noyau:open-skills", openSkills);
    return () => window.removeEventListener("noyau:open-skills", openSkills);
  }, []);
  useEffect(() => {
    const open = () => setWorkflowsOpen(true);
    window.addEventListener("noyau:open-workflows", open);
    return () => window.removeEventListener("noyau:open-workflows", open);
  }, []);
  const openAgentSession = useCallback((id) => {
    setActiveId(id || null);
  }, []);

  // Quitter un agent ramene a l'Accueil, pas a la derniere vue ouverte avant lui (souvent Budget).
  useEffect(() => {
    if (activeId) setView("dashboard");
  }, [activeId]);

  const changeAgentSortMode = useCallback((next) => {
    setAgentSortMode(next);
    try { localStorage.setItem(profileCacheKey("agents-sort-mode"), next); } catch {}
  }, []);

  const cycleAgentSort = useCallback(() => {
    const MODES = ["recent", "alpha", "project"];
    setAgentSortMode((current) => {
      const idx = MODES.indexOf(current);
      const next = MODES[(idx + 1) % MODES.length];
      try { localStorage.setItem(profileCacheKey("agents-sort-mode"), next); } catch {}
      return next;
    });
  }, []);
  const syncPower = useCallback(() => api("/api/system/power").then(setPower).catch(() => {}), []);
  useEffect(() => {
    syncPower();
    const timer = setInterval(syncPower, 20_000);
    return () => clearInterval(timer);
  }, [syncPower]);

  const togglePower = async () => {
    try {
      setPowerBusy(true);
      if (power?.sleeping) await api("/api/system/power/wake", { method: "POST" });
      else await api("/api/system/power/sleep", { method: "POST" });
      await syncPower();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setPowerBusy(false);
    }
  };

  const [voice, setVoice] = useState({ enabled: false, listening: false, installed: false });
  const [voiceFeed, setVoiceFeed] = useState({ partial: "", events: [] });
  const voiceRef = React.useRef(voice);
  voiceRef.current = voice;
  const [muted, setMuted] = useState(soundMuted);
  const agentStatesRef = React.useRef(new Map());
  const alertMemoryRef = React.useRef(createAlertMemory());

  // Le micro parle a l'interface par un flux d'evenements: la vue suit la voix sans interrogation en boucle.
  useEffect(() => {
    if (!auth) return undefined;
    let source = null;
    try {
      source = new EventSource("/api/voice/events");
    } catch {
      return undefined;
    }
    source.onmessage = (event) => {
      let payload = null;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (payload.type === "hello" || payload.type === "state") { setVoice((current) => ({ ...current, ...payload.state })); return; }
      if (payload.type === "partial") { setVoiceFeed((current) => ({ ...current, partial: payload.partial?.text || "" })); return; }
      if (payload.type !== "action") return;
      const action = payload.action;
      setVoiceFeed((current) => ({ partial: "", events: [{ key: `${Date.now()}-${current.events.length}`, label: describeVoiceAction(action), sent: Boolean(action.send) }, ...current.events].slice(0, 5) }));
      // No beep per dictated sentence: on iOS a second audio context during capture can stall the mic.
      if (action.action !== "dictate") sounds.voiceHeard();
      if (action.action === "open-agent") { setActiveId(action.id); setView("dashboard"); }
      else if (action.action === "open-project") setView("projects");
      else if (action.action === "view") { setActiveId(null); setView(action.view); }
      else if (action.action === "mute") { setSoundMuted(true); setMuted(true); }
      else if (action.action === "unmute") { setSoundMuted(false); setMuted(false); }
      else if (action.action === "stop-listening") setVoice((current) => ({ ...current, enabled: false, listening: false }));
      // « annule sa tâche » sans nom d'agent: c'est celui qu'on regarde qu'on veut couper.
      else if (action.action === "interrupt" && !action.id && activeIdRef.current) api(`/api/sessions/${activeIdRef.current}/interrupt`, { method: "POST" }).catch(() => {});
      else if (action.action === "send-agent") {
        if (action.id) registerAgentInteraction(action.id);
        setTimeout(() => refresh(), 1200);
      }
      else if (action.action === "dictate") {
        const targetId = action.sessionId || voiceRef.current.dictation || activeIdRef.current;
        if (targetId) registerAgentInteraction(targetId);
        if (action.text || action.send) {
          window.dispatchEvent(new CustomEvent("noyau:dictate", { detail: { text: action.text || "", send: Boolean(action.send), sessionId: action.sessionId || null } }));
        }
      }
    };
    source.onerror = () => { /* le navigateur reconnecte tout seul */ };
    return () => source.close();
  }, [auth]);

  useEffect(() => {
    if (!auth) return;
    api("/api/voice").then(setVoice).catch(() => {});
  }, [auth]);

  // The mic link could not come back: say so plainly rather than leave a panel that no longer hears anything.
  useEffect(() => voiceCapture.onStatus((status) => {
    if (status !== "lost") return;
    api("/api/voice/stop", { method: "POST" }).then(setVoice).catch(() => setVoice((current) => ({ ...current, listening: false, dictation: null })));
    noyauAlert(tr("Micro perdu : la dictée est arrêtée. Relancez-la pour continuer."));
  }), []);


  // Compteur de changements non lus: alimente la pastille de l'onglet Todo.
  useEffect(() => {
    if (!auth) return undefined;
    let disposed = false;
    const load = () => api("/api/todos/unread").then((result) => { if (!disposed) setTodoUnread(result.unread || 0); }).catch(() => {});
    const visible = () => { if (!document.hidden) load(); };
    load();
    const timer = setInterval(visible, 10_000);
    document.addEventListener("visibilitychange", visible);
    const direct = (event) => { if (!disposed && typeof event.detail === "number") setTodoUnread(event.detail); };
    window.addEventListener("noyau:todos", load);
    window.addEventListener("noyau:todos-unread", direct);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("noyau:todos", load); window.removeEventListener("noyau:todos-unread", direct); };
  }, [auth, profileId]);

  async function toggleVoice(next) {
    try {
      if (!next) {
        voiceCapture.stop();
        setVoice(await api("/api/voice/stop", { method: "POST" }));
        return;
      }
      // Micro du navigateur d'abord: c'est celui de la personne qui parle, pas celui du serveur.
      try {
        await voiceCapture.start();
        setVoice((current) => ({ ...current, enabled: true, listening: true, source: "browser" }));
      } catch {
        setVoice(await api("/api/voice/start", { method: "POST" }));
      }
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  function toggleMuted(next) {
    setSoundMuted(next);
    setMuted(next);
    if (!next) sounds.agentDone();
  }

  const refresh = useCallback(async () => {
    const expectedProfile = activeProfileId();
    try {
      const early = takeBootSessions();
      const [{ sessions: nextSessions, quotas: nextQuotas, assistants: rawAssistants, disabledEngines, disabledSubscriptions }, { projects: nextProjects }, nextModules] = await Promise.all([early ? early.then((value) => value || api("/api/sessions")) : api("/api/sessions"), api("/api/projects"), api("/api/modules")]);
      // Réponse demandée avant que le profil soit connu : c'est celui de la session ouverte, on la garde (sinon l'agent ouvert retombe sur l'accueil).
      if (expectedProfile && expectedProfile !== activeProfileId()) return;
      // Waiting and done each have their own sound; one chime per poll, no repeat when a state flickers.
      const now = Date.now();
      const { kind: soundKind, notify } = pickAlertSound(collectAgentAlerts(nextSessions, agentStatesRef.current, now), alertMemoryRef.current, now, { enabled: soundKindEnabled });
      if (soundKind) playAlertSound(soundKind);
      for (const { session, kind } of notify) {
        const projectName = session.project?.name || nextProjects.find((project) => project.id === session.projectId)?.name;
        desktopAgentAlert(kind, session, projectName);
        if (kind === "done" && isNative) scheduleNativeAgentAlert(activeProfileId(), session.id, "done", session.name, projectName).catch(() => {});
      }
      // adminDisabled : moteurs éteints dans Administration > Moteurs, cachés des sélecteurs.
      const nextAssistants = rawAssistants ? { ...rawAssistants, adminDisabled: Array.isArray(disabledEngines) ? disabledEngines : [], disabledSubscriptions: Array.isArray(disabledSubscriptions) ? disabledSubscriptions : [] } : null;
      // Unchanged sessions keep their object: with 500 agents most rows stay as they were between two polls.
      setSessions((current) => shareStructure(current, nextSessions));
      desktopBadge(nextSessions);
      setAssistants((current) => shareStructure(current, nextAssistants || null));
      setQuotas((current) => shareStructure(current, nextQuotas || { codex: null, claude: null }));
      setProjects((current) => shareStructure(current, nextProjects));
      storeView("projects", nextProjects);
      storeView("sessions", nextSessions);
      storeView("quotas", nextQuotas || null);
      storeView("assistants", nextAssistants || null);
      storeView("modules", nextModules.modules || []);
      if (isNative) {
        for (const p of nextProjects || []) { if (p?.logoUrl) preloadProjectImage(p.logoUrl); }
        for (const s of nextSessions || []) { if (s?.logoUrl) preloadProjectImage(s.logoUrl); }
      }
      setModules((current) => shareStructure(current, nextModules.modules || []));
      setModuleProposals((current) => shareStructure(current, nextModules.proposals || []));
      markAgentListLoaded();
    } catch (error) {
      // The server answered: a refused session means signing in again, not the offline home (edits queued offline are kept).
      if (/autorisé|401/i.test(error.message)) setAuth(false);
    }
  }, []);

  useEffect(() => { window.addEventListener("noyau:claude-accounts-changed", refresh); return () => window.removeEventListener("noyau:claude-accounts-changed", refresh); }, [refresh]);

  const refreshQuotas = useCallback(async () => {
    const result = await api(`/api/quotas/refresh?refresh=${Date.now()}`, { method: "POST", cache: "no-store" });
    if (result?.quotas) setQuotas(result.quotas);
    return result;
  }, []);

  const advance = useCallback((percent, step) => {
    setBootPercent((current) => Math.max(current, percent));
    if (step) setBootStep(step);
  }, []);

  useEffect(() => {
    let disposed = false;
    let retryTimer = null;
    let creepTimer = null;
    let controller = null;
    let attempt = 0;

    // Progression douce entre deux etapes reelles: la barre ne doit jamais paraitre figee.
    function creepTo(ceiling) {
      clearInterval(creepTimer);
      creepTimer = setInterval(() => {
        if (disposed) return;
        setBootPercent((current) => (current >= ceiling ? current : current + Math.max(0.4, (ceiling - current) / 18)));
      }, 120);
    }

    async function authenticate() {
      controller?.abort();
      controller = new AbortController();
      advance(12, attempt ? tr("Nouvelle tentative ({0})…", attempt + 1) : tr("Contact du serveur…"));
      creepTo(70);
      // VPN/Wi-Fi qui se reveille peut depasser 4s: laisser 12s avant d'abandonner la tentative.
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const session = await api("/api/auth/session", { signal: controller.signal });
        if (disposed) return;
        clearInterval(creepTimer);
        advance(80, tr("Session validée…"));
        setOfflineMode(false);
        if (isNative && !startupInteracted.current && !new URLSearchParams(location.search).has("view") && !new URLSearchParams(location.search).has("session")) setView((current) => current === "groceries" ? "dashboard" : current);
        setBootOffline(false);
        setBootDetail("");
        if (session?.profile?.id) {
          setProfileId(session.profile.id);
          try { localStorage.setItem(PROFILE_KEY, session.profile.id); } catch { /* ignore */ }
          rememberSessionToken(session?.token, localStorage, isNative);
          applyTheme(session.profile.theme, session.profile.appearance);
          applyInstallIdentity(session.profile);
        }
        try { localStorage.setItem(SIGNED_IN_KEY, "1"); } catch { /* ignore */ }
        setAuth(true);
      } catch (error) {
        if (disposed) return;
        clearInterval(creepTimer);
        if (error.status === 401) {
          if (isNative && nativeOfflineExplicit.current) { setAuth(true); setOfflineMode(true); return; }
          try { localStorage.removeItem(SIGNED_IN_KEY); } catch { /* ignore */ }
          if (isNative) setOfflineMode(false);
          advance(100, tr("Authentification requise"));
          setBootOffline(false);
          setAuth(false);
          return;
        }
        if (isNative && activeProfileId()) { setOfflineMode(true); setAuth(true); }
        attempt += 1;
        setBootAttempts(attempt);
        setBootDetail(error.name === "AbortError"
          ? tr("Aucune réponse après 12 s. Serveur éteint, hors du réseau local, ou certificat non approuvé.")
          : tr("Échec réseau : {0}", error.message));
        if (attempt >= 3) setBootOffline(true);
        // Backoff: 1s, 2s, 4s… plafonne a 15s au lieu de marteler le reseau chaque seconde.
        const delay = Math.min(1000 * 2 ** (attempt - 1), 15000);
        setBootNextRetry(Date.now() + delay);
        retryTimer = setTimeout(authenticate, delay);
      } finally {
        clearTimeout(timeout);
      }
    }

    authenticate();
    const wake = () => { clearTimeout(retryTimer); attempt = 0; setBootAttempts(0); authenticate(); };
    window.addEventListener("online", wake);
    return () => {
      disposed = true;
      controller?.abort();
      window.removeEventListener("online", wake);
      clearTimeout(retryTimer);
      clearInterval(creepTimer);
    };
  }, [bootNonce, advance]);

  // Une frappe hors champ de saisie ne peut venir que d'un vrai clavier: on s'en souvient.
  useEffect(() => {
    const hardwareOnly = new Set([tr("Tab"), tr("Escape"), tr("Control"), tr("Alt"), tr("Meta"), "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", tr("Home"), tr("End"), tr("Insert"), tr("Delete")]);
    const detect = (event) => {
      if (!event.isTrusted || event.key === "Unidentified") return;
      const target = event.target;
      const inField = target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(target.tagName);
      if (inField && !hardwareOnly.has(event.key) && !/^F\d{1,2}$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) return;
      markPhysicalKeyboard();
    };
    window.addEventListener("keydown", detect);
    return () => window.removeEventListener("keydown", detect);
  }, []);

  // Détection de l'activité humaine pour maintenir éveillé ou réveiller le serveur
  useEffect(() => {
    let lastSent = 0;
    const reportActivity = (event) => {
      // Ignorer les clics sur les contrôles de mise en veille pour ne pas auto-réveiller immédiatement
      if (event?.target?.closest(".system-power__toggle, .power-sleeping-banner, .power-wake-btn, .setting-toggle, .ny-switch")) return;
      if (power?.sleeping) return;
      const now = Date.now();
      if (now - lastSent < 30_000) return;
      lastSent = now;
      api("/api/system/activity", { method: "POST" })
        .then(() => {
          if (power?.sleeping) syncPower();
        })
        .catch(() => {});
    };
    window.addEventListener("pointerdown", reportActivity, { passive: true });
    window.addEventListener("keydown", reportActivity, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", reportActivity);
      window.removeEventListener("keydown", reportActivity);
    };
  }, [power?.sleeping, syncPower]);
  const [usageRequest, setUsageRequest] = useState(0);
  const usageHandled = useCallback(() => setUsageRequest(0), []);
  // mod+Maj+U : Ctrl+U seul affiche la source dans le navigateur et efface la ligne dans un terminal.
  useEffect(() => {
    const openUsage = (event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.code !== "KeyU") return;
      event.preventDefault();
      setActiveId(null);
      setView("dashboard");
      setUsageRequest((value) => value + 1);
    };
    window.addEventListener("keydown", openUsage);
    return () => window.removeEventListener("keydown", openUsage);
  }, []);

  // Tant que cet ecran est au premier plan, il est aux commandes: les alertes lui reviennent.
  useEffect(() => {
    if (!auth) return undefined;
    const sendPresence = (visible) => api("/api/presence", { method: "POST", body: JSON.stringify({ sessionId: activeId, deviceId: deviceId(), visible }) }).catch(() => {});
    const ping = () => sendPresence(document.visibilityState === "visible");
    const nativeState = (event) => sendPresence(event.detail?.isActive === true);
    ping();
    const timer = setInterval(ping, 30_000);
    document.addEventListener("visibilitychange", ping);
    window.addEventListener("noyau:app-state", nativeState);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", ping); window.removeEventListener("noyau:app-state", nativeState); };
  }, [auth, activeId]);

  useEffect(() => {
    if (!auth || offlineMode) return;
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [auth, refresh, offlineMode]);

  // Warm the last authenticated profile's offline snapshots even if its tabs were
  // never opened. Never write a late response into another profile/server scope.
  useEffect(() => {
    if (!isNative || !auth || offlineMode || !profileId) return;
    const expected = { profile: activeProfileId(), server: nativeServer() }; let disposed = false;
    if (!expected.profile) return;
    const save = (key, value) => { if (!disposed && sameSnapshotScope(expected, { profile: activeProfileId(), server: nativeServer() }) && value) storeView(key, value); };
    api("/api/todos").then((value) => save("todos", value)).catch(() => {});
    return () => { disposed = true; };
  }, [auth, offlineMode, profileId]);

  // Le profil pilote le theme et le cloisonnement des donnees: on l'aligne des l'ouverture de session.
  const refreshProfiles = useCallback(async () => {
    const { profiles: list, activeProfileId: current } = await api("/api/profiles");
    setAssigneeProfiles(list);
    setProfiles(list);
    if (Array.isArray(list)) storeView("profiles", list);
    setProfileId(current);
    try { localStorage.setItem(PROFILE_KEY, current); } catch { /* stockage optionnel */ }
    const active = list.find((item) => item.id === current);
    const resolvedTheme = active?.theme || "noyau";
    applyTheme(resolvedTheme, active?.appearance);
    applyInstallIdentity(active);
    return list;
  }, []);

  useEffect(() => {
    if (!auth) return;
    refreshProfiles().catch(() => { /* profils indisponibles: on garde le theme courant */ });
  }, [auth, refreshProfiles]);

  const [updateReady, setUpdateReady] = useState(null);
  // Online but the server stays unreachable: often a reissued local certificate the browser no longer trusts, hidden
  // behind the service worker's cached shell. A reload without it lets the browser show its own warning.
  const [serverLost, setServerLost] = useState(false);
  const forceUpdateRef = React.useRef(false);
  const updateCheckRef = React.useRef(() => {});
  // Page start, or the server answering again after being unreachable: a stale shell from the offline cache may be
  // running, and the user has not started anything yet. Cleared by the first conclusive version check.
  const reconnectedRef = React.useRef(Date.now());
  // Bundled native assets are frozen: reloading them never brings the server's build (see native-home-return.js).
  useEffect(() => {
    if (runningBundledShell({ native: isNative })) return undefined;
    let disposed = false;
    let timer = null;
    let failures = 0;
    async function check() {
      try {
        let response;
        try { response = await fetch("/version.json", { cache: "no-store" }); }
        catch (error) {
          failures += 1;
          if (!disposed && failures >= 3 && navigator.onLine !== false) setServerLost(true);
          throw error;
        }
        if (failures) reconnectedRef.current = Date.now();
        failures = 0;
        if (!disposed) setServerLost(false);
        if (!response.ok) return;
        const info = await response.json();
        const version = info.release || info.build || info.version;
        if (!version || disposed) return;
        const known = localStorage.getItem(VERSION_KEY);
        const lastAttempt = sessionStorage.getItem("noyau:version-reload-attempt");
        const runningEntry = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") || null;
        const decision = clientUpdateDecision({ runningVersion: RUNNING_VERSION, serverVersion: info.version, serverRelease: version, knownRelease: known, lastAttempt, runningEntry, serverEntry: info.entry });
        if (decision.current) { reconnectedRef.current = 0; if (known !== version) localStorage.setItem(VERSION_KEY, version); setUpdateReady(null); return; }
        if (decision.reload) {
          if (document.fullscreenElement) return;
          // Jamais de rechargement sous les yeux: appliqué quand l'onglet passe en arrière-plan, au clic,
          // ou juste après le retour du réseau si rien n'est en cours de saisie (shell hors ligne périmé).
          if (!reloadNow({ visible: document.visibilityState === "visible", forced: forceUpdateRef.current, reconnected: Date.now() - reconnectedRef.current < RECONNECT_RELOAD_WINDOW_MS, editing: editingDraft(document) })) { setUpdateReady(version); return; }
          sessionStorage.setItem("noyau:version-reload-attempt", decision.attempt);
          localStorage.setItem(VERSION_KEY, version);
          if (window.caches?.keys) {
            try {
              const keys = await caches.keys();
              await Promise.all(keys.filter((k) => k.startsWith("noyau-")).map((k) => caches.delete(k)));
            } catch {}
          }
          // Une mise a jour ne doit pas fermer la conversation ouverte: on garde la destination courante.
          const current = new URLSearchParams(location.search);
          const keep = Object.fromEntries(["session", "view", "reply"].filter((key) => current.get(key)).map((key) => [key, current.get(key)]));
          location.replace(appPath({ ...keep, v: version }));
          return;
        }
        reconnectedRef.current = 0;
        if (!known) localStorage.setItem(VERSION_KEY, version);
      } catch { /* hors ligne: on reverifiera */ }
      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) await reg.update();
        }
      } catch {}
    }
    updateCheckRef.current = check;
    check();
    timer = setInterval(check, 10000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    document.addEventListener("fullscreenchange", check);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      document.removeEventListener("fullscreenchange", check);
    };
  }, []);

  // Visite guidée de la démo (src/demo/demo-tour.js) : navigation interne sans rechargement.
  useEffect(() => {
    const navigate = (event) => {
      const target = new URL(event.detail?.url || "", location.href);
      const session = target.searchParams.get("session");
      const nextView = target.searchParams.get("view");
      const section = target.searchParams.get("section");
      history.replaceState(history.state, "", `${target.pathname}${target.search}`);
      setMenu(false);
      if (session) { setActiveId(session); return; }
      if (nextView === "map") {
        const zoom = Number(target.searchParams.get("zoom"));
        setMapScope(target.searchParams.get("scope") === "all" ? "all" : "project");
        setMapFocus(target.searchParams.get("focus") ? { id: target.searchParams.get("focus"), panel: target.searchParams.get("panel") !== "0", zoom: zoom > 0 ? zoom : null } : null);
        openProjectMap(target.searchParams.get("project"), target.searchParams.get("mode") === "room" ? "room" : "map");
        return;
      }
      setActiveId(null);
      if (section && (nextView === "settings" || nextView === "admin")) (nextView === "admin" ? openAdminSection : openSettingsSection)(section);
      setView(nextView || "dashboard");
    };
    window.addEventListener("noyau:navigate", navigate);
    return () => window.removeEventListener("noyau:navigate", navigate);
  }, []);

  // Store app (src/live-ui.js): the UI in the app follows the server's build like a browser tab does, by the same
  // rule: downloaded in the background, switched while the app is hidden or on « Recharger », never under the eyes.
  const [liveUiNeedsApp, setLiveUiNeedsApp] = useState(null);
  useEffect(() => {
    if (!runningBundledShell({ native: isNative })) return undefined;
    const liveUiFetch = (path, options = {}) => {
      const token = sessionToken(localStorage, isNative); const profileId = activeProfileId();
      return fetch(path, { ...options, headers: { ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
    };
    const liveUi = nativeLiveUi({ fetchImpl: liveUiFetch, runningProfile: NATIVE_PROFILE });
    if (!liveUi) return undefined;
    let disposed = false; let busy = false; let timer = null;
    async function check() {
      if (disposed || busy || nativeDemoActive() || !nativeServer()) return;
      busy = true;
      try {
        const response = await fetch("/version.json", { cache: "no-store" });
        if (!response.ok) return;
        const info = await response.json();
        const runningEntry = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") || null;
        const result = await liveUi.check({ serverEntry: info.entry, runningEntry });
        if (disposed) return;
        setLiveUiNeedsApp(result.state === "needs-app" ? result.version || info.version : null);
        if (result.state !== "ready") { if (result.state === "current") setUpdateReady(null); return; }
        if (document.fullscreenElement) return;
        if (!reloadNow({ visible: document.visibilityState === "visible", forced: forceUpdateRef.current, editing: editingDraft(document) })) { setUpdateReady(result.version); return; }
        forceUpdateRef.current = false;
        await result.apply(location.search);
      } catch { /* hors ligne ou serveur en cours de mise à jour : on reverifiera */ } finally { busy = false; }
    }
    // Reaching this effect proves the UI started: boot() tells NoyauLiveUi, which stops its rollback watchdog.
    liveUi.boot().then((state) => {
      if (disposed || !state.active) return;
      if (state.search) window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?${state.search}` } }));
      updateCheckRef.current = check;
      check();
      timer = setInterval(check, 60_000);
      window.addEventListener("focus", check);
      document.addEventListener("visibilitychange", check);
    }).catch(() => {});
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (isNative || !("serviceWorker" in navigator)) return;
    // Notification ouverte alors que l'app tourne deja: iOS ne navigue pas, on route en interne.
    const receiveNavigation = (url) => {
      const target = new URL(url, location.origin);
      const session = target.searchParams.get("session");
      const nextView = target.searchParams.get("view");
      history.replaceState({}, "", `${target.pathname}${target.search}`);
      if (session) {
        setActiveId(session);
        setMenu(false);
        return;
      }
      setActiveId(null);
      if (nextView) setView(nextView);
      const note = target.searchParams.get("note");
      const todo = target.searchParams.get("todo");
      const share = target.searchParams.get("share");
      if (share) { try { sessionStorage.setItem("noyau:open-share", share); } catch {} window.dispatchEvent(new CustomEvent("noyau:open-share", { detail: { key: share } })); }
      if (note) window.dispatchEvent(new CustomEvent("noyau:navigate-note", { detail: { id: note } }));
      else if (todo) window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: todo } }));
    };
    // Notification tapee alors que l'app etait fermee: la destination attend dans le cache.
    const consumePending = async () => {
      try {
        const cache = await caches.open("pending-navigation");
        const stored = await cache.match("/pending");
        if (!stored) return;
        await cache.delete("/pending");
        const pending = await stored.json();
        if (pending?.url && Date.now() - (pending.at || 0) < 180_000) receiveNavigation(pending.url);
      } catch { /* pas de cache disponible */ }
    };
    const receiveUpdate = (event) => {
      if (event.data?.type === "NOYAU_NAVIGATE" && event.data.url) receiveNavigation(event.data.url);
      if (event.data?.type === "NOYAU_UPDATE" && event.data.version) {
        const known = localStorage.getItem(VERSION_KEY);
        if (known && known !== event.data.version) {
          // Même règle que check(): pas de rechargement pendant que la page est sous les yeux.
          updateCheckRef.current();
        } else if (!known) {
          localStorage.setItem(VERSION_KEY, event.data.version);
        }
      }
    };
    // Le controle de version ci-dessus et dans check() gere seul le rechargement sans rebond a l'activation.
    navigator.serviceWorker.addEventListener("message", receiveUpdate);
    navigator.serviceWorker.register("/sw.js").then((registration) => registration.update()).catch(() => {});
    consumePending();
    const wake = () => document.visibilityState === "visible" && consumePending();
    document.addEventListener("visibilitychange", wake);
    return () => {
      navigator.serviceWorker.removeEventListener("message", receiveUpdate);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  useEffect(() => {
    if (!auth || !window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => subscription && setPermission("active"))
      .catch(() => {});
  }, [auth]);

  const active = sessions.find((session) => session.id === activeId);
  // Public identities and historical links resolve to the current terminal, never a name match.
  useEffect(() => {
    if (!activeId || active) return;
    const replacements = sessions.filter((session) => session.agentId === activeId || session.agentAliases?.includes(activeId) || session.migratedFrom === activeId);
    if (replacements.length === 1) setActiveId(replacements[0].id);
  }, [activeId, active, sessions]);
  const editingSession = sessions.find((session) => session.id === editingId);
  const editingProject = projects.find((project) => project.id === projectModalId);
  const orderedSessions = useMemo(() => sortAgents(sessions, agentSortMode, lastInteractedMap), [sessions, agentSortMode, lastInteractedMap]);
  useEffect(() => {
    if (!auth || offlineMode) return;
    void syncNativeLiveWidget({ sessions: orderedSessions, quotas, projects, loadTodos: () => api("/api/todos") });
  }, [auth, offlineMode, orderedSessions, quotas, projects]);
  useEffect(() => { if (auth === false) void clearNativeLiveWidget(); }, [auth]);
  // Mode aide : la visite amène sur l'accueil ou dans un fil ; la checklist ouvre l'action qui manque.
  const guideState = useRef({});
  guideState.current = { active, sessions: orderedSessions };
  const guidePrepare = useCallback((target) => {
    setMenu(false);
    if (target === "home") { setActiveId(null); setView("dashboard"); return true; }
    if (target !== "thread") return true;
    const { active: current, sessions: list } = guideState.current;
    if (current && current.assistant !== "shell") return true;
    const next = list.find((item) => item.assistant !== "shell");
    if (!next) return false;
    setActiveId(next.id);
    return true;
  }, []);
  const openSetupStep = useCallback((step) => { setActiveId(null); setSetupStep(step || null); setView("setup"); }, []);
  const guideAction = useCallback((id) => {
    if (id === "engine") openSetupStep("accounts");
    else if (id === "phone") openSetupStep("access");
    else if (id === "project") setProjectModalId("new");
    else if (id === "agent") setModal(true);
    else if (id === "tour") startTour("welcome");
  }, [openSetupStep]);
  useEffect(() => {
    const onSetup = (event) => openSetupStep(event.detail?.step);
    const onAction = (event) => guideAction(event.detail);
    window.addEventListener("noyau:open-setup", onSetup);
    window.addEventListener("noyau:guide-action", onAction);
    return () => { window.removeEventListener("noyau:open-setup", onSetup); window.removeEventListener("noyau:guide-action", onAction); };
  }, [openSetupStep, guideAction]);
  // "+ New" menu: every choice reuses an existing creation flow.
  const [newTask, setNewTask] = useState(null);
  const [playbooksProject, setPlaybooksProject] = useState(null);
  const [playbookFocus, setPlaybookFocus] = useState(null);
  useEffect(() => {
    // A skill's page links to the playbooks that use it.
    const open = (event) => { setPlaybookFocus({ id: event.detail?.id }); setActiveId(null); setView("playbooks"); };
    window.addEventListener("noyau:open-playbook", open);
    return () => window.removeEventListener("noyau:open-playbook", open);
  }, []);
  const createFrom = useCallback(async (kind, projectId = null) => {
    setMenu(false);
    if (kind === "agent") { setNewAgentProject(projectId || null); setModal(true); }
    else if (kind === "team") window.dispatchEvent(new CustomEvent("noyau:team-launch", { detail: { projectId } }));
    else if (kind === "automation") { requestCreate("automation"); openSettingsSection("automations"); setActiveId(null); setView("settings"); }
    else if (kind === "skill") { requestCreate("skill"); setActiveId(null); setView("skills"); }
    else if (kind === "playbook") { setPlaybooksProject(projectId || null); setActiveId(null); setView("playbooks"); }
    else if (kind === "mcp") { openSettingsSection("api"); setActiveId(null); setView("settings"); }
    else if (kind === "task") setNewTask({ projectId });
    else if (kind === "project") setProjectModalId("new");
    else if (kind === "note") {
      try {
        const { note } = await api("/api/notes", { method: "POST", body: JSON.stringify({ title: "", body: "" }) });
        if (note?.id) window.dispatchEvent(new CustomEvent("noyau:navigate-note", { detail: { id: note.id } }));
      } catch (error) { noyauAlert(error.message); }
    }
  }, []);
  useEffect(() => {
    const onCreateEvent = (event) => createFrom(event.detail?.kind, event.detail?.projectId || null);
    window.addEventListener("noyau:create", onCreateEvent);
    return () => window.removeEventListener("noyau:create", onCreateEvent);
  }, [createFrom]);
  // Home-screen widget and Live Activity links (noyau://…), queued by native-mobile.js until the signed-in app can route them.
  const widgetRouting = useRef({});
  widgetRouting.current = { sessions: orderedSessions, lastAgentId, createFrom, openAgentSession };
  const sessionsReady = orderedSessions.length > 0;
  useEffect(() => {
    if (!auth || offlineMode) return;
    const focusComposer = () => setTimeout(() => document.querySelector('form[data-tour="composer"] textarea')?.focus(), 450);
    const route = (action) => {
      const { sessions: list, lastAgentId: last, createFrom: create, openAgent } = widgetRouting.current;
      const known = (id) => list.some((session) => session.id === id);
      const target = [action.session, list.find((session) => session.agentStatus?.state === "waiting" || session.agentStatus?.blocked)?.id, last, list[0]?.id].find((id) => id && known(id));
      if (action.action === "agent") { if (!known(action.session)) return sessionsReady; openAgent(action.session); focusComposer(); }
      else if (action.action === "todo") window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: action.todo } }));
      else if (action.action === "todos") { setActiveId(null); setView("todos"); }
      else if (action.action === "new-agent") void create("agent");
      else if (action.action === "quotas") { setActiveId(null); setView("dashboard"); setUsageRequest((value) => value + 1); }
      else if (action.action === "message") {
        if (action.session && known(action.session)) { openAgent(action.session); focusComposer(); }
        else { setActiveId(null); setView("dashboard"); setTimeout(() => window.dispatchEvent(new Event("noyau:choose-agent")), 120); }
      } else if (action.action === "dictate") {
        if (!target) return sessionsReady;
        openAgent(target);
        void (async () => {
          try {
            if (!voiceCapture.active) await voiceCapture.start();
            const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: target, enabled: true, language: currentLanguage() }) });
            setVoice((current) => ({ ...current, ...state }));
            if (!state.listening) noyauAlert(state.error || tr("Micro indisponible."));
          } catch (error) { noyauAlert(error.message); }
        })();
      } else { setActiveId(null); setView("dashboard"); }
      return true;
    };
    const drain = () => {
      const queue = window.__noyauWidgetActions || [];
      window.__noyauWidgetActions = queue.filter((action) => route(action) === false);
    };
    drain();
    window.addEventListener("noyau:widget-action", drain);
    return () => window.removeEventListener("noyau:widget-action", drain);
  }, [auth, offlineMode, sessionsReady]);
  const [reconnect, setReconnect] = useState({ state: "idle", message: "" });
  // Server reachable but session gone: the sign-in screen is the only way forward, the offline home would hide it. Queued edits stay stored.
  const sessionExpired = useCallback(() => {
    setReconnect({ state: "expired", message: tr("Session expirée : reconnectez-vous.") });
    if (isNative) setAuth(false);
  }, []);
  const tryReconnect = useCallback(async () => {
    setReconnect({ state: "checking", message: "" });
    try {
      const res = await api("/api/auth/session");
      if (res?.authenticated) {
        rememberSessionToken(res?.token, localStorage, isNative);
        nativeOfflineExplicit.current = false;
        setReconnect({ state: "idle", message: "" });
        setOfflineMode(false);
        await offline.sync();
        await refresh();
        window.dispatchEvent(new Event("noyau:todos-refresh"));
      } else {
        sessionExpired();
      }
    } catch (error) {
      if (error.status === 401) sessionExpired();
      else setReconnect({ state: "failed", message: tr("Noyau ne répond pas encore. Vérifiez le Wi-Fi ou WireGuard.") });
    }
  }, [refresh, sessionExpired]);

  useEffect(() => {
    let pending = false; const syncIfPossible = async () => {
      if (!offlineMode || pending) return; pending = true;
      try { const res = await api("/api/auth/session"); if (res?.authenticated) { rememberSessionToken(res?.token, localStorage, isNative); nativeOfflineExplicit.current = false; setOfflineMode(false); await offline.sync(); await refresh(); window.dispatchEvent(new Event("noyau:todos-refresh")); } else if (res) sessionExpired(); } catch (error) { if (error.status === 401) sessionExpired(); /* otherwise no alerts on automatic reconnect */ } finally { pending = false; }
    };
    const handleOnline = () => syncIfPossible();
    window.addEventListener("online", handleOnline);
    window.addEventListener("noyau:network-return", handleOnline);
    const interval = setInterval(syncIfPossible, 8_000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("noyau:network-return", handleOnline);
      clearInterval(interval);
    };
  }, [offlineMode, refresh, tryReconnect, sessionExpired]);

  // Back online from the offline view: check the build right away instead of waiting for the next tick.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (offlineMode) { wasOffline.current = true; return; }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    reconnectedRef.current = Date.now();
    updateCheckRef.current();
  }, [offlineMode]);

  // iOS instance app: the offline fallback runs the UI bundled in the app. Once the server answers and offline
  // changes are synced, go back to the server's UI, so the current build is shown and not the app's frozen one.
  const homeReturnAt = useRef(0);
  useEffect(() => {
    if (!runningBundledShell({ native: isNative })) return undefined;
    let disposed = false; let homeUrl = null;
    const groceryPending = () => { try { return JSON.parse(localStorage.getItem(groceriesStorageKey(`${nativeServer() || "unpaired"}:${profileId}`)) || "null")?.pending || []; } catch { return []; } };
    const attempt = async () => {
      if (disposed || !shouldReturnHome({ bundled: true, homeUrl, offlineMode, authenticated: auth, pending: pendingChanges(offline.engine.pending(), groceryPending()).length, editing: editingDraft(document), lastAttemptAt: homeReturnAt.current })) return;
      homeReturnAt.current = Date.now();
      // The startup state can say "online" before the server was reached: a failed load would leave a blank attempt.
      try { if (!(await fetch(`${homeUrl}/version.json`, { cache: "no-store", signal: AbortSignal.timeout(5000) })).ok) return; } catch { return; }
      if (!disposed) location.replace(homeReturnUrl(homeUrl, location.search));
    };
    loadBundledHome().then((home) => { homeUrl = home?.homeUrl || null; attempt(); });
    const timer = setInterval(attempt, 5_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [auth, offlineMode, profileId]);

  useEffect(() => {
    // A plugin page is judged once the last known plugin list is read: a restart offline keeps the page it was on.
    const pluginPage = isPluginView(view) && (!pluginContributions.loaded || offlinePluginViews(pluginContributions.plugins).some((item) => item.view === view));
    if (offlineMode && !["offline-home", "todos", "notes", "settings"].includes(view) && !pluginPage) setView("offline-home");
    else if (!offlineMode && view === "offline-home") setView("dashboard");
  }, [offlineMode, view, pluginContributions]);
  // Former built-in pages now served by a plugin (« calendar », « groceries ») open the plugin page; without the plugin, the home page.
  useEffect(() => {
    if (!LEGACY_PLUGIN_PAGES.includes(view)) return;
    const target = pluginViewForAlias(view, pluginContributions.plugins);
    if (target) setView(target);
    else if (pluginContributions.loaded) setView(offlineMode ? "offline-home" : "dashboard");
  }, [view, pluginContributions, offlineMode]);
  // Courses edits left unsent by the former built-in page go to the Courses plugin once the server answers.
  useEffect(() => {
    if (!auth || offlineMode || !profileId) return;
    const send = (body) => apiOnline("/api/groceries/sync", { method: "POST", body: JSON.stringify(body) }).then((result) => ({ status: 200, body: result }), (error) => { if (!error.status) throw error; return { status: error.status, body: error.body }; });
    flushLegacyGroceries({ storageId: `${nativeServer() || "unpaired"}:${profileId}`, send }).catch(() => { /* tried again on the next connection */ });
  }, [auth, offlineMode, profileId]);
  const [, setOfflineQueueTick] = useState(0);
  useEffect(() => offline.engine.subscribe(() => setOfflineQueueTick((value) => value + 1)), []);

  const offlineHomeProps = () => {
    const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; // jour local, pas UTC
    let groceries = null;
    try { groceries = JSON.parse(localStorage.getItem(groceriesStorageKey(`${nativeServer() || "unpaired"}:${profileId}`)) || "null"); } catch { /* rien d'enregistré */ }
    const summaries = { notes: offline.notesList("").notes.filter((note) => !note.trashedAt).length, todos: todosSummary(offline.todosView(), today) };
    return {
      modules: { todos: enabledModules.todos !== false, notes: enabledModules.notes !== false },
      pluginTiles: offlinePluginViews(pluginContributions.plugins).map(({ view: id, title, plugin }) => ({ view: id, title, glyph: <PluginGlyph plugin={plugin} size={20} /> })),
      summaries, notes: cachedView("notes-recent"), pending: pendingChanges(offline.engine.pending(), groceries?.pending),
      lastSync: latestSync([cachedAt("todos"), cachedAt("notes-recent")]),
      network: isNative ? `${nativeNetwork ? tr(networkLabel(nativeNetwork)) : tr("Réseau à vérifier")} · ${tr("VPN : état non vérifiable")}` : "",
      address: isNative ? authServerHost() : "", online: nativeNetwork ? nativeNetwork.connected !== false : undefined,
      onSettings: isNative ? () => setNativeSetupOpen(true) : undefined,
      reconnect, readOnly: isNative, native: isNative, onOpen: setView, onRetry: tryReconnect, wireGuardError: vpnError,
      onWireGuard: () => { setVpnError(""); openWireGuard().catch((error) => setVpnError(error.message)); },
      onFullLogin: isNative ? () => setAuth(false) : undefined,
    };
  };
  const enterOffline = () => { nativeOfflineExplicit.current = true; setNativeSetupOpen(false); setNativeSetupSkipped(true); setAuth(true); setOfflineMode(true); setView("offline-home"); };
  if (isNative && (nativeSetupOpen || !nativeSetupSkipped)) return <NativeServerSetup startWithHome={nativeSetupHome} onOffline={enterOffline} onClose={nativeSetupOpen && activeProfileId() ? () => { setNativeSetupOpen(false); setNativeSetupHome(false); } : undefined} onOnline={(session) => { setNativeSetupHome(false); if (session?.profile?.id) { try { localStorage.setItem(PROFILE_KEY, session.profile.id); } catch {} setProfileId(session.profile.id); } nativeOfflineExplicit.current = false; setNativeSetupOpen(false); setNativeSetupSkipped(true); setOfflineMode(false); setView("dashboard"); setAuth(Boolean(session.authenticated)); setBootNonce((value) => value + 1); }} />;
  if (auth === null) {
    return (
      <Boot
        percent={bootPercent}
        step={bootStep}
        offline={bootOffline}
        detail={bootDetail}
        attempts={bootAttempts}
        nextRetryAt={bootNextRetry}
        onRetry={() => { setBootOffline(false); setBootAttempts(0); setBootPercent(8); setBootNonce((value) => value + 1); }}
        onReset={hardReset}
        onEnterOffline={() => {
          setBootOffline(false);
          setAuth(true);
          setOfflineMode(true);
          setView("offline-home");
        }}
      />
    );
  }
  if (!auth) return <Login onLogin={() => { const destination = loginNavigation(location.search); if (!destination.explicit) { setActiveId(null); setView("dashboard"); history.replaceState({}, "", `${location.pathname}${destination.search ? `?${destination.search}` : ""}${location.hash}`); } nativeOfflineExplicit.current = false; setOfflineMode(false); setAuth(true); }} onOffline={isNative ? enterOffline : undefined} />;

  async function logout() {
    try { localStorage.removeItem(SIGNED_IN_KEY); } catch { /* ignore */ }
    await purgePluginCaches();
    if (isNative) clearNativeNavigation(sessionStorage, profileId);
    if (isNative) { await forgetNativeSession(profileId, deviceId(), { beforeClear: () => disableBiometric(profileId) }); setProfileId(""); setOfflineMode(false); }
    else await api("/api/logout", { method: "POST" });
    setActiveId(null); setView("dashboard"); history.replaceState({}, "", appPath());
    setAuth(false);
  }

  async function enableNotifications() {
    if (isNative) { try {
      const status = await api("/api/mobile/push-status");
      if (status.configured?.[window.Capacitor?.getPlatform?.()]) { if (await enableNativePush(api, deviceId())) { setPermission("active"); setNotificationInfo(tr("Alertes serveur activées sur cet appareil.")); } }
      else { await enableNativeLocalAlerts(activeProfileId()); setPermission("local"); const background = await enableNativeBackgroundAlerts(api, activeProfileId(), deviceId()); setNotificationInfo(background ? tr("Alertes activées même app fermée. Autorisez la position « Toujours » pour qu’elles arrivent en arrière-plan.") : STORE_BUILD ? tr("Alertes locales activées quand l’app fonctionne.") : tr("Alertes locales activées quand l’app fonctionne. Installez la dernière version de l’app pour les recevoir en arrière-plan.")); }
    } catch (error) { noyauAlert(error.message); } return; }
    try {
      if (!window.isSecureContext) throw new Error("HTTPS requis pour notifications iPhone.");
      if (typeof Notification === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error(tr("Notifications push non prises en charge."));
      const granted = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (granted !== "granted") {
        setPermission(granted);
        return;
      }
      const [{ publicKey }, registration] = await Promise.all([api("/api/notifications"), navigator.serviceWorker.ready]);
      async function register(reset = false) {
        let subscription = await registration.pushManager.getSubscription();
        if (reset && subscription) {
          await api("/api/notifications/subscribe", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
          await subscription.unsubscribe();
          subscription = null;
        }
        subscription ||= await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(publicKey),
        });
        await api("/api/notifications/subscribe", { method: "POST", body: JSON.stringify({ subscription: subscription.toJSON(), deviceId: deviceId() }) });
      }
      await register();
      setPermission("active");
      try {
        await api("/api/notifications/test", { method: "POST" });
      } catch (error) {
        if (!error.message.includes("Aucun appareil push actif")) throw error;
        await register(true);
        await api("/api/notifications/test", { method: "POST" });
      }
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  async function reloadLatest() {
    let version = Date.now().toString(36);
    try {
      const response = await fetch("/version.json", { cache: "no-store" });
      if (response.ok) {
        const info = await response.json();
        version = info.release || info.build || info.version || version;
      }
    } catch { /* recharge reseau reste possible */ }
    await purgeClient();
    try { localStorage.setItem(VERSION_KEY, version); } catch { /* stockage optionnel */ }
    location.replace(appPath({ view: "settings", v: version, refresh: Date.now() }));
  }

  async function deleteProject(project) {
    if (!(await noyauConfirm(tr("Supprimer projet « {0} » ? Agents seront détachés, pas arrêtés.", project.name), { tone: "danger" }))) return;
    await api(`/api/projects/${project.id}`, { method: "DELETE" });
    refresh();
  }

  async function toggleFavorite(session) {
    const favorite = !session.favorite;
    setSessions((items) => items.map((item) => item.id === session.id ? { ...item, favorite } : item));
    try {
      await api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ favorite }) });
    } catch (error) {
      await refresh();
      noyauAlert(error.message);
    }
  }

  async function archiveAgent(session) {
    try {
      if (!(await closeAgent(session))) return;
      setSessions((items) => items.filter((item) => item.id !== session.id));
      await refresh();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  // Permanently deletes the agent without archiving, with an optional "do not ask again" confirmation.
  async function deleteAgent(session) {
    try {
      const confirmed = await noyauConfirm(
        tr("Supprimer définitivement « {0} » ? Son terminal et son fil seront effacés sans archive.", session.name),
        {
          title: tr("Supprimer l’agent"),
          confirmLabel: tr("Supprimer"),
          tone: "danger",
          rememberKey: "noyau:skip-confirm-delete-agent",
        },
      );
      if (!confirmed) return;
      await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
      window.dispatchEvent(new Event("noyau:archives"));
      setSessions((items) => items.filter((item) => item.id !== session.id));
      if (activeId === session.id) setActiveId(null);
      await refresh();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  async function moduleRequest(path, options) {
    try {
      const result = await api(path, options);
      await refresh();
      return result;
    } catch (error) {
      noyauAlert(error.message);
      return null;
    }
  }

  const installModule = (id) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/install`, { method: "POST" });
  const setModuleEnvironment = (id, environment) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/environment`, { method: "PATCH", body: JSON.stringify({ environment }) });
  const removeModule = (id) => moduleRequest(`/api/modules/${encodeURIComponent(id)}`, { method: "DELETE" });
  const toggleModule = (id, enabled) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/toggle`, { method: "PATCH", body: JSON.stringify({ enabled }) });
  const runModuleAction = (id, actionId, body = {}) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}${body.stop ? "/stop" : ""}`, { method: "POST", body: JSON.stringify(body) });
  const saveModuleSchedule = (id, scheduleId, time) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/schedules/${encodeURIComponent(scheduleId)}`, { method: "PATCH", body: JSON.stringify({ time }) });
  const buildModule = (id, platform = "android") => moduleRequest(`/api/modules/${encodeURIComponent(id)}/builds`, { method: "POST", body: JSON.stringify({ platform }) });
  const refreshModuleBuilds = (id) => moduleRequest(`/api/modules/${encodeURIComponent(id)}/builds/refresh`, { method: "POST" });
  async function reorderProjects(ids, persist = true) {
    const byId = new Map(projects.map((project) => [project.id, project]));
    setProjects(ids.map((id) => byId.get(id)).filter(Boolean));
    if (!persist) return;
    try {
      const result = await api("/api/projects/order", { method: "PATCH", body: JSON.stringify({ ids }) });
      setProjects(result.projects || []);
    } catch (error) {
      await refresh();
      noyauAlert(error.message);
    }
  }

  return (
    <div className={`app-shell ${isNative ? "native-app" : ""} ${TOUCH_MODE ? "touch-shell" : ""} ${offlineMode ? "offline-mode" : ""}${sidebarFolded && !active && !TOUCH_MODE ? " sidebar-folded" : ""}`}>
      <NativeDownloads api={api} />
      <DialogHost />
      {STORE_APP && <NativeAppPrompts active={Boolean(auth) && !offlineMode && !nativeDemoActive()} calm={view === "dashboard" && !active} liveUiNeedsApp={liveUiNeedsApp} />}
      {isNative && nativeDemoActive() && <NativeDemoBar />}
      {!isNative && STATIC_DEMO && (
        <aside className="native-demo-bar" role="note" aria-label={tr("Mode démo")}>
          <b>{tr("Démo")}</b>
          <span>{tr("Données fictives")}</span>
          <button type="button" onClick={() => { const l = currentLanguage(); location.assign(l === "fr" ? "/fr/" : l === "es" ? "/es/" : l === "de" ? "/de/" : "/"); }}>{tr("Retour sur getnoyau.com")}</button>
        </aside>
      )}
      {teamLaunch && <TeamLaunchDialog engineStatus={(id) => engineCardStatus(id, assistants, quotas)} renderProjectIcon={(project) => <ProjectIcon project={project} small />} project={projects.find((item) => item.id === teamLaunch.projectId) || null} projects={projects} api={api} onClose={() => setTeamLaunch(null)} onCreated={() => refresh?.()} />}
      {workflowsOpen && <WorkflowsModal api={api} onClose={() => setWorkflowsOpen(false)} />}
      {serverLost && !updateReady && <button type="button" className="update-ready server-lost" onClick={async () => { await purgeClient(); location.reload(); }} title={tr("Si l'adresse ou le certificat de Noyau a changé, le navigateur l'indiquera après le rechargement.")}><AppIcon name="refresh" size={14}/><span>{tr("Serveur injoignable depuis cette page")}</span><b>{tr("Recharger")}</b></button>}
      {updateReady && <button type="button" className="update-ready" onClick={() => { forceUpdateRef.current = true; updateCheckRef.current(); }} title={tr("Elle s’appliquera seule quand l’onglet sera en arrière-plan.")}><AppIcon name="refresh" size={14}/><span>{tr("Nouvelle version prête")}</span><b>{tr("Recharger")}</b></button>}
      {!offlineMode && <NotificationToasts api={api} />}
      {!offlineMode && auth && <UpdateAvailabilityWatch admin={isAdminProfile(profiles.find((item) => item.id === profileId))} profileId={profileId} />}
      {!offlineMode && <ShareHost api={api} sessions={orderedSessions} projects={projects} recent={lastInteractedMap} draftStore={conversationDrafts} renderAgentIcon={(agent) => <AgentIcon autonomous={agent.autonomous} assistant={agent.assistant} logoUrl={projects.find((project) => project.id === agent.projectId)?.logoUrl || agent.logoUrl} small />} onOpenAgent={(id) => { registerAgentInteraction(id); openAgentSession(id); }} />}
      {!offlineMode && <CommandPalette api={api} activeSessionId={activeId} isAdmin={isAdminProfile(profiles.find((item) => item.id === profileId))} sessions={orderedSessions} projects={projects} renderProjectIcon={(project) => <ProjectIcon project={project} small />} onOpenAgent={(id) => { registerAgentInteraction(id); openAgentSession(id); }} onOpenProject={(id) => { setActiveId(null); setSelectedProjectId(id); setView("projects"); }} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); }} onCreate={(kind) => createFrom(kind, view === "projects" ? selectedProjectId : null)} />}
      <a className="skip-link" href="#main-content">{tr("Aller au contenu")}</a>
      {TOUCH_MODE && !offlineMode && <TouchSystemBar sessions={orderedSessions} onHome={() => { setActiveId(null); setView("dashboard"); }} onNew={() => setModal(true)} />}
      {!offlineMode && <Sidebar sessions={orderedSessions} projects={projects} activeId={activeId} view={view} onOpen={openAgentSession} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); setMenu(false); }} onOpenMap={openProjectMap} onNew={() => setModal(true)} onLogout={logout} folded={sidebarFolded && !active && !TOUCH_MODE} onToggleFold={!active && !TOUCH_MODE ? toggleSidebarFold : undefined} open={menu} onClose={() => setMenu(false)} profiles={profiles} profileId={profileId} todoUnread={todoUnread} shareCount={view === "shared" ? Math.max(shareCount, 1) : shareCount} sortMode={agentSortMode} onCycleSort={cycleAgentSort} lastInteractedMap={lastInteractedMap} />}
      {menu && !offlineMode && <button className="menu-backdrop" onClick={() => setMenu(false)} aria-label={tr("Fermer menu")} />}
      <main id="main-content" tabIndex={-1} className="content">
        {offlineMode && (view === "offline-home"
          ? <OfflineHome {...offlineHomeProps()} />
          : <OfflineBar title={isPluginView(view) ? pluginViewTitle(view, pluginContributions.plugins).title : { todos: tr("Tâches"), notes: tr("Notes"), settings: tr("Réglages") }[view] || ""} reconnect={reconnect} onHome={() => setView("offline-home")} onRetry={tryReconnect} />)}
        {!offlineMode && isAdminProfile(profiles.find((item) => item.id === profileId)) && <ReinstallBanner api={api} />}
        {power?.sleeping && (
          <aside className="power-sleeping-banner" role="alert">
            <span> <strong>{tr("Mode basse consommation actif")}</strong> ({power.pausedContainers?.length || 0}{" "}{tr("conteneurs Docker gelés pour rafraîchir le PC)")}</span>
            <button onClick={togglePower} className="power-wake-btn">{tr("Sortir de veille")}</button>
          </aside>
        )}
        <ViewBoundary viewKey={`${view}:${activeId || ""}`}>
        {!active ? (
          <>
            {(view === "dashboard" || (view === "offline-home" && !offlineMode)) && (setupCompleted !== null ? <><Header title={tr("Accueil")} subtitle={tr("Vue générale")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><Dashboard primaryProfile={Boolean(profiles.find((item) => item.id === profileId)?.primary)} assistants={assistants} widgets={homeWidgets} usageRequest={usageRequest} onUsageHandled={usageHandled} sessions={orderedSessions} projects={projects} profileName={profiles.find((profile) => profile.id === profileId)?.name} onProject={(id) => { setSelectedProjectId(id); setView("projects"); }} onView={setView} quotas={quotas} onSessionsChanged={refresh} onRefreshQuotas={refreshQuotas} onOpen={openAgentSession} onNew={() => setModal(true)} onCreate={(kind) => createFrom(kind)} onEdit={setEditingId} onFavorite={toggleFavorite} onArchive={archiveAgent} voice={voice} onVoice={toggleVoice} muted={muted} onMuted={toggleMuted} onProjects={() => setView("projects")} power={power} onTogglePower={togglePower} powerBusy={powerBusy} sortMode={agentSortMode} onSetSortMode={changeAgentSortMode} profileId={profileId} lastInteractedMap={lastInteractedMap} /></> : <><Header title={tr("Accueil")} subtitle={tr("Vue générale")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><LazyViewLoading /></>)}
            {view === "projects" && <><Header title={selectedProjectId ? projects.find((item) => item.id === selectedProjectId)?.name || tr("Projet") : tr("Projets")} subtitle={tr("Agents et modules")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind, selectedProjectId)} /><ProjectsView onNewAgent={(projectId) => { setNewAgentProject(projectId || null); setModal(true); }} projects={projects} selectedProjectId={selectedProjectId} onShowAllProjects={() => setSelectedProjectId(null)} onSelectProject={setSelectedProjectId} sessions={orderedSessions} modules={modules} moduleProposals={moduleProposals} onModuleEnvironment={setModuleEnvironment} onModuleRemove={removeModule} onOpenAgent={openAgentSession} onNew={() => setProjectModalId("new")} onEdit={setProjectModalId} onDelete={deleteProject} onInstallModule={installModule} onModuleToggle={toggleModule} onModuleAction={runModuleAction} onModuleSchedule={saveModuleSchedule} onModuleBuild={buildModule} onModuleBuildRefresh={refreshModuleBuilds} onOpenTodos={() => setView("todos")} onOpenMap={openProjectMap} onReorder={reorderProjects} onRefresh={refresh} profileId={profileId} /></>}
            {view === "map" && <><Header title={tr("Carte")} subtitle={tr("{0} · qui tourne, qui parle à qui", projects.find((project) => project.id === mapProjectId)?.name || tr("Projet"))} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><AgentMapView sessions={orderedSessions} initialMode={mapMode} initialScope={mapScope} focus={mapFocus} projects={projects} projectId={mapProjectId} onProjectChange={setMapProjectId} api={api} onOpenAgent={openAgentSession} /></React.Suspense></>}
            {view === "shared" && <><Header title={tr("Partages")} subtitle={tr("Avec moi et par moi")} onMenu={() => setMenu(true)} /><React.Suspense fallback={null}><SharedView api={api} profileId={profileId} onOpenNotes={() => setView("notes")} onCountChange={setShareCount}
              onOpenProject={(id) => { setSelectedProjectId(id); setView("projects"); }}
              onOpenTodoFolder={(id) => { try { localStorage.setItem(profileCacheKey("todo-folder"), id); } catch {} setView("todos"); }}
              renderFiles={(project) => <ProjectFilesSection project={project} agents={[]} onOpenAgent={openAgentSession} startOpen />} /></React.Suspense></>}
            {view === "notes" && <><Header title={tr("Notes")} subtitle={tr("Carnets et notes partagées")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><NotesView api={api} sessions={orderedSessions} projects={projects} onOpenSession={openAgentSession} profileId={profileId} /></React.Suspense></>}
            {isPluginView(view) && <>{!offlineMode && <Header {...pluginViewTitle(view, pluginContributions.plugins)} onMenu={() => setMenu(true)} />}<PluginView view={view} api={api} onView={setView} /></>}
            {view === "todos" && <>{!offlineMode && <Header title={tr("Tâches")} subtitle={tr("Fichier Markdown")} onMenu={() => setMenu(true)} />}<TodosView projects={projects} onView={setView} onProjectsChanged={refresh} onOpenAgent={async (id) => { await refresh(); openAgentSession(id); }} /></>}
            {view === "playbooks" && <><Header title={tr("Playbooks")} subtitle={tr("Des objectifs complets, étape par étape")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind, playbooksProject)} /><React.Suspense fallback={<LazyViewLoading />}><PlaybooksView api={api} projects={projects} initialProjectId={playbooksProject} focus={playbookFocus} /></React.Suspense></>}
            {view === "skills" && <><Header title={tr("Skills")} subtitle={tr("Globaux, moteurs, comptes et projets")} onMenu={() => setMenu(true)} onBack={() => window.dispatchEvent(new Event("noyau:skills-exit"))} backLabel={skillsBackLabel} /><React.Suspense fallback={null}><SkillsManagerView api={api} initialScope={skillsInitialScope} initialSkill={skillsInitialSkill} onExit={leaveSkills} exitLabel={skillsBackLabel} renderScopeIcon={(scope) => {
              if (scope.kind === "project") return <ProjectIcon project={projects.find((p) => `project:${p.id}` === scope.id) || { name: scope.label }} small />;
              if (scope.kind !== "agent") return null;
              const agent = orderedSessions.find((item) => `agent:${item.agentId || item.id}` === scope.id);
              return <AgentIcon assistant={agent?.assistant || scope.assistant || "claude"} logoUrl={agent?.logoUrl || projects.find((p) => p.id === scope.projectId)?.logoUrl} small />;
            }} /></React.Suspense></>}
            {view === "setup" && <><Header title={tr("Assistant d'installation")} subtitle={tr("Prise en main")} onMenu={() => setMenu(true)} /><React.Suspense fallback={null}><SetupGuide key={setupStep || "start"} api={api} initialStep={setupStep} projects={projects} sessions={orderedSessions} onClose={() => { setSetupCompleted(true); try { localStorage.setItem(SETUP_DONE_KEY, "1"); } catch {} setSetupStep(null); setView("dashboard"); }} createdProjectId={createdProjectId} onNewProject={() => setProjectModalId("new")} onNewAgent={(projectId) => { setNewAgentProject(projectId || null); setModal(true); }} onOpenAdmin={(section) => { openAdminSection(section); setView("admin"); }} /></React.Suspense></>}
            {view === "admin" && <><Header title={tr("Administration")} subtitle={tr("Cette installation")} onMenu={() => setMenu(true)} /><div className="page settings-page admin-page"><React.Suspense fallback={<LazyViewLoading />}><AdminPanel api={api} profile={profiles.find((item) => item.id === profileId)} profileId={profileId} sessions={orderedSessions} quotas={quotas} onProfilesChanged={refreshProfiles} onView={setView} onUsage={() => { setActiveId(null); setView("dashboard"); setUsageRequest((value) => value + 1); }} /></React.Suspense></div></>}
            {view === "settings" && <><Header title={tr("Réglages")} onMenu={() => setMenu(true)} /><SettingsView projects={projects} sessions={orderedSessions} notificationInfo={notificationInfo} voice={voice} onVoice={toggleVoice} muted={muted} onMuted={toggleMuted} permission={permission} onNotifications={enableNotifications} onRefresh={reloadLatest} onView={setView} profiles={profiles} profileId={profileId} onProfilesChanged={refreshProfiles} onUsage={() => { setActiveId(null); setView("dashboard"); setUsageRequest((value) => value + 1); }} onAccountDeleted={() => { if (nativeDemoActive()) stopNativeDemo(); else void logout().catch(() => setAuth(false)); }} /></>}
          </>
        ) : (
          <TerminalView session={active} sessions={orderedSessions} projects={projects} onOpenMap={openProjectMap} draftStore={conversationDrafts} onSwitchAgent={(id) => { registerAgentInteraction(id); openAgentSession(id); }} quotas={quotas} assistants={assistants} voice={voice} onVoice={(next) => setVoice((current) => ({ ...current, ...next }))} onBack={() => setActiveId(null)} onKilled={() => { setActiveId(null); refresh(); }} onMigrated={(id) => { registerAgentInteraction(id); openAgentSession(id); refresh(); }} onRefresh={refresh} onEdit={() => setEditingId(active.id)} onInteract={() => registerAgentInteraction(active.id)} />
        )}
        </ViewBoundary>
      </main>
      {modal && <NewSessionModal initialProjectId={newAgentProject} scratch={modal === "scratch"} projects={projects} sessions={orderedSessions} assistants={assistants} quotas={quotas} onClose={() => { setModal(false); setNewAgentProject(null); }} onCreated={(session, meta) => { if (meta?.background) { refresh(); return; } setModal(false); setNewAgentProject(null); registerAgentInteraction(session.id); openAgentSession(session.id); refresh(); }} />}
      {editingSession && <EditSessionModal session={editingSession} projects={projects} onClose={() => setEditingId(null)} onSaved={(next, meta) => { setEditingId(null); if (meta?.switched && next?.id) { if (activeId === editingSession.id) openAgentSession(next.id); } refresh(); }} />}
      {!offlineMode && <WorkspaceNavigation isAdmin={isAdminProfile(profiles.find((item) => item.id === profileId))} interactions={lastInteractedMap} projects={projects} sessions={orderedSessions} activeId={activeId} lastAgentId={lastAgentId} view={view} projectId={selectedProjectId} onCloseProject={() => setSelectedProjectId(null)} onCloseThread={() => setActiveId(null)} onNewAgent={() => setModal(true)} onLogout={logout} onProject={(id) => { setActiveId(null); setSelectedProjectId(id); setView("projects"); setMenu(false); }} projectIcon={(project) => <ProjectIcon project={project} small />} agentIcon={(agent) => <AgentIcon autonomous={agent.autonomous} assistant={agent.assistant} logoUrl={projects.find((project) => project.id === agent.projectId)?.logoUrl || agent.logoUrl} small />} onAgent={(id) => { registerAgentInteraction(id); openAgentSession(id); }} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); setMenu(false); }} />}
      <CloseAgentHost />
      {!offlineMode && <GuideHost api={api} setupCompleted={setupCompleted} view={view} projects={projects} sessions={orderedSessions} prepare={guidePrepare} onAction={guideAction} />}
      {!offlineMode && <ThreadsHost api={api} sessions={orderedSessions} projects={projects} interactions={lastInteractedMap} onPatch={(id, changes) => setSessions((items) => items.map((item) => item.id === id ? { ...item, ...changes } : item))} onRefresh={refresh} onArchive={archiveAgent} onDelete={deleteAgent} onNewScratch={() => { setNewAgentProject(null); setModal("scratch"); }} />}
      <VoiceOverlay voice={voice} feed={voiceFeed} sessions={orderedSessions} onVoice={toggleVoice} onOpenAgent={(id) => { openAgentSession(id); setMenu(false); }} />
      {newTask && <NewTaskDialog api={api} projects={projects} initialProjectId={newTask.projectId} onClose={() => setNewTask(null)} onCreated={(todo) => { setNewTask(null); if (todo?.id) window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: todo.id } })); else { setActiveId(null); setView("todos"); } }} />}
      {projectModalId && <ProjectModal project={editingProject} onOpenGitSettings={() => { setProjectModalId(null); openSettingsSection("depots"); setView("settings"); }} onClose={() => { setProjectModalId(null); refresh(); }} onSaved={(saved) => { if (!editingProject && saved?.id) setCreatedProjectId(saved.id); setProjectModalId(null); refresh(); }} />}
    </div>
  );
}

class RootBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { reportClientError(error, { boundary: "root", componentStack: info?.componentStack, version: RUNNING_VERSION }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="login-shell nyauth">
        <div className="nyauth-stage">
          <div className="nyauth-brand"><Mark /><span>{tr("Noyau")}</span></div>
          <section className="login-card nyauth-card">
            <h1>{tr("L'interface a rencontré une erreur.")}</h1>
            <p className="nyauth-lead">{String(this.state.error?.message || this.state.error)}</p>
            <div className="ny-boundary-actions">
              <button type="button" className="ghost" onClick={() => this.setState({ error: null })}>{tr("Réessayer")}</button>
              {isNative && <button type="button" className="ghost" onClick={() => { this.setState({ error: null }); window.dispatchEvent(new Event("noyau:configure-native")); }}>{tr("Réglages de connexion")}</button>}
              <button type="button" className="primary" onClick={() => location.reload()}>{tr("Recharger")}</button>
            </div>
          </section>
        </div>
      </main>
    );
  }
}

window.__noyauMounted = true;
listenDesktopNavigation();
installOverlayLayers();
// The demo intercepts /api before the first render; without ?demo the promise is already settled.
const renderApp = () => demoReady.finally(() => createRoot(document.getElementById("root")).render(<><RootBoundary><BiometricBoundary><App /></BiometricBoundary></RootBoundary><BootCurtain /></>));
if (isNative) {
  const identity = { storage: localStorage, preferences: Preferences };
  const save = () => { saveIdentity(identity); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") save(); });
  CapacitorApp.addListener("pause", save).catch(() => {});
  installSecureStorage({ native: true, plugin: registerPlugin("NoyauSecureStore") }).catch(() => false)
    .then(() => restoreIdentity(identity)).finally(() => { renderApp(); setInterval(save, 30_000); });
} else { forgetWebSessionToken(localStorage, false); startBootSessions(); renderApp(); }
preloadAgentViewWhenIdle();
{
  // A window in the background keeps its ambient backdrop still instead of repainting it every frame.
  const syncFocus = () => document.documentElement.classList.toggle("app-unfocused", document.hidden || !document.hasFocus());
  window.addEventListener("focus", syncFocus);
  window.addEventListener("blur", syncFocus);
  document.addEventListener("visibilitychange", syncFocus);
  syncFocus();
}

// Shared with the views in src/views/, which load on demand.
export {
  activeProfileId,
  AgentIcon,
  api,
  applyTheme,
  assistantMeta,
  cachedAt,
  cachedView,
  closeAgent,
  CommentAvatar,
  CONFIRM_KEY,
  confirmAction,
  engineOffered,
  formatCommentDate,
  getPasswordFeedback,
  getTodoAssignee,
  isCommentByAgent,
  LANGUAGE_OPTIONS,
  LazyViewLoading,
  nativeOffline,
  OSK_KEY,
  oskMode,
  PHYSICAL_KEY,
  profileCacheKey,
  ProjectFilesSection,
  ProjectIcon,
  ProjectImage,
  providerQuota,
  renderTeamGroups,
  ShareDialog,
  storeView,
  THEMES,
  TodoDetailOverlay,
  TOUCH_MODE,
  ViewBoundary,
  viewCache,
  voiceCapture,
  wantsOnScreenKeyboard,
};
