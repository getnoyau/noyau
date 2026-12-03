// SPDX-License-Identifier: AGPL-3.0-only
import { quotaFallbacks } from "./quota-fallback.js";
import "./demo/install.js";
import { saveBlob } from "./project-file-utils.js";
import { friendlyNetworkError, isNetworkFailure, wait } from "./network-error.js";
import { friendlyError } from "./admin/friendly-error.js";
import { refreshUpdateAvailability, setUpdateAvailability, useUpdateAvailability } from "./admin/update-store.js";
import { authError, connectionState, displayAddress } from "./auth-errors.js";
import { QuotaBoard, useCodexAccountRows } from "./quota-board.jsx";
import { ModuleTracker } from "./module-tracker.jsx";
import { normalizeProjectLayout, setTabShown, tabModuleId, tabShown } from "../shared/project-layout.js";
import { projectFolder } from "../shared/project-folder.js";
import { ModuleTabToggle, ProjectLayoutEditor } from "./project-layout-editor.jsx";
import { todoDropChange } from "../shared/todo-drop.js";
import { claudeAccountView, visibleClaudeAccounts, currentClaudeAccountOption, sameClaudeAccountAs } from "./claude-account-view.js";
import { AssigneeOptions, assigneeClass, assigneeInitials, hasAssigneeChoices, assigneeName, primaryAssigneeId, profileAvatarUrl, resolveAssignee, setAssigneeProfiles } from "./assignees.jsx";
import { AvatarEditor, AvatarFace } from "./user-avatar.jsx";
import { groupProjectModules, projectStats } from "../shared/project-modules.js";
import "./projects-workspace.css";
import { TodoCardMenu } from "./todo-card-menu.jsx";
import { TaskKeyPill, TaskLinkPills, TaskProposal, TaskSettingsPanel } from "./task-links.jsx";
import { countedTodoUnread, totalTodoUnread } from "../shared/todo-unread.js";
import { hapticTick } from "./mobile/haptics.js";
import { groupByTeam } from "../shared/agent-teams.js";
import { FileTypeIcon } from "./file-type-icon.jsx";
import { TodoCommandMenu } from "./todo-command-menu.jsx";
import { cachedProjectImage, readProjectThumb } from "./project-image-cache.js";
import { registerNativeOfflineShell } from "./native-offline-shell.js";
import { clearNativeLiveWidget, syncNativeLiveWidget } from "./native-live-widget.js";
import { version as RUNNING_VERSION } from "../package.json";
import { clientUpdateDecision, editingDraft, reloadNow } from "./client-version.js";
import { homeReturnUrl, runningBundledShell, shouldReturnHome } from "./native-home-return.js";
import { shareStructure } from "./structural-share.js";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Preferences } from "@capacitor/preferences";
import { App as CapacitorApp } from "@capacitor/app";
import { restoreIdentity, saveIdentity } from "./native-identity.js";
// xterm and the conversation view load when an agent opens, or at idle after the first paint.
let Terminal = null;
let FitAddon = null;
let AgentConversation = null;
let agentViewLoading = null;
function loadAgentView() {
  agentViewLoading ??= Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("./agent-conversation.jsx")]).then(([xterm, fit, conversation]) => {
    Terminal = xterm.Terminal;
    FitAddon = fit.FitAddon;
    AgentConversation = conversation.AgentConversation;
  }, (error) => { agentViewLoading = null; throw error; });
  return agentViewLoading;
}
// Not before the agent list has arrived: on a slow link these 170 KB would delay it.
let markAgentListLoaded = () => {};
const agentListLoaded = new Promise((resolve) => { markAgentListLoaded = resolve; });
function preloadAgentViewWhenIdle() {
  const start = () => { loadAgentView().catch(() => {}); };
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
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import "./theme-castle.css";
import "./design/theme-neutral.css";
import "./design/theme-light.css";
import "./design/themes.css";
import "./design/tokens.css";
import "./appearance.css";
import "./sharing.css";
import "./auth-screens.css";
import { MySessions } from "./my-sessions.jsx";
import { applyAppearance, currentAppearance } from "./appearance.js";
import AppearanceSettings from "./appearance-settings.jsx";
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
import { ThreadSettingsPanel } from "./threads/thread-settings.jsx";
import { ThreadMenu } from "./threads/thread-menu.jsx";
import { RemoteAccessDialog, directEditorUri } from "./remote-access.jsx";
import { PageHeader } from "./shell/page-header.jsx";
import { SettingsLayout, SettingsSection, SettingsIcon, SETTINGS_SAVED_EVENT, announceSettingsSaved, openSettingsSection, openAdminSection } from "./shell/settings-sections.jsx";
import { MenuSelect } from "./shell/menu-select.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import { AlertSoundSettings } from "./alert-sound-settings.jsx";
import { shouldCopyTerminal } from "./terminal-shortcuts.js";
import { Clipboard } from "@capacitor/clipboard";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { installSecureStorage } from "./secure-storage.js";
import { createTapGuard } from "./tap-guard.js";
import { todoRef } from "./todo-refs.js";
import { CreateFileModal } from "./create-file-modal.jsx";
import { AutonomousBadge } from "./autonomous-badge.jsx";
import { AutonomyFields, autonomyFormFrom, autonomyPayload, emptyAutonomyForm, RestrictionFields, saveAgentControls } from "./mission-form.jsx";
import { createConversationDraftStore } from "./conversation-drafts.js";
import { WorkspaceNavigation } from "./workspace-navigation.jsx";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { SwipeRow } from "./mobile/swipe-row.jsx";
import { MobileDashboard } from "./mobile-dashboard.jsx";
import { quotaTone } from "./quota-tone.js";
import { QuotaStatsDialog } from "./quota-stats.jsx";
import { UsageDialog } from "./usage.jsx";
import { formatKb, StorageDetails } from "./storage-details.jsx";
import { StorageMaintenanceSettings } from "./storage-maintenance.jsx";
import "./mobile-workspace.css";
import "./design/todo-phone.css";
import { AppIcon } from "./app-icon.jsx";
import { NewMenuButton, NewTaskDialog } from "./new-menu.jsx";
import { requestCreate } from "./create-intents.js";
import { Mark } from "./noyau-mark.jsx";
import { EngineMark, EngineTile } from "./engine-mark.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { stripTerminalReplies } from "./terminal-replies.js";
import { CommandPalette, InboxButton, ProjectInbox, ProjectInboxList, useProjectInbox, isInboxHidden, setInboxHidden } from "./command-palette.jsx";
import { GuideHost, OnboardingChecklist, openHelp, useOnboarding } from "./guide/help-center.jsx";
import { startTour } from "./guide/tour.jsx";
import { NotificationBell, NotificationToasts, setPushState } from "./notification-center.jsx";
import { TerminalAgentSwitcher, agentsInSameProject } from "./terminal-agent-switcher.jsx";
import { readNativeClipboard } from "./native-clipboard.js";
import { writeClipboard } from "./copy-text.js";
import { ClaudeAccountsSettings, EngineSettings, EngineUpdateBar } from "./engine-controls.jsx";
import { PermissionModeField } from "./permission-modes.jsx";
import { permissionModeOf, validPermissionMode } from "../shared/permission-modes.js";
import { CodexAccountsSettings } from "./codex-accounts.jsx";
import { EngineAccountsSettings } from "./engine-accounts.jsx";
import { SubscriptionsSettings } from "./subscriptions-settings.jsx";
import { MemberClaudeAccount } from "./claude-sign-in.jsx";
import { NativeSessionsImport } from "./native-sessions.jsx";
import { COMMAND_ASSISTANTS, CustomCommandFields, EngineProvidersSettings, GENERIC_ASSISTANT_META, MoreEnginesChoice, useEngineRegistry, yoloFlagFor } from "./engine-providers.jsx";
import { ProjectChat, ProjectTeams, TeamLaunchDialog } from "./project-chat.jsx";
const GitPanel = React.lazy(() => import("./git-panel.jsx").then((module) => ({ default: module.GitPanel })));
import { BrowserPreviewPanel } from "./browser-preview-panel.jsx";
import { WorkflowsModal } from "./workflows-panel.jsx";
import { DialogHost, noyauConfirm, noyauPrompt, noyauAlert } from "./dialog-host.jsx";
import { installOverlayLayers } from "./overlay-layers.js";
import { useDismiss, useEscape } from "./use-dismiss.js";
import { PrChips } from "./pr-chips.jsx";
import { ProjectSetupPanel } from "./project-setup-panel.jsx";
const ProjectFiles = React.lazy(() => import("./project-files/project-files.jsx").then((module) => ({ default: module.ProjectFiles })));
import AgentMemory, { MemoryWarning, useMemoryUsage } from "./agent-memory.jsx";
import { PasskeyLoginButton, PasskeyOffer, shouldOfferPasskey } from "./passkeys/passkey-ui.jsx";
import { desktopAgentAlert, desktopBadge, listenDesktopNavigation } from "./desktop-bridge.js";
import { forgetWebSessionToken, rememberSessionToken, sessionToken } from "./session-token.js";
import { requestWeatherLocation, silentWeatherPosition } from "./weather-location.js";
import { isNative, nativeServer, nativeSocketUrl, openAppSocket, openTerminalSocket, enableNativePush, enableNativeLocalAlerts, enableNativeBackgroundAlerts, upgradeNativeBackgroundAlerts, nativeLocalAlertsEnabled, scheduleNativeAgentAlert, forgetNativeSession, nativeNetworkStatus, shareNativeProjectFile, openWireGuard, openRetailer } from "./native-mobile.js";
import { loadBundledHome, networkLabel } from "./native-connection.js";
import { readProjectFile } from "./project-file-transport.js";
import { ProjectFilePreviewModal, formatFileBytes, getFileCategory, downloadProjectFile } from "./project-file-preview.jsx";
import { collectAgentAlerts, createAlertMemory, pickAlertSound, playAlertSound, setSoundMuted, soundKindEnabled, soundMuted, sounds } from "./agent-sounds.js";
import { readNativeNavigation, saveNativeNavigation, clearNativeNavigation } from "./native-navigation-state.js";
import { NativeDownloads, NativeServerSetup, MobileApplicationSettings } from "./mobile-setup.jsx";
import { NativeAppPrompts, NativeAppSettings } from "./native-app-prompts.jsx";
import { NOYAU_HOME_APP, NoyauHomeSettings } from "./noyau-home-finder.jsx";
import { OPEN_NOYAU_HOME_EVENT, openNoyauHome } from "./noyau-home-offer.js";
import { nativeLiveUi } from "./live-ui.js";
import { NATIVE_PROFILE } from "./native-profile.js";
import { STORE_APP } from "./native-app-store.js";
import { STORE_BUILD, nativeDemoActive, stopNativeDemo } from "./native-store.js";
import { DeleteAccount, ExportAccount } from "./delete-account.jsx";
import { demoRequested, STATIC_DEMO } from "./demo/demo-mode.js";
import { NativeDemoBar } from "./mobile/native-demo-bar.jsx";
import { BiometricBoundary, BiometricSettings } from "./native-biometric.jsx";
import { disableBiometric, biometricStatus, enableBiometric } from "./native-biometric.js";
import { biometricSensor, describeBiometricError } from "./biometric-errors.js";
import { canQueueOffline } from "./offline-policy.js";
import { createOfflineClient } from "./offline/offline-client.js";
import { loginNavigation } from "./login-navigation.js";
import { calendarSnapshot, sameSnapshotScope } from "./offline-snapshots.js";
import { OfflineConnect, OfflineHome, OfflineBar } from "./offline/offline-home.jsx";
import { SyncStatus, setSyncClient } from "./offline/sync-status.jsx";
import { calendarSummary, groceriesStorageKey, groceriesSummary, latestSync, notesSnapshot, pendingChanges, todosSummary } from "./offline/offline-data.js";
import { tr, trPlural, LANGUAGES, currentLanguage, setLanguage, LOCALE, trCount } from "./i18n.js";
// Les quatre langues sous leur nom natif, comme le sélecteur du site.
const LANGUAGE_OPTIONS = LANGUAGES.map((language) => ({ value: language.id, label: language.label, lang: language.id }));
import { useModules, setModules, setModules as setFeatureModules, moduleEnabled, viewModule, setAllowedWidgets, useAllowedWidgets } from "./app-modules.js";
import { effectiveHomeWidgets, HOME_WIDGETS } from "../shared/home-widgets.js";
// Vues lourdes chargees a la demande: le bundle initial reste leger.
const NotesView = React.lazy(() => import("./notes.jsx").then((module) => ({ default: module.NotesView })));
const ChannelChat = React.lazy(() => import("./channel-chat.jsx"));
const AdminPanel = React.lazy(() => import("./admin/admin-panel.jsx"));
const AgentMapView = React.lazy(() => import("./agent-map.jsx"));
const ProjectTracking = React.lazy(() => import("./project-tracking.jsx"));
// Listes de fichiers deja chargees, par projet: revenir sur la section n'attend plus le serveur.
const projectFilesMemo = new Map();
const GroceriesView = React.lazy(() => import("./groceries.jsx"));
const VaultView = React.lazy(() => import("./vault-view.jsx"));
const AiWorkersSettings = React.lazy(() => import("./ai-workers-settings.jsx"));
const ApiAccessSettings = React.lazy(() => import("./api-access-settings.jsx"));
const GatewaySettings = React.lazy(() => import("./gateway-settings.jsx"));
import { NoyauLoader, NoyauLoading } from "./noyau-loader.jsx";
import { ShareHost } from "./share-host.jsx";
import { configurePluginViews, isPluginView, PluginCatalog, PluginView, pluginViewTitle, refreshPluginContributions, usePluginContributions } from "./plugin-views.jsx";
import { lazyList } from "./lazy-mount.jsx";
import { Modal, ModalButton, useDirty } from "./ui/modal.jsx";
const ServerSettings = React.lazy(() => import("./server-settings.jsx"));
const ExposurePanel = React.lazy(() => import("./exposure-panel.jsx"));
const ConnectPhone = React.lazy(() => import("./connect-phone.jsx"));
const ShareDialog = React.lazy(() => import("./share-dialog.jsx"));
const SharedView = React.lazy(() => import("./shared-view.jsx"));
const RunnersSettings = React.lazy(() => import("./runners-settings.jsx"));
const GitAccountsSettings = React.lazy(() => import("./git-accounts.jsx"));
const RepoPicker = React.lazy(() => import("./git-accounts.jsx").then((module) => ({ default: module.RepoPicker })));
const AutomationsSettings = React.lazy(() => import("./automations-settings.jsx"));
const SkillsManagerView = React.lazy(() => import("./skills-manager.jsx"));
const PlaybooksView = React.lazy(() => import("./playbooks-view.jsx"));
const SetupGuide = React.lazy(() => import("./setup-guide.jsx"));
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

const ROOT_FOLDER = "root";
const DEFAULT_COLUMNS = [
  { id: "todo", name: tr("À faire"), kind: "todo" },
  { id: "review", name: tr("À tester / valider"), kind: "review" },
  { id: "done", name: tr("Terminé"), kind: "done" },
];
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

// theme : thème choisi par le profil ; appearance (src/appearance.js) peut afficher le clair quand l'appareil l'est.
const THEME_CHOICES = Object.entries(THEMES).map(([id, item]) => ({ id, label: item.label }));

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

function terminalTheme() {
  return (THEMES[document.documentElement.dataset.theme] || THEMES.noyau).terminal;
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

// Modification faite hors ligne : écrite tout de suite (pas de délai de 15 s) et sans avancer l'heure de dernière synchro.
function storeLocalView(key, value) {
  const scopedKey = profileCacheKey(key);
  viewCache.set(scopedKey, value);
  try { localStorage.setItem(`noyau-cache-${scopedKey}`, JSON.stringify({ value, at: cachedAt(key) || null })); } catch { /* stockage optionnel */ }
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
  legacyCalendar: () => cachedView("calendar"),
  tr,
});
if (typeof window !== "undefined") {
  offline.start();
  // The demo has no server to sync with: a slow mocked reply must not show "Offline".
  const demoStatus = () => { const status = offline.status(); return status.state === "offline" ? { ...status, online: true, state: "synced" } : status; };
  setSyncClient(demoRequested() ? { ...offline, status: demoStatus } : offline);
  // Tâches rejouées (calendrier compris) : les écrans ouverts relisent la vérité du serveur.
  window.addEventListener("noyau:offline-synced", (event) => { const touched = event.detail?.collections || []; if (touched.includes("todos") || touched.includes("calendar")) window.dispatchEvent(new Event("noyau:todos-refresh")); });
}

configurePluginViews((path, options) => api(path, options), offline);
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

function useCountdown() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setTimeout(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds];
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
    <main className={`login-shell nyauth${visible && visible < 600 ? " nyauth-tight" : ""}`} aria-busy={busy || undefined} style={visible ? { "--nyauth-visible": `${Math.round(visible)}px` } : undefined}>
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

function formatTokens(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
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

function euro(value) {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function shiftIsoDate(days, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return localIsoDate(date);
}

function operationDate(item) {
  const actual = item.date.split("-").reverse().join("/");
  return item.bookingDate ? tr("{0} · comptabilisé {1}", actual, item.bookingDate.split("-").reverse().join("/")) : actual;
}

function merchantKey(value) {
  const cleaned = String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(cb|carte|paiement|paiment|par|achat|achats|virement|vir|prlv|prelevement|facture|du|le|la|les|des)\b/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 3)
    .join(" ")
    .trim();
  return cleaned || String(value || "").toLowerCase().trim();
}

// Ligne d'etat de synchro: derniere reception bancaire et resultat du passage automatique de 6h.
function bankSyncLabel(banking) {
  if (!banking?.status?.connections?.length) return tr("Aucune banque liée.");
  const last = banking.lastSyncAt ? new Date(banking.lastSyncAt) : null;
  const when = last && !Number.isNaN(last.getTime())
    ? `${last.toLocaleDateString(LOCALE)} à ${last.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}`
    : "jamais";
  const auto = banking.autoSync?.error ? tr(" · dernier passage auto en échec: {0}", banking.autoSync.error) : "";
  return tr("Dernière synchro bancaire {0} · automatique chaque matin à 6h{1}", when, auto);
}

function exclusionLabel(reason) {
  return reason === "placement" ? tr("Placement exclu") : reason === "doublon-carte" ? tr("Doublon carte exclu") : reason === "professionnel" ? tr("Dépense professionnelle exclue") : tr("Transfert interne exclu");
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

// Contexte de l'agent, en un seul endroit: la jauge dit ou on en est, le menu agit.
function contextLeft(session) {
  const value = Number(session.contextAdvice?.percent ?? session.usage?.contextPercent);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}

function ContextControl({ session, onRefresh }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(open, () => setOpen(false), ref);
  const advice = session.contextAdvice;
  const level = advice?.level || "ok";
  return (
    <span className="context-control" ref={ref}>
      <button
        className={`context-control-toggle ${level}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={advice?.message || `Contexte: ${advice?.percent ?? "—"}% restant`}
      >
        <span className="agent-context-ring" style={{ "--remaining": `${contextLeft(session) ?? 0}%` }}><b>{advice?.estimated || session.usage?.estimated ? "~" : ""}{advice?.percent ?? session.usage?.contextPercent ?? "—"}%</b></span><span className="agent-context-count">{session.usage?.remainingTokens != null ? `${session.usage.estimated ? "~" : ""}${formatTokens(session.usage.remainingTokens)} restants` : tr("Contexte")}</span>
      </button>
      {open && <ContextPanel session={session} onRefresh={onRefresh} onDone={() => setOpen(false)} />}
    </span>
  );
}

// Actions sur le contexte : sous la jauge au bureau, sous-page du menu « ••• » au téléphone (className).
function ContextPanel({ session, onRefresh, onDone, className = "context-control-menu" }) {
  const setOpen = (value) => { if (!value) onDone?.(); };
  const [busy, setBusy] = useState("");
  const [audit, setAudit] = useState(null);
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState("");
  const advice = session.contextAdvice;
  const level = advice?.level || "ok";
  const auditable = ["claude", "claude-design", "codex", "antigravity"].includes(session.assistant);

  async function startFresh() {
    if (!await noyauConfirm(tr("Relancer {0} sur un contexte propre ? Il reprend seul ce qu'il faisait et ce qui reste à faire ; sa mémoire, ses demandes et l'historique affiché sont conservés.", session.name), { confirmLabel: tr("Relancer") })) return;
    setBusy("fresh");
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "fresh", sessionId: session.id } }));
      await api(`/api/sessions/${session.id}/fresh`, { method: "POST" });
      setOpen(false);
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function optimize(mode) {
    if (mode === "clear") {
      if (!(await confirmAction(tr("Vider la conversation de {0} ? Les messages et le terminal repartiront de zéro.", session.name)))) return;
    }
    setBusy(mode);
    try {
      await api(`/api/sessions/${session.id}/optimize`, { method: "POST", body: JSON.stringify({ mode }) });
      if (mode === "clear") {
        window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      }
      setOpen(false);
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function analyse() {
    setBusy("audit");
    setNote("");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit`, { method: "POST" });
      setAudit(result);
      setPicked(result.proposals.filter((item) => item.advised).map((item) => item.id));
      if (!result.proposals.length) setNote(tr("Rien d'inutile trouvé: tout ce qui est chargé a déjà servi ici."));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function applyAudit() {
    setBusy("apply");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit/apply`, { method: "POST", body: JSON.stringify({ ids: picked }) });
      setNote(trCount(result.applied.length, "{0} élément retiré pour cet agent · ~{1} jetons par tour{2}.", "{0} éléments retirés pour cet agent · ~{1} jetons par tour{2}.", formatTokens(result.savedTokens), result.restarted ? tr(", agent relancé sur sa conversation") : tr(", effectif au prochain démarrage")));
      setAudit((current) => (current ? { ...current, proposals: [], revertible: true } : current));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function revertAudit() {
    setBusy("revert");
    try {
      await api(`/api/sessions/${session.id}/context-audit/revert`, { method: "POST" });
      setAudit(null);
      setNote(tr("Réglages d'origine rétablis pour cet agent."));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  function toggle(id) {
    setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const savings = (audit?.proposals || []).filter((item) => picked.includes(item.id)).reduce((total, item) => total + item.savedTokens, 0);

  return (
        <div className={`${className} ${audit ? "wide" : ""}`}>
          <p className="context-control-state">
            {advice?.message || tr("Contexte encore large: rien à faire pour l'instant.")}
            {session.usage?.remainingTokens != null ? <em>{session.usage.estimated ? tr("Environ ") : ""}{new Intl.NumberFormat(LOCALE).format(session.usage.remainingTokens)}{" "}{tr("tokens de contexte restants")}</em> : <em>{tr("Nombre de tokens restant indisponible pour cet agent.")}</em>}
            {session.usage?.cost && <em>{tr("Coût annoncé par l'agent : {0}", new Intl.NumberFormat(LOCALE, { style: "currency", currency: session.usage.cost.currency || "USD", maximumFractionDigits: 4 }).format(session.usage.cost.amount))}</em>}
          </p>
          <button className={advice?.action === "fresh" || advice?.action === "clear" ? "primary" : ""} disabled={busy === "fresh"} onClick={startFresh} title={tr("Contexte vidé, puis reprise automatique du travail en cours")}>{tr("Relancer sans rien perdre")}</button>
          <button className={advice?.action === "compact" ? "primary" : ""} disabled={busy === "compact"} onClick={() => optimize("compact")}>
            {busy === "compact" ? "…" : tr("Réduire le contexte")}<small>{tr("Résume la conversation et garde l'essentiel")}</small>
          </button>
          <button className={advice?.action === "clear" ? "primary" : ""} disabled={busy === "clear"} onClick={() => optimize("clear")}>
            {busy === "clear" ? "…" : tr("Repartir propre")}<small>{tr("Vide la conversation, l'agent recommence à zéro")}</small>
          </button>
          {auditable && (
            <button disabled={busy === "audit"} onClick={analyse}>
              {busy === "audit" ? tr("Analyse en cours…") : tr("Alléger l'agent")}<small>{tr("Plugins, skills et serveurs jamais utilisés · ne touche que cet agent")}</small>
            </button>
          )}
          {audit?.proposals?.length > 0 && (
            <div className="context-audit">
              {audit.proposals.map((item) => (
                <label key={item.id} className={picked.includes(item.id) ? "picked" : ""}>
                  <input type="checkbox" checked={picked.includes(item.id)} onChange={() => toggle(item.id)} />
                  <span>
                    <strong>{item.label}<b>~{formatTokens(item.savedTokens)}</b></strong>
                    <small>{item.detail} · {item.reason}{item.risk === "medium" ? tr(" · retire une capacité") : ""}</small>
                  </span>
                </label>
              ))}
              <button className="primary" disabled={!picked.length || busy === "apply"} onClick={applyAudit}>
                {busy === "apply" ? "…" : tr("Appliquer · ~{0} jetons par tour", formatTokens(savings))}
              </button>
            </div>
          )}
          {audit?.revertible && (
            <button disabled={busy === "revert"} onClick={revertAudit}>
              {busy === "revert" ? "…" : tr("Annuler l'allègement")}<small>{tr("Remet les plugins et skills retirés")}</small>
            </button>
          )}
          {note && <p className="context-control-note">{note}</p>}
        </div>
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
            <span
              className="agent-desc-btn"
              title={session.description ? tr("Description : {0}", session.description) : tr("Voir la description de l'agent")}
              onClick={(event) => {
                event.stopPropagation();
                setDescOpen((v) => !v);
              }}
              role="button"
              tabIndex={0}
              aria-label={tr("Description de l'agent")}
            >
              <AppIcon name="info" size={15} />
            </span>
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
          <button className={`agent-card-favorite ${session.favorite ? "active" : ""}`} onClick={() => onFavorite(session)} aria-label={`${session.favorite ? tr("Retirer") : tr("Ajouter")} favori`}>★</button>
          {!session.core && <button className="agent-card-archive" onClick={() => onArchive(session)} title={tr("Fermer l'agent (archiver ou quitter)")} aria-label={tr("Fermer {0}", session.name)}>⏻</button>}
          <button className="agent-card-edit" onClick={() => onEdit(session.id)} aria-label={tr("Éditer {0}", session.name)} title={tr("Éditer")}>✎<span className="agent-card-edit-label">{" "}{tr("Éditer")}</span></button>
        </div>
      )}
    </article>
  );
}

// Selecteur de tache pour la conversation: les plus recemment actives d'abord.
function TodoTagPicker({ onPick, onClose, projectId = null, projectName = null }) {
  const [todos, setTodos] = useState([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  const [scope, setScope] = useState(projectId ? "project" : "all");

  useEffect(() => {
    api("/api/todos")
      .then((result) => {
        // Les taches du projet de l'agent passent devant, les terminees ferment la marche,
        // puis l'activite la plus recente departage.
        const folderIds = new Set((result.folders || []).filter((folder) => projectId && folder.projectId === projectId).map((folder) => folder.id));
        const ranked = [...(result.todos || [])]
          .map((todo) => ({ ...todo, inProject: folderIds.has(todo.folderId) }))
          .sort((a, b) => {
            if (a.inProject !== b.inProject) return a.inProject ? -1 : 1;
            const done = (todo) => (todo.status === "done" ? 1 : 0);
            if (done(a) !== done(b)) return done(a) - done(b);
            return String(b.activityAt || "").localeCompare(String(a.activityAt || ""));
          });
        setTodos(ranked);
      })
      .catch((reason) => setError(reason.message));
  }, [projectId]);

  const needle = query.trim().toLowerCase().replace(/^\*/, "");
  const matches = todos
    .filter((todo) => scope !== "project" || todo.inProject)
    .filter((todo) => !needle || todo.text.toLowerCase().includes(needle) || todoRef(todo.id).toLowerCase().includes(needle))
    .slice(0, 40);

  return (
    <Modal onClose={onClose} size="md" phone="full" className="todo-picker" title={tr("Taguer une tâche")}>
        <input
          autoFocus
          className="todo-picker-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tr("Chercher une tâche ou une référence *A1B2…")}
        />
        {projectId && (
          <div className="todo-picker-scope">
            <button className={scope === "project" ? "active" : ""} onClick={() => setScope("project")}>{projectName || tr("Ce projet")}</button>
            <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>{tr("Toutes les tâches")}</button>
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="todo-picker-list">
          {matches.map((todo) => (
            <button className="todo-picker-row" key={todo.id} onClick={() => onPick(todo)}>
              <b>{todoRef(todo.id)}</b>
              <span>
                <strong>{todo.text}</strong>
                <small>{todo.status === "done" ? tr("Terminé") : todo.status === "review" ? tr("À tester / valider") : tr("À faire")} · {todo.comments?.length || 0} {tr((todo.comments?.length || 0) > 1 ? "commentaires" : "commentaire")}{todo.activityAt ? ` · ${formatCommentDate(todo.activityAt)}` : ""}</small>
              </span>
            </button>
          ))}
          {!matches.length && <p className="todo-column-empty">{tr("Aucune tâche trouvée.")}</p>}
        </div>
    </Modal>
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
        <button type="button" className="resources-optimize" onClick={optimize} disabled={busy || !data} title={tr("Un agent analyse et propose des optimisations. Il ne stoppe rien sans ta confirmation.")}>
          {busy ? "…" : status || tr("Optimiser")}
        </button>
      </summary>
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

function Dashboard({ primaryProfile = false, sessions, projects, onProject, onView, profileName, quotas, onSessionsChanged, onOpen, onNew, onCreate, onEdit, onFavorite, onArchive, onProjects, onFinances, onRefreshQuotas, voice, onVoice, muted, onMuted, power, onTogglePower, powerBusy, sortMode = "recent", onSetSortMode, profileId, lastInteractedMap = {}, usageRequest = 0, onUsageHandled, widgets = {}, assistants = null }) {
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

  const now = new Date();
  const weekday = new Intl.DateTimeFormat(LOCALE, { weekday: "long" }).format(now).toLocaleUpperCase(LOCALE);
  const greeting = now.getHours() < 12 ? tr("Bonjour") : now.getHours() < 18 ? tr("Bon après-midi") : tr("Bonsoir");
  return (
    <div className="page dashboard">
      {quotaStatsOpen && <QuotaStatsDialog api={api} onClose={() => setQuotaStatsOpen(false)}/>}
      {usageOpen && <UsageDialog api={api} quotas={quotaList} onClose={() => setUsageOpen(false)} onByAgent={() => { setUsageOpen(false); setQuotaStatsOpen(true); }}/>}
      <MobileDashboard api={api} onConnectEngine={connectEngine} onQuotaStats={() => setQuotaStatsOpen(true)} onUsage={() => setUsageOpen(true)} sessions={sessions} projects={projects} greeting={greeting} profileName={profileName} onOpenAgent={onOpen} onOpenProject={onProject} onView={onView} onNew={onNew} onCreate={onCreate} agentIcon={(session) => <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />} projectIcon={(project) => <ProjectIcon project={project} small />} hardware={widgets.sensors ? hardware : null} weather={widgets.weather ? weather : null} widgets={widgets} power={power} powerBusy={powerBusy} onTogglePower={onTogglePower} voice={voice} onVoice={onVoice} quotas={quotaList} onRefreshQuotas={() => onRefreshQuotas().catch((error) => noyauAlert(error.message))} resources={() => <>{widgets.resources && <ResourcesPanel onOpen={onOpen} onSessionsChanged={onSessionsChanged}/>}<AgentArchives onOpen={onOpen}/></>} />
      <div className="dashboard-desktop-details">
      <section className="hero-row">
        <div>
          <p className="eyebrow">{weekday}{" "}{tr("· CENTRE DE COMMANDE")}</p>
          <div className="hero-title">
            <h1>{greeting}</h1>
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

      {moduleEnabled("budget") && <section className="future-grid">
        <article className="panel"><h3>{tr("Budget")}</h3><p>{tr("Capacité épargne, enveloppes et alertes mensuelles.")}</p><button onClick={onFinances}>{tr("Ouvrir")}</button></article>
      </section>}
      </div>
    </div>
  );
}

// Action labels come from module manifests: the icon only hints at what they do, the label stays in the tooltip.
function moduleActionIcon(label) {
  const text = String(label || "").toLocaleLowerCase("fr");
  if (/kill|arr[eê]t|\boff\b|rejeter|stop/.test(text)) return "stop";
  if (/build|t[eé]l[eé]charg|import|export/.test(text)) return "download";
  if (/journal|log|cron|terminal|test/.test(text)) return "terminal";
  if (/red[eé]marr|recharg|synchron|actualis|rafra[iî]ch|v[eé]rifi|valider|audit|[eé]valuer/.test(text)) return "refresh";
  if (/aper[cç]u|statut|[eé]tat|vue d|sant[eé]|rapport|file|liste|voir/.test(text)) return "eye";
  if (/mode|mix|on\/off|maintenance|\bon\b/.test(text)) return "settings";
  if (/lancer|jouer|proposer|approuver|suivant|scraper|pr[eé]parer/.test(text)) return "arrowUp";
  return "task";
}

function ModuleSchedule({ moduleId, schedule, onSave }) {
  const [time, setTime] = useState(schedule.time);
  const [saving, setSaving] = useState(false);
  useEffect(() => setTime(schedule.time), [schedule.time]);
  async function save() {
    setSaving(true);
    try {
      await onSave(moduleId, schedule.id, time);
    } finally {
      setSaving(false);
    }
  }
  const nextRun = schedule.nextRun?.match(/\d{4}-\d{2}-\d{2} (\d{2}:\d{2})/)?.[1];
  return <label className="module-schedule"><span><strong>{schedule.label}</strong><small>{schedule.active ? `Prochain ${nextRun || time}` : tr("Timer arrêté")}</small></span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /><button onClick={save} disabled={saving || time === schedule.time}>{saving ? "…" : "OK"}</button></label>;
}

// Tableau lecture seule fourni par le module (cartes, images locales, liens https).
function ModuleBoard({ module }) {
  const board = module.board;
  if (!board) return null;
  if (board.availability !== "ready") return <small className="module-run">{board.availability === "waiting" ? tr("Tableau pas encore généré — lancer l'action du module.") : tr("Tableau illisible.")}</small>;
  const media = (image) => `/api/modules/${encodeURIComponent(module.id)}/board/media/${encodeURIComponent(image.file)}${image.version ? `?v=${encodeURIComponent(image.version)}` : ""}`;
  return (
    <div className="module-board">
      {(board.title || board.summary) && <header>{board.title && <strong>{board.title}</strong>}{board.summary && <small>{board.summary}</small>}</header>}
      {board.sections.map((section, index) => (
        <section key={`${section.title}-${index}`}>
          {section.title && <h4>{section.title}</h4>}
          {section.note && <p className="module-board-note">{section.note}</p>}
          {section.rows.length > 0 && (
            <table><tbody>{section.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>
          )}
          {section.cards.map((card, cardIndex) => (
            <article key={`${card.title}-${cardIndex}`} className={`module-board-card ${card.tone}`}>
              <div className="module-board-head"><strong>{card.title}{card.subtitle && <small>{card.subtitle}</small>}</strong>{card.badge && <span>{card.badge}</span>}</div>
              {card.lines.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}
              {card.images.length > 0 && (
                <div className="module-board-images">
                  {card.images.map((image) => (
                    <figure key={image.file} className={image.size}>
                      <a href={media(image)} target="_blank" rel="noreferrer"><img src={media(image)} alt={image.label || card.title} loading="lazy" /></a>
                      {image.label && <figcaption>{image.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {card.links.length > 0 && <div className="module-board-links">{card.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}</div>}
            </article>
          ))}
        </section>
      ))}
      {board.generatedAt && <small className="module-run">{tr("Mis à jour")}{" "}{new Date(board.generatedAt).toLocaleString(LOCALE)}</small>}
    </div>
  );
}

function ModuleKnowledge({ module, onConfigured }) {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState([]);
  const [items, setItems] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [pages, setPages] = useState([]);
  const [selectedRoot, setSelectedRoot] = useState("");
  const [showConfig, setShowConfig] = useState(false);

  const notion = module.knowledge?.provider === "notion";
  const configured = module.knowledge?.status?.configured;

  const loadPages = useCallback(async () => {
    if (!notion) return;
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/pages`);
      setPages(result.pages || []);
      if (module.knowledge?.status?.rootPageId) {
        setSelectedRoot(module.knowledge.status.rootPageId);
      }
    } catch { /* ignore */ }
  }, [module.id, notion, module.knowledge?.status?.rootPageId]);

  useEffect(() => {
    if (open && notion && configured) {
      loadPages();
    }
  }, [open, notion, configured, loadPages]);

  async function load(folder = null, nextStack = stack) {
    setBusy(true);
    setError("");
    try {
      const query = folder?.id ? `?folderId=${encodeURIComponent(folder.id)}` : "";
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge${query}`);
      setItems(result.items || []);
      setStack(nextStack);
      setPreview(null);
      setOpen(true);
      if (notion) loadPages();
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function openItem(item) {
    if (item.kind === "folder") return load(item, [...stack, item]);
    if (!item.readable) return window.open(item.url, "_blank", "noopener,noreferrer");
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/content?itemId=${encodeURIComponent(item.id)}&kind=${encodeURIComponent(item.kind)}`);
      setPreview({ ...item, content: result.content || "", truncated: result.truncated });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function configureNotion(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = {};
      if (token.trim()) body.token = token.trim();
      if (selectedRoot) body.rootPageId = selectedRoot;
      if (pageUrl.trim()) body.pageUrl = pageUrl.trim();
      await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/config`, { method: "PATCH", body: JSON.stringify(body) });
      setToken("");
      setPageUrl("");
      setShowConfig(false);
      await onConfigured?.();
      await load(null, []);
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  if (!module.knowledge) return null;
  const rootLabel = module.knowledge.status?.rootPageName
    ? `Racine : ${module.knowledge.status.rootPageName}`
    : module.knowledge.status?.rootPageId
      ? tr("Page racine connectée")
      : configured
        ? tr("Toutes les pages")
        : null;

  return <>
    <button className="primary" onClick={() => open ? setOpen(false) : (notion && !configured ? (setOpen(true), setShowConfig(true)) : load())}>
      {open ? tr("Fermer contenu") : module.knowledge.label}
    </button>
    {open && <section className="module-knowledge">
      {notion && (showConfig || !configured) && <form className="module-knowledge-config" onSubmit={configureNotion}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>{configured ? tr("Réglages Notion & Page racine") : tr("Connecter Notion")}</strong>
          {configured && <button type="button" className="ghost" onClick={() => setShowConfig(false)}>{tr("Fermer")}</button>}
        </div>
        {!configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("Token Notion ntn_…")} autoComplete="off" required />}
        {pages.length > 0 && (
          <label style={{ display: "grid", gap: "4px" }}>
            <span style={{ fontSize: "10px", color: "var(--c-a0aca3)" }}>{tr("Choisir la page racine :")}</span>
            <select value={selectedRoot} onChange={(event) => setSelectedRoot(event.target.value)}>
              <option value="all">{tr("Toutes les pages partagées (")}{pages.length})</option>
              {pages.map((page) => (
                <option value={page.id} key={page.id}>{page.name}</option>
              ))}
            </select>
          </label>
        )}
        <input value={pageUrl} onChange={(event) => setPageUrl(event.target.value)} placeholder={tr("Ou coller URL de page Notion…")} />
        {configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("Nouveau token Notion (optionnel)…")} autoComplete="off" />}
        <button className="primary" disabled={busy}>{busy ? tr("Enregistrement…") : tr("Enregistrer et appliquer")}</button>
      </form>}

      {(!notion || configured) && !showConfig && <>
        <header>
          <button disabled={!stack.length || busy} onClick={() => { const next = stack.slice(0, -1); load(next.at(-1) || null, next); }}>←</button>
          <strong title={stack.at(-1)?.name || rootLabel || (notion ? tr("Pages Notion") : tr("Google Drive"))}>
            {stack.at(-1)?.name || (notion ? (rootLabel || tr("Pages Notion")) : (rootLabel || tr("Google Drive")))}
          </strong>
          <div style={{ display: "flex", gap: "4px", marginLeft: "auto" }}>
            {notion && <button type="button" onClick={() => (loadPages(), setShowConfig(true))} title={tr("Changer la page racine ou le token")} aria-label={tr("Réglages")}><AppIcon name="settings" size={16}/></button>}
            <button onClick={() => load(stack.at(-1) || null, stack)} disabled={busy} aria-label={tr("Rafraîchir")}>↻</button>
          </div>
        </header>
        {!preview ? (
          <div className="module-knowledge-list">
            {items.map((item) => (
              <button key={item.id} onClick={() => openItem(item)}>
                <i>{item.kind === "folder" ? "▸" : item.kind === "page" ? "N" : "·"}</i>
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.kind === "folder" ? "dossier / sous-pages" : "page"}{item.modified ? ` · ${item.modified.slice(0, 10)}` : ""}</small>
                </span>
                <b>{item.kind === "folder" ? "›" : "↗"}</b>
              </button>
            ))}
            {!items.length && !busy && <span>{tr("Aucun contenu visible.")}</span>}
          </div>
        ) : (
          <div className="module-knowledge-preview">
            <header><strong>{preview.name}</strong><a href={preview.url} target="_blank" rel="noreferrer">{tr("Ouvrir ↗")}</a></header>
            <pre>{preview.content.slice(0, 30_000)}</pre>
            {preview.truncated && <small>{tr("Page tronquée par Notion.")}</small>}
            <button onClick={() => setPreview(null)}>{tr("← Liste")}</button>
          </div>
        )}
      </>}
      {busy && <small className="module-knowledge-loading">{tr("Chargement…")}</small>}
      {error && <small className="module-knowledge-error">{error}</small>}
    </section>}
  </>;
}

function formatFileSize(bytes) {
  if (!bytes || Number.isNaN(bytes)) return "";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function ModuleDeviceBuild({ module, onBuild, onRefreshBuilds }) {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const deviceBuild = module.deviceBuild;
  if (!deviceBuild) return null;
  const platforms = deviceBuild.platforms || (deviceBuild.platform ? [deviceBuild.platform] : ["android", "ios"]);
  const hasAndroid = platforms.includes("android");
  const hasIos = platforms.includes("ios");
  const run = deviceBuild.run;
  const isRunning = run && ["queued", "building", "installing"].includes(run.state);

  useEffect(() => {
    if (!isRunning || (!run?.startedAt && !run?.requestedAt)) return;
    const start = new Date(run.startedAt || run.requestedAt).getTime();
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [isRunning, run?.startedAt, run?.requestedAt]);

  const formatElapsed = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  };

  async function startBuild(platform) {
    if (busy || isRunning) return;
    const label = platform === "ios" ? "IPA (iOS)" : "APK (Android)";
    const executor = platform === "android" && deviceBuild.capabilities?.localAndroid ? "sur machine Noyau" : tr("par agent disponible");
    if (!await noyauConfirm(tr("Lancer production build {0} {1} ?", label, executor))) return;
    setBusy(platform);
    try {
      await onBuild?.(module.id, platform);
    } finally {
      setBusy(false);
    }
  }

  async function refreshLatest() {
    if (busy) return;
    setBusy("refresh");
    try {
      const res = await onRefreshBuilds?.(module.id);
      if (res?.imported) {
        noyauAlert(tr("Nouveau build importé : {0}", res.imported));
      } else {
        noyauAlert(tr("Builds synchronisés."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function openBuild(build, install = false) {
    if (busy) return;
    setBusy(`${install ? "install" : "download"}:${build.id}`);
    try {
      const access = await api(`/api/modules/${encodeURIComponent(module.id)}/builds/${encodeURIComponent(build.id)}/access`, { method: "POST" });
      const target = install ? access.installUrl : access.downloadUrl;
      if (!target) throw new Error(install ? tr("Installation OTA indisponible.") : tr("Téléchargement indisponible."));
      window.location.assign(target);
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy(false);
    }
  }

  const statusClass = run?.state === "installed" ? "installed" : run?.state === "error" ? "error" : isRunning ? "running" : "";

  return (
    <section className="module-device-build">
      <div className="module-device-build-head">
        <strong>{tr("Builds & Appareils")}</strong>
        <div className="module-device-build-actions">
          <button
            className="ghost"
            onClick={refreshLatest}
            disabled={!!busy || isRunning}
            title={tr("Rechercher et synchroniser les derniers builds du projet")}
          >
            {busy === "refresh" ? "…" : tr("Rafraîchir")}
          </button>
          {hasAndroid && (
            <button
              className="primary"
              onClick={() => startBuild("android")}
              disabled={!!busy || isRunning}
              title={tr("Compiler APK sur machine Noyau puis tenter installation ADB")}
            >
              {isRunning && run?.platform === "android" ? tr("APK en cours… ({0})", formatElapsed(elapsed)) : busy === "android" ? tr("Lancement…") : tr("Construire APK")}
            </button>
          )}
          {hasIos && (
            <button
              className={hasAndroid ? "secondary" : "primary"}
              onClick={() => startBuild("ios")}
              disabled={!!busy || isRunning}
              title={tr("Produire IPA via Mac/Xcode ou agent disponible")}
            >
              {isRunning && run?.platform === "ios" ? tr("IPA en cours… ({0})", formatElapsed(elapsed)) : busy === "ios" ? tr("Lancement…") : tr("Construire IPA")}
            </button>
          )}
        </div>
      </div>
      {run && (
        <div className={`module-device-build-status ${statusClass}`}>
          {isRunning && <span className="module-build-spinner" />}
          <span>
            {run.state === "installed" && tr("✓ APK installée sur {0}{1}", run.device?.serial || "l'appareil", run.output ? ` · ${run.output}` : "")}
            {run.state === "download-ready" && tr("{0} prête · {1}", run.platform === "ios" ? "IPA" : "APK", run.output || "")}
            {run.state === "installation-requested" && tr("IPA prête · {0}", run.output || tr("Demande transmise à l'agent."))}
            {run.state === "building" && tr("Production en cours ({0} · {1}) · {2}", run.platform === "ios" ? "IPA iOS" : "APK Android", run.agent?.name || "agent", run.output || "")}
            {run.state === "queued" && tr("En attente ({0} · {1})…", run.platform === "ios" ? "IPA" : "APK", run.agent?.name || "agent")}
            {run.state === "installing" && tr("Installation en cours sur l'appareil…")}
            {run.state === "error" && tr("Erreur build: {0}", run.output || tr("échec"))}
          </span>
          {isRunning && <span className="module-build-timer">{formatElapsed(elapsed)}</span>}
        </div>
      )}
      {(deviceBuild.builds || []).length > 0 && (
        <div className="module-build-list">
          {deviceBuild.builds.map((build) => (
            <div className="module-build-item" key={build.id}>
              <div>
                <div className="module-build-name" title={build.name}>{build.name}</div>
                <div className="module-build-meta">
                  <span className={`module-build-platform ${build.platform === "ios" ? "ios" : "android"}`}>
                    {build.platform === "ios" ? "iOS · IPA" : tr("Android · APK")}
                  </span>
                  {build.version && <span className="module-build-tag">{build.version}</span>}
                  {build.commit && <span className="module-build-commit">#{build.commit}</span>}
                  <small>{formatFileSize(build.size)}</small>
                  <small>· {new Date(build.createdAt).toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small>
                </div>
              </div>
              <div className="module-build-buttons">
                {build.platform === "ios" && deviceBuild.capabilities?.iosOta && (
                  <button onClick={() => openBuild(build, true)} disabled={!!busy}>{tr("Installer IPA")}</button>
                )}
                <button onClick={() => openBuild(build, false)} disabled={!!busy}>
                  {tr("Télécharger")}{" "}{build.platform === "ios" ? "IPA" : "APK"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const LONG_ACTION_COUNTS = { warmup: "bonjour", promo: "promo", skipped: tr("ignorés"), failed: tr("échecs") };

function waitLabel(nextAt) {
  const seconds = Math.max(0, Math.round((new Date(nextAt).getTime() - Date.now()) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s` : `${seconds} s`;
}

function ModuleLongAction({ module, action, onAction }) {
  const storageKey = `noyau.moduleInput.${module.id}.${action.id}`;
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(storageKey) || String(action.input?.default ?? ""); } catch { return String(action.input?.default ?? ""); }
  });
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const run = action.run;
  const progress = run?.progress;
  const active = run?.state === "running" || run?.state === "stopping";
  useEffect(() => {
    if (!progress?.nextAt) return undefined;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [progress?.nextAt]);
  async function send(body, confirmText) {
    if (confirmText && !await noyauConfirm(confirmText)) return;
    setBusy(true);
    try { await onAction(module.id, action.id, body); } finally { setBusy(false); }
  }
  function start() {
    const count = Number(value);
    if (action.input) {
      if (!Number.isInteger(count) || count < action.input.min || count > action.input.max) return noyauAlert(tr("{0} : entre {1} et {2}.", action.input.label, action.input.min, action.input.max));
      try { localStorage.setItem(storageKey, String(count)); } catch { /* préférence locale seulement */ }
    }
    const question = action.input ? `${action.confirm || `${action.label} ?`}\n${action.input.label} : ${count}` : action.confirm;
    send(action.input ? { input: count } : {}, question);
  }
  const total = progress?.total || 0;
  const done = progress?.done || 0;
  const status = !run ? "" : run.state === "running"
    ? progress?.phase === "pause" && progress.nextAt ? `${done}/${total} faits · prochain dans ${waitLabel(progress.nextAt)}`
      : progress?.current ? `Groupe ${Math.min(done + 1, total)}/${total} · ${progress.current}${progress.phase ? ` · ${progress.phase}` : ""}`
        : tr("Démarrage… {0}/{1}", done, total)
    : run.state === "stopping" ? tr("Arrêt en cours (fin du groupe actuel)… {0}/{1}", done, total)
      : run.state === "stopped" ? tr("Arrêté à {0}/{1}", done, total)
        : run.state === "success" ? tr("Terminé · {0}/{1}", done, total)
          : tr("Erreur à {0}/{1}{2}", done, total, run.output ? ` · ${run.output}` : "");
  const counts = Object.entries(progress?.counts || {}).filter(([, count]) => count > 0).map(([key, count]) => `${LONG_ACTION_COUNTS[key] || key} ${count}`).join(" · ");
  return (
    <div className="module-long">
      <div className="module-long-row">
        {!active && action.input && (
          <label>
            <span>{action.input.label}</span>
            <input type="number" inputMode="numeric" min={action.input.min} max={action.input.max} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} />
          </label>
        )}
        {!active && <button className={action.tone} onClick={start} disabled={busy}>{action.label}</button>}
        {!active && run?.resumable && <button onClick={() => send({ resume: true }, `Reprendre à ${done}/${total} ?`)} disabled={busy}>{tr("Reprendre (")}{done}/{total})</button>}
        {active && <button className="danger" onClick={() => send({ stop: true }, "Arrêter ? Le groupe en cours est terminé avant l'arrêt.")} disabled={busy || run.state === "stopping"}>{run.state === "stopping" ? tr("Arrêt…") : tr("Stop")}</button>}
      </div>
      {run && total > 0 && <div className={`module-long-bar ${run.state}`}><i style={{ width: `${Math.round((done / total) * 100)}%` }} /></div>}
      {status && <small className={`module-run ${run.state === "success" ? "success" : run.state === "error" ? "error" : ""}`}>{action.label} · {status}{counts ? ` · ${counts}` : ""}</small>}
    </div>
  );
}

const PLANNING_KIND = { publication: tr("Publication"), preparation: tr("Préparation"), queue: tr("File") };

function planningDayLabel(date) {
  const start = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const offset = Math.round((start(date) - start(new Date())) / 86_400_000);
  const name = date.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "short" });
  return offset === 0 ? `Aujourd'hui · ${name}` : offset === -1 ? `Hier · ${name}` : offset === 1 ? `Demain · ${name}` : name;
}

const PLANNING_RESULT = { ok: "✓ fait", failed: tr("✗ échec"), running: tr("en cours") };

function ProjectPlanning({ project, nested = false }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const load = () => api(`/api/projects/${encodeURIComponent(project.id)}/planning?days=3`)
      .then((next) => { if (!cancelled) { setData(next); setError(""); } })
      .catch((reason) => { if (!cancelled) setError(reason.message); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, project.id]);
  const [boostBusy, setBoostBusy] = useState("");
  async function toggleBoost(boost) {
    const date = boost.boostKey ? boost.boostKey.slice(0, 10) : null;
    const when = date ? ` le ${new Date(boost.at).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "";
    if (!boost.enabled && !await noyauConfirm(tr("Activer le boost payé pour « {0} »{1} ?", boost.label, when), { confirmLabel: tr("Activer") })) return;
    setBoostBusy(boost.boostKey || boost.entryId);
    try {
      setData(await api(`/api/projects/${encodeURIComponent(project.id)}/planning/boost`, { method: "PATCH", body: JSON.stringify({ moduleId: boost.moduleId, entryId: boost.entryId, enabled: !boost.enabled, date }) }));
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBoostBusy("");
    }
  }
  const items = data?.items || [];
  const unscheduled = data?.unscheduled || [];
  const boosts = data?.boosts || [];
  const days = [];
  for (const item of items) {
    const key = planningDayLabel(new Date(item.at));
    if (days[days.length - 1]?.key !== key) days.push({ key, items: [] });
    days[days.length - 1].items.push(item);
  }
  const upcoming = items.filter((item) => !item.past && item.kind !== "preparation").length;
  const done = items.filter((item) => item.past && item.kind !== "preparation").length;
  const time = (value) => new Date(value).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const nowIndex = (list) => list.findIndex((item) => !item.past);
  return (
    <details className={`project-modules project-planning ${nested ? "nested" : ""}`} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span>{nested ? tr("Publications") : tr("Planning publications")}</span><small>{data ? trCount(done, "{1} à venir · 3 jours · {0} passée (24 h)", "{1} à venir · 3 jours · {0} passées (24 h)", upcoming) : tr("24 h passées · 3 jours à venir")}</small><b>›</b></summary>
      <div className="planning-body">
        {error && <p className="planning-empty">{error}</p>}
        {!data && !error && <p className="planning-empty">{tr("Chargement…")}</p>}
        {data && !items.length && !unscheduled.length && <p className="planning-empty">{tr("Aucune publication.")}</p>}
        {boosts.length > 0 && (
          <section className="planning-boosts">
            <h4>{tr("Boosts payés · global")}</h4>
            {boosts.map((boost) => (
              <div className="planning-boost" key={`${boost.moduleId}-${boost.entryId}`} style={{ "--module-accent": boost.accent }}>
                <span><strong>{boost.label}</strong><small>{boost.at ? tr("créneau {0} · ", boost.at) : ""}{boost.keys.join(" + ")}</small></span>
                <button className={`module-toggle ${boost.enabled ? "enabled" : ""}`} role="switch" aria-checked={boost.enabled} disabled={boostBusy === boost.entryId} onClick={() => toggleBoost(boost)}><i /><span>{boost.enabled ? tr("Boost") : tr("Off")}</span></button>
              </div>
            ))}
          </section>
        )}
        {unscheduled.length > 0 && (
          <section className="planning-day planning-unscheduled">
            <h4>{tr("Non planifié")}</h4>
            {unscheduled.map((item) => (
              <div className="planning-item off" key={`${item.moduleId}-${item.entryId}`} style={{ "--module-accent": item.accent }}>
                <time>—</time>
                <div>
                  <strong>{item.label}</strong>
                  <small>{[item.channels.join(" + "), item.moduleName, item.reason].filter(Boolean).join(" · ")}</small>
                  {item.preview && <em>{item.proposalStatus ? `${item.proposalStatus} · ` : ""}{item.preview}</em>}
                </div>
                <span className="planning-state">{tr("coupé")}</span>
              </div>
            ))}
          </section>
        )}
        {days.map((day) => (
          <section className="planning-day" key={day.key}>
            <h4>{day.key}</h4>
            {day.items.map((item, index) => (
              <React.Fragment key={`${item.entryId}-${item.at}-${index}`}>
                {index === nowIndex(day.items) && index > 0 && <div className="planning-now">maintenant</div>}
                <div className={`planning-item ${item.past ? `past ${item.result}` : item.active ? "" : "off"} ${item.kind}`} style={{ "--module-accent": item.accent }}>
                  <time>{item.past ? time(item.at) : item.late ? tr("en retard") : `${item.randomizedMinutes ? "vers " : ""}${time(item.at)}`}</time>
                  <div>
                    <strong>{item.label}{item.past && item.boost && <b className="planning-boost-chip">{tr("boosté")}</b>}</strong>
                    <small>{[item.channels.join(" + "), PLANNING_KIND[item.kind], item.moduleName].filter(Boolean).join(" · ")}{!item.past && item.randomizedMinutes ? ` · ±${item.randomizedMinutes} min` : ""}{item.past && item.finishedAt && item.finishedAt !== item.at ? ` · fini ${time(item.finishedAt)}` : ""}</small>
                    {item.preview && <em>{item.preview}</em>}
                  </div>
                  <span className="planning-state">
                    {item.boostable && <button type="button" className={`planning-boost-btn ${item.boost ? "on" : ""}`} aria-pressed={item.boost} disabled={boostBusy === item.boostKey} title={item.boost ? tr("Boost payé activé : cliquer pour l'annuler") : tr("Activer le boost payé pour cette publication")} onClick={() => toggleBoost({ ...item, enabled: item.boost })}>{item.boost ? tr("Boost") : tr("Off")}</button>}
                    {item.past ? PLANNING_RESULT[item.result] || item.result : item.active ? tr("prévu") : tr("coupé")}
                  </span>
                </div>
              </React.Fragment>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

function ProjectModule({ module, settingsExtra, onEnvironment, onRemove, onToggle, onAction, onSchedule, onBuild, onRefreshBuilds, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  async function toggle() {
    if (module.enabled && !await noyauConfirm(tr("Désactiver {0} et ses horaires ?", module.name), { tone: "danger", confirmLabel: tr("Désactiver") })) return;
    setBusy(true);
    try {
      await onToggle(module.id, !module.enabled);
    } finally {
      setBusy(false);
    }
  }
  async function configure(run) {
    setBusy(true);
    try {
      await run();
    } finally {
      setBusy(false);
    }
  }
  async function actionRun(action) {
    if (action.confirm && !await noyauConfirm(action.confirm)) return;
    setBusy(true);
    setActionNotice(tr("{0} · lancement…", action.label));
    try {
      const response = await onAction(module.id, action.id);
      setActionNotice(response?.run ? tr("{0} · action lancée", action.label) : tr("{0} · lancement échoué", action.label));
    } finally {
      setBusy(false);
    }
  }
  const shortActions = (module.actions || []).filter((action) => !action.longRunning);
  const quickActions = shortActions.slice(0, 2);
  const moreActions = shortActions.length - quickActions.length;
  const latestAction = (module.actions || []).filter((action) => action.run && !action.longRunning).sort((left, right) => String(right.run.startedAt).localeCompare(String(left.run.startedAt)))[0];
  const latestRun = latestAction?.run;
  const chatRun = (module.actions || []).find((action) => action.longRunning && action.run)?.run;
  const runLabel = latestRun?.state === "running"
    ? tr("{0} · exécution en cours…", latestAction.label)
    : latestRun?.state === "success"
      ? tr("{0} · terminé{1}", latestAction.label, latestRun.output ? ` · ${latestRun.output}` : "")
      : latestRun ? `${latestAction.label} · erreur: ${latestRun.output || tr("échec")}` : actionNotice;
  return (
    <details className={`project-module ${module.tracker ? "has-tracker" : ""}`} name={module.tracker ? undefined : "project-module"} open={module.tracker ? true : undefined} style={{ "--module-accent": module.accent }}>
      <summary>
        <span className="module-glyph">{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span>
        <div>
          <strong>{module.name}</strong>
          {module.environment === "production" && <em className={`module-card-state ${module.state || "unknown"}`}><i />{`${{ active: tr("Actif"), inactive: tr("Arrêté"), failed: tr("En échec"), activating: tr("Démarrage"), deactivating: tr("Arrêt en cours"), unknown: tr("État inconnu") }[module.state] || module.state} · ${module.executionHost || tr("Ce PC")}`}</em>}
          <small>{module.description}</small>
        </div>
        {module.controllable ? (
          <button
            className={`module-toggle ${module.enabled ? "enabled" : ""}`}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(); }}
            disabled={busy || (!module.enabled && module.setup?.status === "required")}
            role="switch"
            aria-checked={module.enabled}
          >
            <i />
            <span>{module.enabled ? tr("Actif") : tr("Arrêté")}</span>
          </button>
        ) : (
          <span className={`module-status ${module.setup?.status === "required" ? "required" : "ready"}`}>
            {module.setup?.status === "required" ? tr("À configurer") : tr("Prêt")}
          </span>
        )}
        <button type="button" className="module-settings-toggle" aria-pressed={settingsOpen} title={tr("Réglages du module")} aria-label={tr("Réglages de {0}", module.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); const details = event.currentTarget.closest("details"); if (details && !details.open) details.open = true; setSettingsOpen(!settingsOpen); }}><AppIcon name="settings" size={14}/></button>
        <b className="module-chevron">›</b>
        {quickActions.length > 0 && <span className="module-quick">
          {quickActions.map((action) => <button type="button" key={action.id} className={action.tone} title={action.label} aria-label={action.label} disabled={busy || action.run?.state === "running"} onClick={(event) => { event.preventDefault(); event.stopPropagation(); actionRun(action); }}><AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.label}</span></button>)}
          {moreActions > 0 && <small>{tr("+{0}", moreActions)}</small>}
        </span>}
      </summary>
      <div className="project-module-body">
        {settingsOpen && <div className="module-config">
          {settingsExtra}
          <label title={`Manifest : ${module.defaultEnvironment === "production" ? tr("Production") : tr("Modules")}`}>
            <input type="checkbox" checked={module.environment === "production"} disabled={busy} onChange={(event) => configure(() => onEnvironment?.(module.id, event.target.checked ? "production" : "development"))} />
            <span>{tr("Production")}</span>
          </label>
          {module.environment !== module.defaultEnvironment && <button className="module-config-reset" disabled={busy} onClick={() => configure(() => onEnvironment?.(module.id, null))}>{tr("Valeur du manifest")}</button>}
          <button className="module-config-remove" disabled={busy} onClick={async () => { if (await noyauConfirm(tr("Retirer {0} de Noyau ? Le manifest et les services ne sont pas touchés.", module.name), { tone: "danger", confirmLabel: tr("Retirer") })) configure(() => onRemove?.(module.id)); }}>{tr("Retirer")}</button>
        </div>}
        {module.setup && (
          <p className={`module-setup ${module.setup.status}`}>
            <strong>{module.setup.label}</strong>
            {module.setup.description && <small>{module.setup.description}</small>}
          </p>
        )}
        {(module.schedules || []).length > 0 && (
          <div className="module-schedules">
            {(module.schedules || []).map((schedule) => (
              <ModuleSchedule key={schedule.id} moduleId={module.id} schedule={schedule} onSave={onSchedule} />
            ))}
          </div>
        )}
        {(module.knowledge || (module.links || []).length > 0 || (module.actions || []).length > 0) && (
          <div className="module-actions">
            <ModuleKnowledge module={module} onConfigured={onRefresh} />
            {(module.links || []).map((link) => (
              <a key={link.id} className={link.tone} href={link.url} target="_blank" rel="noreferrer" title={link.description}>
                {link.label}
              </a>
            ))}
            {(module.actions || []).filter((action) => !action.longRunning).map((action) => (
              <button key={action.id} className={action.tone} onClick={() => actionRun(action)} disabled={busy || action.run?.state === "running"}>
                <AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.run?.state === "running" ? tr("Exécution…") : action.label}</span>
              </button>
            ))}
          </div>
        )}
        {(module.actions || []).filter((action) => action.longRunning).map((action) => <ModuleLongAction key={action.id} module={module} action={action} onAction={onAction} />)}
        <ModuleBoard module={module} />
        {module.tracker && <ModuleTracker module={module} api={api} />}
        {module.chat && <>
          <React.Suspense fallback={<LazyViewLoading />}><ChannelChat
            title={module.name}
            messages={module.chat.messages}
            day={module.chat.day}
            prevDay={module.chat.prevDay}
            nextDay={module.chat.nextDay}
            latestDay={module.chat.latestDay}
            onDay={(day) => api(`/api/modules/${encodeURIComponent(module.id)}/chat?day=${encodeURIComponent(day)}`)}
            state={chatRun?.state || (module.state === "failed" ? "error" : module.controllable && module.enabled ? "active" : "idle")}
            phase={chatRun?.progress?.phase}
            current={chatRun?.progress?.current}
            nextAt={chatRun?.progress?.nextAt}
          /></React.Suspense>
          <small className="module-run" role="status">
            {module.chat.availability === "unavailable" ? tr("Historique indisponible — nouvelle tentative automatique.")
              : module.chat.availability === "waiting" ? tr("En attente du premier export de messages.")
                : tr("Actualisation toutes les 5 s{0}", module.chat.updatedAt ? ` · Export du ${new Date(module.chat.updatedAt).toLocaleString(LOCALE)}` : "")}
          </small>
        </>}
        {module.deviceBuild && <ModuleDeviceBuild module={module} onBuild={onBuild} onRefreshBuilds={onRefreshBuilds} />}
        {runLabel && (module.chat ? <details className="tgc-technical"><summary>{tr("Journal technique ·")}{" "}{latestAction?.label || tr("Action")}</summary><pre>{runLabel}</pre></details>
          : <small className={`module-run ${latestRun?.state || "running"}`}>{runLabel}</small>)}
      </div>
    </details>
  );
}

const TODO_RENDER_STEP = 60;

// Every card measures in one batch: writes, then reads, then writes, so 1,000 cards cost one layout instead of 1,000.
const todoFieldQueue = new Map();
function flushTodoFields() {
  const jobs = [...todoFieldQueue];
  todoFieldQueue.clear();
  for (const [node] of jobs) node.style.height = "auto";
  const sizes = jobs.map(([node]) => [node.scrollHeight, parseFloat(getComputedStyle(node).lineHeight) || 18]);
  jobs.forEach(([node, job], index) => {
    const [full, line] = sizes[index];
    const clamped = Math.round(line * 3) + 8;
    node.style.height = `${job.open ? full : Math.min(full, clamped)}px`;
    job.report(full > clamped + 1);
  });
}
function measureTodoField(node, open, report) {
  if (!todoFieldQueue.size) queueMicrotask(flushTodoFields);
  todoFieldQueue.set(node, { open, report });
  return () => { todoFieldQueue.delete(node); };
}

function TodoInlineText({ text, onSave, disabled, expanded = false, onOverflow = null, placeholder = tr("Tâche sans titre…") }) {
  const [val, setVal] = useState(text || "");
  const [editing, setEditing] = useState(false);
  const field = React.useRef(null);

  useEffect(() => {
    if (!editing) setVal(text || "");
  }, [text, editing]);

  const overflowRef = React.useRef(onOverflow);
  overflowRef.current = onOverflow;

  // Le champ suit son contenu quand il est ouvert, et reste tronque a trois lignes au repos.
  useEffect(() => {
    const node = field.current;
    if (!node) return undefined;
    return measureTodoField(node, editing || expanded, (value) => overflowRef.current?.(value));
  }, [val, editing, expanded]);

  const commit = () => {
    const trimmed = val.trim();
    setEditing(false);
    if (trimmed && trimmed !== text) onSave(trimmed);
    else setVal(text || "");
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.target.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setVal(text || "");
      setEditing(false);
      e.target.blur();
    }
  };

  // The preview carries the phone's clean three-line ellipsis; a textarea cannot clamp with one.
  return (<>
    <textarea
      ref={field}
      rows={1}
      className={`todo-text-input ${editing || expanded ? "open" : ""}`}
      value={val}
      disabled={disabled}
      placeholder={placeholder}
      title={tr("Cliquer pour modifier le texte")}
      aria-label={tr("Modifier le texte de la tâche")}
      maxLength={300}
      onFocus={() => setEditing(true)}
      onChange={(e) => setVal(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    />
    {/* On a phone the preview sits over the field: a long press lands on plain text (no iOS loupe), a tap opens the field. */}
    <span className="todo-text-preview" aria-hidden="true" onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); if (!disabled) field.current?.focus(); }}>{val || placeholder}</span>
  </>);
}

// Module de suivi: le projet et chacun de ses agents peuvent couper le reporting evolutions / bugs.
function ProjectReporting({ project, agents, todos, onRefresh }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const projectOn = project.todoTracking !== false;
  const activeAgents = agents.filter((session) => session.todoTracking !== false).length;
  const pending = todos.filter((todo) => todo.status === "review").length;

  async function toggle(key, request) {
    setBusy(key);
    setError("");
    try {
      await request();
      await onRefresh?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="project-reporting">
      <summary>
        <span>{tr("Suivi évolutions / bugs")}</span>
        <small>{projectOn ? trCount(agents.length, "{1}/{0} agent · {2} à valider", "{1}/{0} agents · {2} à valider", activeAgents, pending) : tr("désactivé")}</small>
        <b>›</b>
      </summary>
      <div className="project-reporting-body">
        <p className="project-reporting-hint">{tr("Chaque demande envoyée à un agent suivi crée un to-do du projet, ou commente celui qui existe déjà. Il est coché quand la réponse finale de l'agent le déclare livré.")}</p>
        <label className="reporting-switch">
          <input
            type="checkbox"
            checked={projectOn}
            disabled={busy === "project" || project.canEdit === false}
            onChange={(event) => toggle("project", () => api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: project.name, shared: Boolean(project.shared), todoTracking: event.target.checked }) }))}
          />
          <span><strong>{tr("Projet")}{" "}{project.name}</strong><small>{tr("Coupe le suivi pour tous ses agents")}</small></span>
        </label>
        {agents.map((session) => (
          <label className="reporting-switch agent" key={session.id}>
            <input
              type="checkbox"
              checked={projectOn && session.todoTracking !== false}
              disabled={!projectOn || busy === session.id || session.canEdit === false}
              onChange={(event) => toggle(session.id, () => api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ todoTracking: event.target.checked }) }))}
            />
            <span><strong>{session.name}</strong><small>{assistantMeta[session.assistant]?.label || session.assistant}</small></span>
          </label>
        ))}
        {!agents.length && <span className="project-empty">{tr("Aucun agent rattaché à suivre.")}</span>}
        {error && <p className="form-error">{error}</p>}
      </div>
    </details>
  );
}

const projectFilesKit = { api, memo: projectFilesMemo, profileId: () => activeProfileId(), assistantMeta, dateLabel: (value) => fileDateLabel(value) };

function ProjectFilesSection({ project, agents, onOpenAgent }) {
  return <React.Suspense fallback={<LazyViewLoading />}><ProjectFiles project={project} agents={agents} onOpenAgent={onOpenAgent} kit={projectFilesKit} /></React.Suspense>;
}

function projectMonthlyBudget(project) {
  const perMonth = { yearly: 1 / 12, weekly: 4.333, once: 0 };
  return (project.budget?.items || []).filter((item) => item.active !== false).reduce((sum, item) => sum + (Number(item.amount) || 0) * (perMonth[item.cadence] ?? 1), 0);
}

function ProjectBudgetSection({ project, onRefresh }) {
  const [budget, setBudget] = useState(() => project.budget || { items: [] });
  const [loading, setLoading] = useState(false);
  const [busyItem, setBusyItem] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const budgetFormRef = useRef(null);
  const [formData, setFormData] = useState({
    name: "",
    amount: "",
    cadence: "monthly",
    kind: "subscription",
    category: "SaaS / API",
    billingDay: "",
    notes: "",
  });

  useEffect(() => {
    if (project.budget) {
      setBudget(project.budget);
    }
  }, [project.budget]);

  const items = budget.items || [];

  const monthlyEquivalent = (item) => {
    const amt = Number(item.amount) || 0;
    if (item.cadence === "yearly") return amt / 12;
    if (item.cadence === "weekly") return amt * 4.333;
    if (item.cadence === "once") return 0;
    return amt;
  };

  const activeItems = items.filter((item) => item.active !== false);
  const totalMonthly = activeItems.reduce((acc, item) => acc + monthlyEquivalent(item), 0);
  const totalYearly = totalMonthly * 12;
  const subscriptionsCount = activeItems.filter((i) => i.kind === "subscription").length;
  const recurringCount = activeItems.filter((i) => i.kind === "recurring").length;

  async function handleToggle(item) {
    setBusyItem(item.id);
    const nextActive = item.active === false;
    setBudget((prev) => ({
      items: (prev.items || []).map((i) => (i.id === item.id ? { ...i, active: nextActive } : i)),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: nextActive }),
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  async function handleDelete(item) {
    if (!(await confirmAction(tr("Supprimer la dépense « {0} » ?", item.name), { tone: "danger" }))) return;
    setBusyItem(item.id);
    setBudget((prev) => ({
      items: (prev.items || []).filter((i) => i.id !== item.id),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "DELETE",
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  function closeBudgetForm() {
    setShowAddForm(false);
    setEditingId(null);
    setFormData({ name: "", amount: "", cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: "", notes: "" });
  }

  function editBudgetItem(item) {
    setEditingId(item.id);
    setFormData({ name: item.name || "", amount: String(item.amount ?? ""), cadence: item.cadence || "monthly", kind: item.kind || "subscription", category: item.category || "", billingDay: item.billingDay == null ? "" : String(item.billingDay), notes: item.notes || "" });
    setShowAddForm(true);
    requestAnimationFrame(() => budgetFormRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  async function handleSaveBudget(e) {
    e.preventDefault();
    if (!formData.name.trim() || formData.amount === "" || !Number.isFinite(Number(formData.amount)) || Number(formData.amount) < 0) {
      noyauAlert(tr("Veuillez renseigner au moins le nom et le montant."));
      return;
    }
    setLoading(true);
    try {
      const base = `/api/projects/${encodeURIComponent(project.id)}/budget/items`;
      const res = await api(editingId ? `${base}/${encodeURIComponent(editingId)}` : base, {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({
          name: formData.name.trim(),
          amount: Number(formData.amount),
          cadence: formData.cadence,
          kind: formData.kind,
          category: formData.category.trim(),
          billingDay: formData.billingDay ? parseInt(formData.billingDay, 10) : null,
          notes: formData.notes.trim(),
        }),
      });
      if (res?.budget) setBudget(res.budget);
      closeBudgetForm();
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setLoading(false);
    }
  }

  const cadenceLabel = (c) => {
    switch (c) {
      case "monthly": return "/ mois";
      case "yearly": return "/ an";
      case "weekly": return "/ sem";
      case "once": return "ponctuel";
      default: return "";
    }
  };

  return (
    <details className="project-budget">
      <summary>
        <span>{tr("Budget & Abonnements")}</span>
        <small>
          {euro(totalMonthly)}/mois
          {items.length ? trCount(items.length, " · {0} dépense", " · {0} dépenses") : ""}
        </small>
        <b>›</b>
      </summary>
      <div className="project-budget-body">
        <div className="project-budget-kpis">
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Coût mensuel")}</span>
            <strong className="project-budget-kpi-value">{euro(totalMonthly)}</strong>
            <small>{tr("estimé / mois")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Projection annuelle")}</span>
            <strong className="project-budget-kpi-value">{euro(totalYearly)}</strong>
            <small>{tr("sur 12 mois")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Détail actifs")}</span>
            <strong className="project-budget-kpi-value">
              {subscriptionsCount} {trPlural(subscriptionsCount, "abo", "abos")}
            </strong>
            <small>{trCount(recurringCount, "{0} récurrente", "{0} récurrentes")}</small>
          </div>
        </div>

        {project.access !== "read" && <div className="project-budget-actions">
          <button
            type="button"
            className="project-budget-add-btn"
            disabled={loading}
            onClick={() => showAddForm ? closeBudgetForm() : setShowAddForm(true)}
          >
            <span>{showAddForm ? "−" : "＋"}</span>
            {showAddForm ? tr("Fermer le formulaire") : tr("Ajouter un abonnement ou dépense")}
          </button>
        </div>}

        {showAddForm && (
          <form className="project-budget-form" onSubmit={handleSaveBudget} ref={budgetFormRef}>
            {editingId && <strong>{tr("Modifier la dépense")}</strong>}
            <div className="budget-form-row">
              <label>
                <span>{tr("Type")}</span>
                <select
                  value={formData.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      kind: nextKind,
                      category: editingId ? prev.category : nextKind === "subscription" ? "SaaS / API" : tr("Hébergement / Cloud"),
                    }));
                  }}
                >
                  <option value="subscription">{tr("Abonnement")}</option>
                  <option value="recurring">{tr("Dépense récurrente")}</option>
                </select>
              </label>

              <label className="flex-2">
                <span>{tr("Nom")}</span>
                <input
                  type="text"
                  placeholder="ex: OpenAI, Hetzner, Vercel, Domaine..."
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("Montant (€)")}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("Cadence")}</span>
                <select
                  value={formData.cadence}
                  onChange={(e) => setFormData({ ...formData, cadence: e.target.value })}
                >
                  <option value="monthly">{tr("Mensuel")}</option>
                  <option value="yearly">{tr("Annuel")}</option>
                  <option value="weekly">{tr("Hebdomadaire")}</option>
                  <option value="once">{tr("Ponctuel")}</option>
                </select>
              </label>
            </div>

            <div className="budget-form-row">
              <label className="flex-2">
                <span>{tr("Catégorie")}</span>
                <input
                  type="text"
                  list="budget-categories-list"
                  placeholder="ex: SaaS / API, Hébergement, Domaine, Outils..."
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                />
                <datalist id="budget-categories-list">
                  <option value="SaaS / API" />
                  <option value="Hébergement / Cloud" />
                  <option value="Noms de domaine" />
                  <option value="Outils & Licences" />
                  <option value="IA & Modèles" />
                  <option value="Autre" />
                </datalist>
              </label>

              <label>
                <span>{tr("Jour de prélèvement")}</span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder="ex: 5"
                  value={formData.billingDay}
                  onChange={(e) => setFormData({ ...formData, billingDay: e.target.value })}
                />
              </label>

              <label className="flex-2">
                <span>{tr("Notes (optionnel)")}</span>
                <input
                  type="text"
                  placeholder="ex: Facturé sur carte bancaire pro"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </label>
            </div>

            <div className="budget-form-submit-row">
              <button type="submit" className="budget-submit-btn" disabled={loading}>
                {loading ? tr("Enregistrement…") : tr("Enregistrer la dépense")}
              </button>
              <button
                type="button"
                className="budget-cancel-btn"
                disabled={loading}
                onClick={closeBudgetForm}
              >
                {tr("Annuler")}
              </button>
            </div>
          </form>
        )}

        <div className="project-budget-list">
          {items.map((item) => {
            const isPaused = item.active === false;
            const isSub = item.kind === "subscription";
            const equiv = monthlyEquivalent(item);
            return (
              <div
                key={item.id}
                className={`project-budget-item ${isPaused ? "paused" : ""}`}
              >
                <button
                  type="button"
                  className={`budget-toggle-btn ${item.active !== false ? "active" : ""}`}
                  onClick={() => handleToggle(item)}
                  disabled={loading || busyItem === item.id || project.access === "read"}
                  title={item.active !== false ? tr("Dépense active (cliquer pour suspendre)") : tr("Dépense en pause (cliquer pour réactiver)")}
                >
                  <span className="budget-toggle-dot" />
                </button>

                <span className={`budget-kind-badge ${isSub ? "subscription" : "recurring"}`}>
                  {isSub ? tr("Abonnement") : tr("Récurrent")}
                </span>

                <div className="project-budget-item-main">
                  <div className="project-budget-item-name-row">
                    <strong>{item.name}</strong>
                    {item.category && <span className="budget-category-pill">{item.category}</span>}
                    {item.billingDay && (
                      <span className="budget-day-pill" title={tr("Prélèvement le {0} du mois", item.billingDay)}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-1px", marginRight: "3px" }}>
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                        {tr("le {0}", item.billingDay)}
                      </span>
                    )}
                  </div>
                  {item.notes && <small className="budget-notes">{item.notes}</small>}
                </div>

                <div className="project-budget-item-amount-col">
                  <strong>
                    {euro(item.amount)} <small>{cadenceLabel(item.cadence)}</small>
                  </strong>
                  {item.cadence !== "monthly" && item.cadence !== "once" && (
                    <small className="budget-equiv">~{euro(equiv)}/m</small>
                  )}
                  {isPaused && <small className="budget-paused-badge">{tr("en pause")}</small>}
                </div>

                {project.canEdit !== false && <div className="project-budget-item-actions">
                  <button type="button" className="project-budget-edit-btn" onClick={() => editBudgetItem(item)} disabled={loading || busyItem === item.id} aria-label={tr("Modifier {0}", item.name)} title={tr("Modifier la dépense")}><AppIcon name="edit" size={15}/></button>
                  <button
                    type="button"
                    className="project-budget-delete-btn"
                    onClick={() => handleDelete(item)}
                    disabled={loading || busyItem === item.id}
                    title={tr("Supprimer cette dépense")}
                    aria-label={tr("Supprimer {0}", item.name)}
                  >
                    ×
                  </button>
                </div>}
              </div>
            );
          })}

          {!items.length && !showAddForm && (
            <div className="project-empty-budget">
              <span>{tr("Aucun abonnement ni dépense récurrente enregistrée.")}</span>
              {project.access !== "read" && <button
                type="button"
                className="project-budget-quick-add"
                onClick={() => setShowAddForm(true)}
              >
                {tr("＋ Ajouter le premier abonnement")}
              </button>}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

// Scrolling tab bar: the bar always rests on a tab start (never mid-word) and the active tab clears the right fade.
const TAB_FADE = 16;
function ProjectTabBar({ label, active, children }) {
  const bar = useRef(null);
  const [edges, setEdges] = useState("");
  const measure = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // A tab cut at the left edge (end of the scroll range) is covered whole by the fade instead of showing "ation 4".
    const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const next = [...el.children].find((item) => item.offsetLeft - inset >= el.scrollLeft - 1);
    el.style.setProperty("--pw-fade-start", `${Math.max(TAB_FADE, next ? next.offsetLeft - el.scrollLeft + 4 : TAB_FADE)}px`);
    setEdges(`${start ? " fade-start" : ""}${end ? " fade-end" : ""}`);
  }, []);
  useLayoutEffect(() => {
    const el = bar.current;
    const tab = el?.querySelector('[aria-pressed="true"]');
    if (el && tab && el.scrollWidth > el.clientWidth) {
      const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const need = tab.offsetLeft + tab.offsetWidth + TAB_FADE - el.clientWidth;
      if (tab.offsetLeft - inset < el.scrollLeft) el.scrollLeft = tab.offsetLeft - inset;
      else if (need > el.scrollLeft) {
        const first = [...el.children].find((item) => item.offsetLeft - inset >= need);
        el.scrollLeft = Math.min(first ? first.offsetLeft - inset : need, tab.offsetLeft - inset);
      }
    }
    measure();
  }, [active, measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return <nav ref={bar} className={`pw-tabs${edges}`} aria-label={label} onScroll={measure}>{children}</nav>;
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

function ProjectsView({ projects, onNewAgent, selectedProjectId = null, onShowAllProjects, onSelectProject, sessions, modules, moduleProposals, onModuleEnvironment, onModuleRemove, onOpenAgent, onNew, onEdit, onDelete, onInstallModule, onModuleToggle, onModuleAction, onModuleSchedule, onModuleBuild, onModuleBuildRefresh, onOpenTodos, onOpenMap, onReorder, onRefresh, profileId }) {
  // Le cache Todo porte { todos, folders } depuis la refonte par dossier: on accepte les deux formes.
  const [todos, setTodos] = useState(() => {
    const cached = cachedView("todos");
    return (Array.isArray(cached) ? cached : cached?.todos) || [];
  });
  const [mobileProjectSections, setMobileProjectSections] = useState({});
  const [layoutDrafts, setLayoutDrafts] = useState({});
  const [organizing, setOrganizing] = useState(null);
  const [layoutError, setLayoutError] = useState("");
  const [teamProject, setTeamProject] = useState(null);
  const [shareProject, setShareProject] = useState(null);
  const [headMenu, setHeadMenu] = useState(null);
  const [remoteProject, setRemoteProject] = useState(null);
  const projectShareDialog = shareProject && (
    <React.Suspense fallback={null}>
      <ShareDialog api={api} title={shareProject.name} kindLabel={tr("Projet entier : agents, tâches, fichiers et modules")} sharing={shareProject.sharing} ownerId={activeProfileId()}
        onSave={async (sharing) => { await api(`/api/projects/${encodeURIComponent(shareProject.id)}`, { method: "PATCH", body: JSON.stringify({ sharing }) }); await onRefresh?.(); }}
        onClose={() => setShareProject(null)} />
    </React.Suspense>
  );
  function saveLayout(projectId, layout) {
    const next = normalizeProjectLayout(layout);
    setLayoutDrafts((current) => ({ ...current, [projectId]: next }));
    setLayoutError("");
    api(`/api/projects/${encodeURIComponent(projectId)}/layout`, { method: "PUT", body: JSON.stringify(next) })
      .catch((error) => setLayoutError(tr("Disposition non enregistrée : {0}", error.message)));
  }
  const [draggedProject, setDraggedProject] = useState("");
  const cardRefs = React.useRef(new Map());
  const dragRef = React.useRef(null);

  const [expandedProjectAgents, setExpandedProjectAgents] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(profileCacheKey("projects-expanded-agents"))) || {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(profileCacheKey("projects-expanded-agents")));
      setExpandedProjectAgents(stored || {});
    } catch {
      setExpandedProjectAgents({});
    }
  }, [profileId]);

  const toggleProjectAgents = useCallback((projectId, isOpen) => {
    setExpandedProjectAgents((prev) => {
      const isCurrentlyOpen = Boolean(prev[projectId]);
      if (isCurrentlyOpen === isOpen) return prev;
      const next = { ...prev };
      if (isOpen) {
        next[projectId] = true;
      } else {
        delete next[projectId];
      }
      try {
        localStorage.setItem(profileCacheKey("projects-expanded-agents"), JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  function openMobileProjectSection(projectId, section) {
    setMobileProjectSections((old) => ({ ...old, [projectId]: section }));
  }

  const [waitingDecisions, setWaitingDecisions] = useState({});
  const [trackingBoards, setTrackingBoards] = useState({});
  const projectIds = projects.map((project) => project.id).join();
  useEffect(() => {
    let active = true;
    for (const id of projectIds.split(",").filter(Boolean)) {
      api(`/api/projects/${encodeURIComponent(id)}/tracking`).then((data) => { if (!active) return; setWaitingDecisions((old) => ({ ...old, [id]: data?.waiting?.length || 0 })); setTrackingBoards((old) => ({ ...old, [id]: data?.boards?.length || 0 })); }).catch(() => {});
    }
    return () => { active = false; };
  }, [projectIds]);

  const loadTodos = useCallback(async () => {
    try {
      const result = await api("/api/todos");
      setTodos(result.todos || []);
      storeView("todos", { todos: result.todos || [], folders: result.folders || [] });
    } catch { /* on garde la derniere liste connue */ }
  }, []);

  useEffect(() => { loadTodos(); }, [loadTodos]);

  function startDrag(event, project) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const order = projects.map((item) => item.id);
    dragRef.current = { pointerId: event.pointerId, id: project.id, order, initialOrder: [...order] };
    setDraggedProject(project.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const currentIndex = drag.order.indexOf(drag.id);
    if (currentIndex < 0) return;

    for (let i = 0; i < drag.order.length; i++) {
      if (i === currentIndex) continue;
      const cardId = drag.order[i];
      const node = cardRefs.current.get(cardId);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        const midY = rect.top + rect.height / 2;
        if ((i > currentIndex && event.clientY > midY) || (i < currentIndex && event.clientY < midY)) {
          const nextOrder = drag.order.filter((id) => id !== drag.id);
          nextOrder.splice(i, 0, drag.id);
          drag.order = nextOrder;
          onReorder?.(nextOrder, false);
          break;
        }
      }
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const finalOrder = [...drag.order];
    const initialOrder = drag.initialOrder || [];
    dragRef.current = null;
    setDraggedProject("");
    if (finalOrder.join() !== initialOrder.join()) {
      await onReorder?.(finalOrder, true);
    }
  }

  const moduleProps = { onEnvironment: onModuleEnvironment, onRemove: onModuleRemove, onToggle: onModuleToggle, onAction: onModuleAction, onSchedule: onModuleSchedule, onBuild: onModuleBuild, onRefreshBuilds: onModuleBuildRefresh, onRefresh };
  const proposalButton = (module) => <button className="module-proposal" key={module.id} onClick={() => onInstallModule(module.id)} style={{ "--module-accent": module.accent }}><span>{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span><div><strong>{tr("Ajouter")}{" "}{module.name}</strong><small>{module.executionHost ? `${module.executionHost} · ` : ""}{module.description}</small></div><b>＋</b></button>;
  const moduleGroup = (title, list, pin) => list.length > 0 && <section className="pw-module-group" key={title}><h3>{title}<small>{list.length}</small></h3><div className="project-module-list">{list.map((module) => <ProjectModule key={module.id} module={module} settingsExtra={pin?.(module)} {...moduleProps} />)}</div></section>;
  const shown = projects.filter((project) => !selectedProjectId || project.id === selectedProjectId);

  if (!selectedProjectId) return (
    <div className="page projects-page pw-list-page">
      <section className="pw-list-head"><h1>{tr("Projets")}</h1><small>{projects.length} · {tr("agents, tâches et modules par projet")}</small></section>
      <div className="pw-grid">
        {shown.map((project) => {
          const agents = sessions.filter((session) => session.projectId === project.id);
          const stats = projectStats({ agents, todos: todos.filter((todo) => todo.projectId === project.id), modules: modules.filter((module) => module.projectId === project.id) });
          const decisions = waitingDecisions[project.id] || 0;
          return (
            <article
              className={`panel project-card pw-card ${draggedProject === project.id ? "dragging" : ""}`}
              key={project.id}
              ref={(node) => { if (node) cardRefs.current.set(project.id, node); else cardRefs.current.delete(project.id); }}
            >
              <button type="button" className="project-drag" onPointerDown={(event) => startDrag(event, project)} onPointerMove={dragOver} onPointerUp={endDrag} onPointerCancel={endDrag} title={tr("Glisser pour changer ordre")} aria-label={tr("Déplacer {0}", project.name)}>⠿</button>
              <button type="button" className="pw-card-open" onClick={() => onSelectProject?.(project.id)} aria-label={tr("Ouvrir {0}", project.name)}>
                <span className="pw-card-title"><ProjectIcon project={project} /><strong>{project.name}</strong></span>
                <span className="pw-card-stats">
                  <span className={stats.working ? "live" : ""}><b>{stats.agents}</b> {trPlural(stats.agents, "agent", "agents")}{stats.working > 0 && <> · <i>{stats.working} {tr("en cours")}</i></>}</span>
                  <span><b>{stats.openTodos}</b> {trPlural(stats.openTodos, "tâche", "tâches")}</span>
                  <span><b>{stats.modules}</b> {trPlural(stats.modules, "module", "modules")}</span>
                </span>
                {(decisions > 0 || stats.alerts > 0 || stats.waiting > 0) && <span className="pw-card-alerts">
                  {decisions > 0 && <em>{tr("{0} à décider", decisions)}</em>}
                  {stats.alerts > 0 && <em className="bad">{trCount(stats.alerts, "{0} module à vérifier", "{0} modules à vérifier")}</em>}
                  {stats.waiting > 0 && <em>{trCount(stats.waiting, "{0} agent attend", "{0} agents attendent")}</em>}
                </span>}
              </button>
            </article>
          );
        })}
        {!projects.length && <button className="panel empty-project-card" onClick={onNew}><span>＋</span><strong>{tr("Créer premier projet")}</strong><small>{tr("Nom uniquement")}</small></button>}
      </div>
    </div>
  );

  return (
    <div className="page projects-page single-project pw-page">
      {shown.map((project) => {
        const agents = sessions.filter((session) => session.projectId === project.id);
        const ownModules = modules.filter((module) => module.projectId === project.id);
        const ownProposals = moduleProposals.filter((module) => module.projectId === project.id);
        const groups = groupProjectModules(ownModules, ownProposals);
        const projectTodos = todos.filter((todo) => todo.projectId === project.id);
        const stats = projectStats({ agents, todos: projectTodos, modules: ownModules });
        const hasPlanning = ownModules.some((module) => module.hasPlanning);
        const decisions = waitingDecisions[project.id] || 0;
        const savedTab = mobileProjectSections[project.id] || "overview";
        const busyAgents = agents.filter((session) => ["working", "waiting"].includes(session.agentStatus?.state));
        const tabInfo = { overview: [tr("Vue d’ensemble")], agents: [tr("Agents"), stats.agents], modules: [tr("Modules"), stats.alerts ? `!${stats.alerts}` : stats.modules], planning: [tr("Planification"), decisions || null], budget: [tr("Budget")], files: [tr("Fichiers")], ...(project.canEdit !== false ? { vault: [tr("Coffre")] } : {}), chat: [tr("Discussion")] };
        const layout = layoutDrafts[project.id] || normalizeProjectLayout(project.layout);
        // Planification, Budget et Modules n'encombrent pas un projet qui ne s'en sert pas.
        const used = { modules: ownModules.length + ownProposals.length > 0, planning: hasPlanning || decisions > 0 || (trackingBoards[project.id] || 0) > 0, budget: (project.budget?.items || []).length > 0 };
        const shownTab = (id) => tabShown(layout, id, used[id]);
        const activeTab = (tabModuleId(savedTab) && !ownModules.some((module) => module.id === tabModuleId(savedTab))) || !shownTab(savedTab) ? "overview" : savedTab;
        // Organizing is a mode of its own: no tab is current and the editor takes the panel's place.
        const tab = organizing === project.id ? "" : activeTab;
        const tabLabels = Object.fromEntries(Object.entries(tabInfo).map(([id, [label]]) => [id, label]));
        const moduleOf = (id) => ownModules.find((module) => module.id === tabModuleId(id));
        const tabs = layout.order.filter((id) => (tabInfo[id] && shownTab(id)) || moduleOf(id)).map((id) => tabInfo[id] ? [id, ...tabInfo[id]] : [id, moduleOf(id).name, null, true]);
        const pinSelect = (module) => <ModuleTabToggle layout={layout} moduleId={module.id} onChange={(next) => saveLayout(project.id, next)} />;
        const tabModule = moduleOf(tab);
        return (
          <article className="project-card pw-workspace" key={project.id}>
            <header className="pw-head">
              <ProjectIcon project={project} />
              <span className="pw-head-title"><strong>{project.name}{project.canEdit === false ? <b className="shared-chip" title={tr("Projet partagé par {0}", project.owner?.name || "autre profil")}>⇄ {project.owner?.name || tr("partagé")}</b> : null}</strong><small>{project.rootPath || tr("Dossiers propres aux agents")}</small></span>
              <span className="pw-head-actions">
                <button type="button" className="ghost" onClick={onShowAllProjects}>{tr("← Tous les projets")}</button>
                <button type="button" className="ghost mobile-project-switch" onClick={() => window.dispatchEvent(new Event("noyau:choose-project"))}>{tr("Changer de projet")}</button>
                <button type="button" className="ghost pw-head-tool" onClick={() => onOpenMap?.(project.id, "room")}><AppIcon name="people" size={14}/>{tr("Échanges")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" onClick={() => onOpenMap?.(project.id)}><AppIcon name="map" size={14}/>{tr("Carte")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" title={tr("Éditeur, SSH ou clone")} onClick={() => setRemoteProject(project.id)}><AppIcon name="external" size={14}/>{tr("Travailler dessus")}</button>
                {project.canEdit !== false && <button type="button" className={`ghost pw-head-tool pw-head-desk pw-share${project.shared ? " is-shared" : ""}`} aria-label={tr("Partager le projet {0}", project.name)} title={project.shared ? tr("Projet partagé avec d'autres utilisateurs") : tr("Partager le projet")} onClick={() => setShareProject(project)}><AppIcon name={project.shared ? "people" : "share"} size={14}/>{project.shared ? tr("Partagé") : tr("Partager")}</button>}
                {project.canEdit !== false && <button type="button" className="ghost pw-head-desk" onClick={() => onEdit(project.id)}>{tr("Éditer")}</button>}
                {/* Delete lives in the menu, never as a bare glyph; on phone the menu also takes Carte, Partager and Éditer. */}
                <button type="button" className={`ghost pw-head-more${project.canEdit === false ? " pw-head-phone" : ""}`} aria-label={tr("Plus d'actions")} title={tr("Plus d'actions")} aria-haspopup="menu" aria-expanded={headMenu?.projectId === project.id} onClick={(event) => setHeadMenu({ projectId: project.id, anchor: event.currentTarget })}><AppIcon name="more" size={16}/></button>
              </span>
            </header>
            <ProjectTabBar label={tr("Sections de {0}", project.name)} active={tab}>{tabs.map(([id, label, badge, isModule]) => <button type="button" key={id} className={isModule ? "pw-tab-module" : undefined} aria-pressed={tab === id} onClick={() => { setOrganizing(null); openMobileProjectSection(project.id, id); }}>{label}{badge ? <b className={String(badge).startsWith("!") ? "bad" : ""}>{String(badge).replace("!", "")}</b> : null}</button>)}<button type="button" className="pw-tabs-organize" aria-pressed={organizing === project.id} onClick={() => setOrganizing((current) => current === project.id ? null : project.id)} title={tr("Organiser les onglets")} aria-label={tr("Organiser les onglets")}><AppIcon name="settings" size={14}/></button></ProjectTabBar>
            {layoutError && <p className="form-error">{layoutError}</p>}
            {organizing === project.id && <ProjectLayoutEditor layout={layout} labels={tabLabels} modules={ownModules} shown={shownTab} onToggleSection={(id, on) => saveLayout(project.id, setTabShown(layout, id, on))} onChange={(next) => saveLayout(project.id, next)} onReset={() => saveLayout(project.id, {})} onClose={() => setOrganizing(null)} />}
            {tabModule && <ProjectTabPanel key={tab}><div className="project-module-list pw-module-tab"><ProjectModule module={tabModule} {...moduleProps} /></div></ProjectTabPanel>}
            {tab === "overview" && <ProjectTabPanel key="overview">
              <div className="pw-tiles">
                <button type="button" onClick={() => openMobileProjectSection(project.id, "agents")}><b>{stats.agents}</b><span>{trPlural(stats.agents, "agent", "agents")}</span><small>{stats.working ? `${stats.working} ${tr("en cours")}` : tr("au repos")}</small></button>
                <button type="button" onClick={() => onOpenTodos?.(project.id)}><b>{stats.openTodos}</b><span>{trPlural(stats.openTodos, "tâche", "tâches")}</span><small>{tr("à faire")}</small></button>
                {shownTab("modules") && <button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}><b>{stats.activeModules}/{stats.modules}</b><span>{tr("modules actifs")}</span><small className={stats.alerts ? "bad" : ""}>{stats.alerts ? tr("{0} à vérifier", stats.alerts) : tr("tout va bien")}</small></button>}
                {shownTab("budget") && <button type="button" onClick={() => openMobileProjectSection(project.id, "budget")}><b>{projectMonthlyBudget(project).toLocaleString(LOCALE, { maximumFractionDigits: 0 })} €</b><span>{tr("budget")}</span><small>{tr("par mois")}</small></button>}
                {shownTab("planning") && <button type="button" onClick={() => openMobileProjectSection(project.id, "planning")}><b>{decisions}</b><span>{trPlural(decisions, "décision", "décisions")}</span><small className={decisions ? "warn" : ""}>{decisions ? tr("à prendre") : tr("rien à trancher")}</small></button>}
              </div>
              {groups.attention.length > 0 && <section className="pw-now">
                <h3>{tr("À vérifier")}</h3>
                {groups.attention.map((module) => <button type="button" key={module.id} className="bad" onClick={() => openMobileProjectSection(project.id, "modules")}><i /><span>{module.name}</span><small>{module.setup?.status === "required" ? tr("Configuration requise") : tr("En échec")}</small></button>)}
              </section>}
              <div className={`pw-overview${shownTab("modules") ? "" : " single"}`}>
                <section className="pw-overview-box">
                  <header><h3>{tr("Agents")}</h3>{project.access !== "read" && <span className="pw-overview-actions"><button type="button" onClick={() => setTeamProject(project)}><AppIcon name="people" size={13}/>{tr("Équipe")}</button><button type="button" onClick={() => onNewAgent?.(project.id)}><AppIcon name="plus" size={13}/>{tr("Agent")}</button></span>}</header>
                  <div className="pw-overview-agents">
                    {renderTeamGroups([...busyAgents, ...agents.filter((session) => !busyAgents.includes(session))], (session) => <button type="button" key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span>{session.favorite && <i className="favorite-star">★</i>}{session.name}</span><small><i className={`agent-state-dot ${session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available"}`} />{tr(session.agentStatus?.label || "Disponible")}</small></button>)}
                    {!agents.length && <p className="project-empty">{tr("Aucun agent rattaché.")}</p>}
                  </div>
                </section>
                {shownTab("modules") && <section className="pw-overview-box">
                  <header><h3>{tr("Modules")}</h3><button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}>{ownModules.length ? tr("Tout voir") : tr("Ajouter un module")}</button></header>
                  <div className="pw-overview-modules">
                    {ownModules.map((module) => <button type="button" key={module.id} onClick={() => openMobileProjectSection(project.id, "modules")}><i className={`module-card-dot ${module.state || (module.setup?.status === "required" ? "failed" : "ready")}`} /><span>{module.name}</span><small>{module.environment === "production" ? { active: tr("Actif"), inactive: tr("Arrêté"), failed: tr("En échec") }[module.state] || "" : tr("Outil")}</small></button>)}
                    {!ownModules.length && <p className="project-empty">{tr("Aucun module installé pour ce projet.")}</p>}
                  </div>
                </section>}
              </div>
              <ProjectTeams project={project} api={api} />
              </ProjectTabPanel>}
            {tab === "agents" && <ProjectTabPanel key="agents"><div className="project-agents">
              {renderTeamGroups(agents, (session) => <button key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span><strong>{session.favorite && <i className="favorite-star">★</i>}{session.name}</strong><small><i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} /> {assistantMeta[session.assistant]?.label} · {tr(session.agentStatus?.label || "Disponible")}</small></span><b>›</b></button>)}
              {!agents.length && <span className="project-empty">{tr("Aucun agent rattaché.")}</span>}
            </div><div className="pw-secondary"><ProjectReporting project={project} agents={agents} todos={projectTodos} onRefresh={onRefresh} /></div></ProjectTabPanel>}
            {tab === "modules" && <ProjectTabPanel key="modules">
              {moduleGroup(tr("À vérifier"), groups.attention, pinSelect)}
              {moduleGroup(tr("Production"), groups.production, pinSelect)}
              {moduleGroup(tr("Outils"), groups.tools, pinSelect)}
              {groups.proposals.length > 0 && <section className="pw-module-group"><h3>{tr("À ajouter")}</h3><div className="project-module-list">{groups.proposals.map(proposalButton)}</div></section>}
              {!ownModules.length && !ownProposals.length && <div className="pw-section-empty"><strong>{tr("Aucun module pour ce projet")}</strong><p>{tr("Un module décrit un service du projet (site, API, build, suivi de bugs…) : Noyau le surveille et les agents peuvent le lancer. Demande à un agent du projet d'en créer un dans .noyau/modules ; il apparaîtra ici, prêt à ajouter.")}</p></div>}
            </ProjectTabPanel>}
            {tab === "planning" && <ProjectTabPanel key="planning"><React.Suspense fallback={<LazyViewLoading />}><ProjectTracking project={project} api={api} onOpenAgent={onOpenAgent} storageKey={profileCacheKey(`planification-open-${project.id}`)} publications={hasPlanning ? <ProjectPlanning project={project} nested /> : null} /></React.Suspense></ProjectTabPanel>}
            {tab === "budget" && <ProjectTabPanel key="budget"><ProjectBudgetSection project={project} onRefresh={onRefresh} /></ProjectTabPanel>}
            {tab === "files" && <ProjectTabPanel key="files"><ProjectFilesSection project={project} agents={agents} onOpenAgent={onOpenAgent} startOpen /></ProjectTabPanel>}
            {tab === "vault" && <ProjectTabPanel key="vault"><React.Suspense fallback={<LazyViewLoading />}><VaultView api={api} project={project} /></React.Suspense></ProjectTabPanel>}
            {tab === "chat" && <ProjectTabPanel key="chat"><ProjectChat project={project} api={api} /></ProjectTabPanel>}
          </article>
        );
      })}
      {headMenu && (() => {
        const project = projects.find((item) => item.id === headMenu.projectId);
        if (!project) return null;
        const editable = project.canEdit !== false;
        const groups = [
          { id: "tools", items: [
            { id: "map", icon: "map", label: tr("Carte"), phoneOnly: true, onSelect: () => onOpenMap?.(project.id) },
            { id: "remote", icon: "external", label: tr("Travailler dessus"), detail: tr("Éditeur, SSH ou clone"), phoneOnly: true, onSelect: () => setRemoteProject(project.id) },
            editable && { id: "share", icon: project.shared ? "people" : "share", label: project.shared ? tr("Partagé") : tr("Partager"), detail: project.shared ? tr("Projet partagé avec d'autres utilisateurs") : null, phoneOnly: true, onSelect: () => setShareProject(project) },
            editable && { id: "edit", icon: "edit", label: tr("Éditer"), phoneOnly: true, onSelect: () => onEdit(project.id) },
          ] },
          { id: "danger", items: [editable && { id: "delete", icon: "trash", label: tr("Supprimer le projet"), tone: "danger", onSelect: () => onDelete(project) }] },
        ];
        return <ThreadMenu open anchor={headMenu.anchor} onClose={() => setHeadMenu(null)} label={tr("Actions du projet {0}", project.name)} title={project.name} subtitle={project.rootPath || null} groups={groups} />;
      })()}
      {teamProject && <TeamLaunchDialog renderProjectIcon={(project) => <ProjectIcon project={project} small />} project={teamProject} api={api} onClose={() => setTeamProject(null)} onCreated={() => onRefresh?.()} />}
      {projectShareDialog}
      {remoteProject && <RemoteAccessDialog api={api} kind="project" id={remoteProject} onClose={() => setRemoteProject(null)} />}
    </div>
  );
}

// A tab shows one section at a time, so its accordion has nothing left to hide.
function ProjectTabPanel({ children }) {
  const node = React.useRef(null);
  React.useLayoutEffect(() => { node.current?.querySelectorAll(":scope > details").forEach((detail) => { detail.open = true; }); });
  return <div className="pw-panel" ref={node}>{children}</div>;
}

function BankingPanel({ banks, month, onSynced }) {
  const callbackUrl = `${location.origin}/api/finance/banking/callback`;
  const [status, setStatus] = useState(null);
  const [institutions, setInstitutions] = useState({});
  const [selected, setSelected] = useState({});
  const [config, setConfig] = useState({ appId: "", redirectUrl: callbackUrl, privateKey: "" });
  const [busy, setBusy] = useState("");
  const [cooldown, setCooldown] = useCountdown();
  const [error, setError] = useState(() => new URLSearchParams(location.search).get("bankError") || "");

  const load = useCallback(async () => {
    try {
      const next = await api("/api/finance/banking/status");
      setStatus(next);
      setConfig((current) => ({ ...current, appId: next.appId || current.appId, redirectUrl: next.redirectUrl || callbackUrl }));
      if (next.configured) {
        const response = await api("/api/finance/banking/institutions");
        setInstitutions(response.institutions);
        setSelected((current) => Object.fromEntries(Object.entries(response.institutions).map(([id, options]) => [id, current[id] || options[0]?.name || ""])));
      }
    } catch (reason) {
      if (reason.status === 429) setCooldown(reason.retryAfter || 60);
      setError(reason.message);
    }
  }, [callbackUrl]);

  useEffect(() => { load(); }, [load]);

  async function saveConfig(event) {
    event.preventDefault();
    setBusy("config");
    setError("");
    try {
      const body = { appId: config.appId.trim(), redirectUrl: config.redirectUrl.trim() };
      if (config.privateKey) body.privateKey = config.privateKey;
      await api("/api/finance/banking/config", { method: "PATCH", body: JSON.stringify(body) });
      setConfig((current) => ({ ...current, privateKey: "" }));
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function readKey(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 16_384) {
      setError(tr("Clé PEM trop grande."));
      event.target.value = "";
      return;
    }
    setConfig((current) => ({ ...current, privateKey: "" }));
    try {
      const value = await file.text();
      setConfig((current) => ({ ...current, privateKey: value }));
    } catch {
      setError(tr("Lecture clé PEM impossible."));
    }
  }

  async function connect(bankId) {
    setBusy(bankId);
    setError("");
    try {
      const authorization = await api("/api/finance/banking/connect", { method: "POST", body: JSON.stringify({ bankId, institutionName: selected[bankId] }) });
      location.assign(authorization.url);
    } catch (reason) {
      setError(reason.message);
      setBusy("");
    }
  }

  async function sync(bankId = null) {
    setBusy(bankId || "sync");
    setError("");
    try {
      await api("/api/finance/banking/sync", { method: "POST", body: JSON.stringify({ bankId, month }) });
      await load();
      await onSynced();
    } catch (reason) {
      if (reason.status === 429) setCooldown(reason.retryAfter || 60);
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function disconnect(bankId) {
    if (!await noyauConfirm(tr("Délier cette banque ? Opérations déjà importées restent locales."), { tone: "danger", confirmLabel: tr("Délier") })) return;
    setBusy(bankId);
    try {
      await api(`/api/finance/banking/connections/${encodeURIComponent(bankId)}`, { method: "DELETE" });
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="panel bank-connectors">
      <div className="panel-head"><div><h3>{tr("Connexions bancaires")}</h3><p>{tr("Enable Banking · clé privée protégée localement par fichier 0600")}</p></div><span className={status?.configured ? "ready" : "pending"}>{status?.configured ? tr("PRÊT") : tr("À CONFIGURER")}</span></div>
      {error && <p className="bank-error">{error}</p>}
      <details className="bank-config" open={!status?.configured}>
        <summary><span><i aria-hidden="true"><AppIcon name="settings" size={16}/></i>{tr("Réglages Enable Banking")}</span><small>{status?.configured ? (status?.keyStored ? tr("Clé stockée") : tr("Clé à charger")) : tr("À configurer")}</small><b>›</b></summary>
        <form onSubmit={saveConfig}>
          <p>{tr("URL VPN HTTPS fonctionne directement: retour bancaire arrive dans navigateur du téléphone connecté au VPN. Aucun relais public ni exposition dashboard. Enregistre URL exacte, puis charge clé privée RSA PEM.")}</p>
          <label><span>{tr("Application ID")}</span><input value={config.appId} onChange={(event) => setConfig({ ...config, appId: event.target.value })} required autoComplete="off" placeholder="ID application" /></label>
          <label className="wide"><span>{tr("URL retour à enregistrer")}</span><input value={config.redirectUrl} onChange={(event) => setConfig({ ...config, redirectUrl: event.target.value })} required inputMode="url" /></label>
          <label className="wide bank-key-file"><span>{tr("Clé privée RSA (.pem)")}</span><input type="file" accept=".pem,.key,text/plain" onChange={readKey} required={!status?.keyStored} /><small>{config.privateKey ? tr("Clé chargée, prête à enregistrer") : status?.keyStored ? "Clé déjà stockée; laisse vide pour conserver" : tr("Clé requise")}</small></label>
          <a className="ghost bank-account-link" href="https://enablebanking.com/sign-in/" target="_blank" rel="noreferrer">{tr("Ouvrir Enable Banking")}</a>
          <button className="primary" disabled={busy === "config"}>{busy === "config" ? tr("Vérification…") : tr("Enregistrer et vérifier")}</button>
        </form>
      </details>
      {status?.configured && <div className="bank-toolbar"><small>{status.connections.length} {trPlural(status.connections.length, "banque", "banques")}{" "}{trPlural(status.connections.length, "liée", "liées")}{cooldown > 0 ? ` · attente ${cooldown}s` : ""}</small>{status.connections.length > 0 && <button className="ghost" onClick={() => sync()} disabled={Boolean(busy) || cooldown > 0}>{busy === "sync" ? tr("Synchronisation…") : cooldown > 0 ? tr("Réessayer dans {0}s", cooldown) : tr("Tout synchroniser")}</button>}</div>}
      <div className="bank-list">{banks.map((bank) => {
        const connection = status?.connections.find(({ bankId }) => bankId === bank.id);
        const options = institutions[bank.id] || [];
        return <article key={bank.id}><i>{bank.name[0]}</i><span><strong>{bank.name}</strong><small>{connection ? `${connection.accountCount} compte · synchro ${connection.lastSyncAt ? new Date(connection.lastSyncAt).toLocaleDateString(LOCALE) : "jamais"}` : bank.access}</small></span>{options.length > 1 && !connection && <select value={selected[bank.id] || ""} onChange={(event) => setSelected({ ...selected, [bank.id]: event.target.value })}>{options.map((option) => <option key={option.name}>{option.name}</option>)}</select>}{connection ? <div className="bank-actions"><button onClick={() => sync(bank.id)} disabled={Boolean(busy) || cooldown > 0}>{tr("Synchroniser")}</button><button onClick={() => disconnect(bank.id)} disabled={Boolean(busy)}>{tr("Délier")}</button></div> : <button onClick={() => connect(bank.id)} disabled={Boolean(busy) || !options.length}>{busy === bank.id ? tr("Ouverture…") : options.length ? tr("Lier cette banque") : tr("Indisponible")}</button>}</article>;
      })}</div>
    </section>
  );
}

function BudgetMenu({ onView }) {
  return (
    <details className="finance-more">
      <summary aria-label={tr("Ouvrir menu Budget")} title={tr("Menu Budget")}>＋</summary>
      <nav>
        <button onClick={() => onView("finance-transactions")}><span>±</span><b>{tr("Opérations")}</b><small>{tr("Saisie et historique")}</small></button>
        <button onClick={() => onView("finance-modules")}><span>◇</span><b>{tr("Modules financiers")}</b><small>{tr("Actifs, charges, enveloppes")}</small></button>
        <button onClick={() => onView("finance-banking")}><span>⌁</span><b>{tr("Connexions bancaires")}</b><small>{tr("Comptes, Enable Banking, synchronisation")}</small></button>
      </nav>
    </details>
  );
}

function FinanceAgentDock({ month, onExpand, onChanged }) {
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  async function send(event) {
    event.preventDefault();
    const content = message.trim();
    if (!content || sending) return;
    setSending(true);
    setReply(tr("Codex analyse budget et historique…"));
    try {
      const response = await api("/api/finance/agent/message", { method: "POST", body: JSON.stringify({ message: content, month }) });
      setReply(response.reply);
      setMessage("");
      await onChanged?.();
    } catch (error) {
      setReply(`Erreur: ${error.message}`);
    } finally {
      setSending(false);
    }
  }
  return createPortal(
    <aside className="finance-agent-dock">
      <header><span><i />{tr("Agent finances · Codex")}</span><button onClick={onExpand} aria-label={tr("Agrandir Agent finances")} title={tr("Agrandir")}>↗</button></header>
      {reply && <p>{reply}</p>}
      <form onSubmit={send}><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder={tr("Parler budget, charges, prévisions…")} maxLength="1000" enterKeyHint="send" /><button disabled={sending || !message.trim()}>{sending ? "…" : "↑"}</button></form>
    </aside>,
    document.body,
  );
}

function settingsForm(settings) {
  if (!settings) return null;
  return {
    ...settings,
    savingsGoal: String(settings.savingsGoal || ""),
    safetyBuffer: String(settings.safetyBuffer || ""),
    budgets: Object.fromEntries(Object.entries(settings.budgets || {}).map(([id, value]) => [id, String(value || "")])),
  };
}

function FinanceAdvicePanel({ month }) {
  const [state, setState] = useState(() => cachedView(`insights-${month}`) || { insights: [], headline: "", generatedAt: null, provider: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/finance/insights?month=${encodeURIComponent(month)}`).then((next) => {
      setState(next);
      storeView(`insights-${month}`, next);
    }).catch(() => {});
  }, [month]);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const next = await api("/api/finance/insights", { method: "POST", body: JSON.stringify({ month }) });
      setState(next);
      storeView(`insights-${month}`, next);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const providerLabel = state.provider === "claude" ? tr("Claude") : state.provider === "codex" ? tr("Codex") : null;
  return (
    <section className="panel finance-advice">
      <div className="panel-head">
        <div><h3>{tr("Conseils IA")}</h3><p>{state.generatedAt ? `${providerLabel} · ${new Date(state.generatedAt).toLocaleString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : tr("Analyse à la demande, agent selon quota disponible")}</p></div>
        <button className="ghost" onClick={refresh} disabled={busy}>{busy ? tr("Analyse…") : state.generatedAt ? tr("Actualiser") : tr("Analyser")}</button>
      </div>
      {error && <p className="finance-error">{error}</p>}
      {state.headline && <p className="advice-headline">{state.headline}</p>}
      <div className="advice-list">
        {state.insights.map((item) => (
          <article className={`advice-${item.impact}`} key={item.title}>
            <header><strong>{item.title}</strong>{Number.isFinite(item.amount) && item.amount !== null && <b>{euro(item.amount)}</b>}</header>
            <p>{item.detail}</p>
            <small>→ {item.action}</small>
          </article>
        ))}
        {!state.insights.length && !busy && <p className="finance-empty">{tr("Aucune analyse encore. Lance-la quand tu veux un vrai avis chiffré.")}</p>}
        {busy && <p className="finance-empty">{tr("L'agent lit le mois complet, compte 30 à 60 secondes.")}</p>}
      </div>
    </section>
  );
}

function FinanceView({ onView }) {
  const today = localIsoDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState(() => cachedView(`finance-${today.slice(0, 7)}`));
  const [settings, setSettings] = useState(() => settingsForm(cachedView(`finance-${today.slice(0, 7)}`)?.settings));
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [syncCooldown, setSyncCooldown] = useCountdown();
  const [showPlanned, setShowPlanned] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const known = cachedView(`finance-${month}`);
      if (known) {
        setData(known);
        setSettings((current) => current || settingsForm(known.settings));
      }
      const payload = await api(`/api/finance?month=${encodeURIComponent(month)}`);
      setData(payload);
      storeView(`finance-${month}`, payload);
      setSettings(settingsForm(payload.settings));
    } catch (reason) {
      if (reason.status === 429) setSyncCooldown(reason.retryAfter || 60);
      setError(reason.message);
    }
  }, [month]);

  useEffect(() => { load(); }, [load]);

  function shiftMonth(offset) {
    const [year, value] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year, value - 1 + offset, 1));
    setMonth(next.toISOString().slice(0, 7));
  }

  async function updateBudget() {
    setUpdating(true);
    setError("");
    try {
      const payload = await api("/api/finance/banking/sync", {
        method: "POST",
        body: JSON.stringify({ month }),
      });
      setData(payload.finance);
      setUpdatedAt(new Date());
    } catch (reason) {
      if (reason.status === 429) setSyncCooldown(reason.retryAfter || 60);
      setError(reason.message);
    } finally {
      setUpdating(false);
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = await api("/api/finance/settings", {
        method: "PATCH",
        body: JSON.stringify({
          month,
          savingsGoal: Number(settings.savingsGoal || 0),
          safetyBuffer: Number(settings.safetyBuffer || 0),
          emergencyMonths: Number(settings.emergencyMonths),
          budgets: Object.fromEntries(Object.entries(settings.budgets).map(([id, value]) => [id, Number(value || 0)])),
        }),
      });
      setData(payload);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSaving(false);
    }
  }

  function useRealisticBudgets() {
    setSettings((current) => ({
      ...current,
      budgets: Object.fromEntries(data.categories.map((category) => {
        const suggestion = summary.monthlyPlan.categoryLimits[category.id] || 0;
        return [category.id, String(suggestion || current.budgets[category.id] || "")];
      })),
    }));
  }

  const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  if (!data || !settings) return <div className="page finance-page"><section className="hero-row"><div><p className="eyebrow">{tr("ARGENT")}</p><h1>{tr("Finances")}</h1><p className="muted">{error || tr("Chargement données locales…")}</p></div></section></div>;
  const { summary } = data;
  const confidenceLabel = { low: "provisoire", medium: "correcte", high: "solide" }[summary.dataConfidence] || "provisoire";
  const plannedCategories = data.categories.map((category) => ({ ...category, ...summary.categoryPlans[category.id] })).filter(({ remaining }) => remaining > 0).sort((a, b) => b.remaining - a.remaining);
  const monthExpenseTransactions = data.transactions.filter((transaction) => !transaction.excluded && transaction.amount < 0);
  const spentCategories = data.categories.map((category) => ({
    category,
    spent: summary.spentByCategory[category.id] || 0,
    transactions: monthExpenseTransactions.filter((transaction) => transaction.category === category.id).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)),
  })).filter(({ spent, transactions }) => spent > 0 || transactions.length).sort((a, b) => b.spent - a.spent);
  return (
    <div className="page finance-page has-finance-dock">
      <section className="hero-row finance-hero">
        <div><p className="eyebrow">{tr("ARGENT · DONNÉES LOCALES")}</p><h1>{tr("Budget")}</h1><p className="muted">{tr("Objectif: épargner sans perdre vue du reste à vivre.")}</p><p className="finance-sync-line">{bankSyncLabel(data.banking)}</p></div>
        <div className="finance-hero-actions"><BudgetMenu onView={onView} /><button className={`finance-refresh ${updating ? "updating" : ""}`} onClick={updateBudget} disabled={updating || syncCooldown > 0} aria-label={syncCooldown > 0 ? tr("Synchronisation disponible dans {0} secondes", syncCooldown) : tr("Mettre à jour depuis banques")} title={syncCooldown > 0 ? tr("Réessayer dans {0}s", syncCooldown) : updatedAt ? tr("À jour à {0}", updatedAt.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })) : tr("Mettre à jour depuis banques")}><span aria-hidden="true">↻</span>{syncCooldown > 0 && <small>{syncCooldown}</small>}</button><div className="month-switch"><button onClick={() => shiftMonth(-1)} aria-label={tr("Mois précédent")}>‹</button><strong>{monthName}</strong><button onClick={() => shiftMonth(1)} aria-label={tr("Mois suivant")}>›</button></div></div>
      </section>

      {error && <p className="finance-error">{error}</p>}

      <nav className="finance-shortcuts" aria-label={tr("Navigation Budget")}>
        <button onClick={() => onView("finance-modules")}><span>◇</span><b>{tr("Modules financiers")}</b><small>{data.modules.length}{" "}{tr("actifs/configurables · LEP, PEA, loyer, transferts")}</small><i>›</i></button>
        <button onClick={() => onView("finance-transactions")}><span>±</span><b>{tr("Opérations")}</b><small>{data.transactions.length}{" "}{tr("ce mois · détail et saisie")}</small><i>›</i></button>
      </nav>

      <section className="finance-metrics">
        <article className={summary.currentCash >= 0 ? "positive cash-metric" : "negative cash-metric"}><small>{tr("SOLDE COMPTES COURANTS")}</small><strong>{euro(summary.currentCash)}</strong><span>{summary.currentAccounts.length} {trPlural(summary.currentAccounts.length, "compte", "comptes")} {trPlural(summary.currentAccounts.length, "bancaire", "bancaires")}</span></article>
        <button className="planned-metric" onClick={() => setShowPlanned((value) => !value)} aria-expanded={showPlanned}><small>{tr("ENCORE PRÉVU")}</small><strong>{euro(summary.remainingPlannedExpenses)}</strong><span>{tr("Détail par catégorie")}{" "}{showPlanned ? "↑" : "↓"}</span></button>
        <button className="budget-month-metric" aria-controls="current-accounts-panel" onClick={() => { const panel = document.getElementById("current-accounts-panel"); if (!panel) return; panel.open = true; panel.scrollIntoView({ behavior: "smooth", block: "start" }); }}><small>{tr("BUDGET DU MOIS")}</small><strong>{euro(summary.expenses)}</strong><span>{tr("Payés ·")}{" "}{euro(summary.projectedExpenses)}{" "}{tr("prévus ›")}</span></button>
        <article className={summary.safeToSpend > 0 ? "positive safe-metric" : "negative safe-metric"}><small>{tr("ENCORE DÉPENSABLE")}</small><strong>{euro(summary.safeToSpend)}</strong><span>{euro(summary.dailyAllowance)}{" "}{tr("/ jour sans toucher réserves")}</span></article>
      </section>

      {showPlanned && <section className="panel planned-breakdown">
        <div className="panel-head"><div><h3>{tr("Dépenses encore prévues")}</h3><p>{tr("Projection restante, jamais déjà dépensée")}</p></div><b>{euro(summary.remainingPlannedExpenses)}</b></div>
        <div>{plannedCategories.map((category) => <article key={category.id}><span><strong>{category.label}</strong><small>{euro(category.spent)}{" "}{tr("déjà dépensés ·")}{" "}{category.budget ? `budget ${euro(category.budget)}` : category.recurringExpected > category.spent ? tr("charge connue {0}", euro(category.recurringExpected)) : category.essential ? tr("historique {0} + rythme réel", euro(category.historicalAverage)) : tr("rythme réel du mois")}</small></span><b>+ {euro(category.remaining)}</b></article>)}{!plannedCategories.length && <p className="finance-empty">{tr("Aucune dépense supplémentaire projetée.")}</p>}</div>
        <footer>{tr("Total mois probable:")}{" "}{euro(summary.projectedExpenses)}{" "}{tr("= réel")}{" "}{euro(summary.expenses)}{" "}{tr("+ encore prévu")}{" "}{euro(summary.remainingPlannedExpenses)}.</footer>
      </section>}

      <details className="panel current-accounts foldable" id="current-accounts-panel">
        <summary className="panel-head"><div><h3>{tr("Comptes courants")}</h3><p>{tr("Soldes bancaires réels · placements exclus")}</p></div><b>{euro(summary.currentCash)}</b><i>›</i></summary>
        <div className="current-account-grid">{summary.currentAccounts.map((account) => <article key={`${account.bank}-${account.name}`}><span><strong>{account.bank}</strong><small>{account.name}{" "}{tr("· actualisé")}{" "}{account.balanceAt ? new Date(account.balanceAt).toLocaleDateString(LOCALE) : tr("date inconnue")}</small></span><b className={account.balance >= 0 ? "positive" : "negative"}>{euro(account.balance)}</b></article>)}{!summary.currentAccounts.length && <p className="finance-empty">{tr("Aucun solde bancaire disponible.")}</p>}</div>
        <section className="account-month-budget">
          <header><span><strong>{tr("Budget du mois")}</strong><small>{monthExpenseTransactions.length} {trPlural(monthExpenseTransactions.length, "paiement", "paiements")}{" "}{tr("· transferts exclus")}</small></span><div><b>{euro(summary.expenses)}{" "}{tr("payés")}</b><button className="ghost" onClick={useRealisticBudgets}>{tr("Limites réalistes")}</button></div></header>
          <div className="budget-list">
            {spentCategories.map(({ category, spent, transactions: categoryTransactions }) => {
              const budget = Number(settings.budgets[category.id] || 0);
              const plan = summary.categoryPlans[category.id];
              const limit = budget || summary.monthlyPlan.categoryLimits[category.id];
              const ratio = limit ? Math.round((spent / limit) * 100) : 0;
              return <details className="budget-category" key={category.id}><summary className="budget-row"><span><strong>{category.label}{plan.essential && <em>essentiel</em>}</strong><small>{euro(spent)}{" "}{tr("payé ·")}{" "}{euro(plan.projected)}{" "}{tr("prévu ·")}{" "}{limit ? `${euro(limit)} limite` : tr("sans limite")}</small></span><div><i style={{ width: `${Math.min(100, ratio)}%` }} className={ratio >= 100 ? "over" : ratio >= 80 ? "near" : ""} /></div><b>{categoryTransactions.length} ›</b></summary><div className="category-transactions">{categoryTransactions.map((transaction) => <article key={transaction.id}><span><strong>{transaction.description}</strong><small>{operationDate(transaction)} · {transaction.account}</small></span><b>− {euro(Math.abs(transaction.amount))}</b></article>)}</div></details>;
            })}
            {!spentCategories.length && <p className="finance-empty">{tr("Aucune dépense payée ce mois.")}</p>}
          </div>
        </section>
      </details>

      <details className="panel monthly-targets foldable">
        <summary className="panel-head"><div><h3>{tr("Plan mensuel conseillé")}</h3><p>{tr("Répartition du salaire")}{" "}{euro(summary.monthlyPlan.income)}</p></div><b>{tr("ÉPARGNER")}{" "}{euro(summary.monthlyPlan.recommendedSavings)}</b><i>›</i></summary>
        <p className="plan-equation">{euro(summary.monthlyPlan.fixedCosts)}{" "}{tr("charges +")}{" "}{euro(summary.monthlyPlan.flexibleLimit)}{" "}{tr("dépenses courantes +")}{" "}{euro(summary.monthlyPlan.recommendedSavings)}{" "}{tr("épargne +")}{" "}{euro(summary.monthlyPlan.unallocated)}{" "}{tr("libre =")}{" "}{euro(summary.monthlyPlan.income)}{" "}{tr("de salaire. Le coussin de")}{" "}{euro(summary.monthlyPlan.safetyBuffer)}{" "}{tr("est un stock déjà en banque, il ne se prélève pas chaque mois.")}</p>
        <div className="monthly-target-grid">
          <article><small>{tr("CHARGES FIXES")}</small><strong>{euro(summary.monthlyPlan.fixedCosts)}</strong><span>{tr("Logement, contrats, taxes")}</span></article>
          <article><small>{tr("VIREMENT")}{" "}{summary.monthlyPlan.flexibleAccount.toUpperCase()}</small><strong>{euro(summary.monthlyPlan.flexibleLimit)}</strong><span>{tr("Plafond dépenses courantes")}</span></article>
          <article className="positive"><small>{tr("ÉPARGNE AUTOMATIQUE")}</small><strong>{euro(summary.monthlyPlan.recommendedSavings)}</strong><span>{tr("Objectif soutenable calculé")}</span></article>
          <article><small>{tr("NON ALLOUÉ")}</small><strong>{euro(summary.monthlyPlan.unallocated)}</strong><span>{tr("Marge restante du salaire")}</span></article>
        </div>
        <details><summary>{tr("Charges fixes retenues ·")}{" "}{euro(summary.monthlyPlan.fixedCosts)} <b>›</b></summary><div className="monthly-limit-list fixed-charge-list">{summary.monthlyPlan.fixedChargeBreakdown.map((item) => {
          const category = data.categories.find(({ id }) => id === item.category);
          const basis = item.basis === "budget" ? tr("budget configuré") : item.basis === "configured" ? tr("charge configurée") : tr("médiane 3 mois");
          return <article key={item.category}><span><strong>{category?.label || item.category}</strong><small>{basis}{" "}{tr("· ce mois")}{" "}{euro(item.current)}{item.contracts.length ? ` · ${item.contracts.map(({ name }) => name).join(", ")}` : ""}</small></span><b>{euro(item.amount)}</b></article>;
        })}</div></details>
        <details><summary>{tr("Voir limites fixes + enveloppe")}{" "}<b>›</b></summary><div className="monthly-limit-list">{data.categories.filter(({ id }) => summary.monthlyPlan.categoryLimits[id] > 0).map((category) => <article key={category.id}><span>{category.label}</span><b>{euro(summary.monthlyPlan.categoryLimits[category.id])}</b></article>)}</div></details>
        <details><summary>{tr("Récurrents détectés ·")}{" "}{summary.detectedRecurring.length} <b>›</b></summary><div className="monthly-limit-list">{summary.detectedRecurring.map((item) => <article key={item.id}><span>{item.name}<small>{data.categories.find(({ id }) => id === item.category)?.label || tr("Autres")} · {item.months} mois</small></span><b>{euro(item.monthlyNet)}{" "}{tr("/ mois")}</b></article>)}</div></details>
        {summary.spendingEnvelopes[0] && <footer>{summary.spendingEnvelopes[0].name}{tr(": médiane historique")}{" "}{euro(summary.spendingEnvelopes[0].historicalMedian)}{" "}{tr("· plafond conseillé −10%")}{" "}{euro(summary.spendingEnvelopes[0].recommendedFunding)}{" "}{tr("· toutes dépenses variables passent ici; achat ailleurs s’ajoute au plafond.")}</footer>}
      </details>

      <details className="panel spending-plan foldable">
        <summary className="panel-head"><div><h3>{tr("Calcul réaliste")}</h3><p>{tr("Chaque euro protégé avant dépenses libres")}</p></div><span className={`confidence ${summary.dataConfidence}`}>{tr("FIABILITÉ")}{" "}{confidenceLabel.toUpperCase()}</span><i>›</i></summary>
        <div className="spending-plan-body">
          <div className="money-equation">
            <span><small>{summary.incomeSource === "history" ? tr("Salaire estimé · {0} mois", summary.incomeHistoryMonths) : tr("Revenus reçus")}</small><b>{euro(summary.income)}</b></span>
            <span><small>{tr("Déjà dépensé")}</small><b>− {euro(summary.expenses)}</b></span>
            <span><small>{tr("Charges essentielles restantes")}</small><b>− {euro(summary.futureEssentialExpenses)}</b></span>
            <span><small>{tr("Réserve imprévus")}{" "}{summary.safetyBufferAutomatic ? "auto" : "fixe"}</small><b>− {euro(summary.safetyBuffer)}</b></span>
            <span><small>{tr("Épargne soutenable protégée")}</small><b>− {euro(summary.protectedSavings)}</b></span>
            {summary.spendingEnvelopes.map((envelope) => <span key={envelope.id}><small>{envelope.name} restante</small><b className={envelope.remaining < 0 ? "negative" : "positive"}>{envelope.remaining < 0 ? "− " : "+ "}{euro(Math.abs(envelope.remaining))}</b></span>)}
            {summary.flexibleBudgetApplied && <span><small>{tr("Plafond budgets libres")}</small><b>{euro(summary.flexibleBudgetRemaining)}</b></span>}
          </div>
          <div className="month-forecast">
            <small>{tr("PROJECTION FIN DE MOIS")}</small><strong>{euro(summary.projectedExpenses)}</strong><span>{tr("dépenses probables")}</span>
            <div><b className={summary.projectedSavings >= 0 ? "positive" : "negative"}>{summary.projectedSavings >= 0 ? "+" : "−"}{euro(Math.abs(summary.projectedSavings))}</b><small>{summary.projectedSavings >= 0 ? tr("marge avant imprévus") : tr("déficit projeté")}</small></div>
            <p>{summary.historyMonths}{" "}{tr("mois historique ·")}{" "}{summary.transactionCount}{" "}{tr("opérations utiles ·")}{" "}{summary.excludedTransactionCount}{" "}{tr("transferts ignorés")}</p>
          </div>
        </div>
      </details>

      <details className="panel finance-assets foldable">
        <summary className="panel-head"><div><h3>{tr("Actifs suivis")}</h3><p>{summary.assets.source === "banque" ? tr("Soldes réels des livrets et placements") : tr("Épargne disponible et placements bloqués, hors comptes courants")}{summary.savedThisMonth > 0 ? tr(" · {0} placés ce mois", euro(summary.savedThisMonth)) : ""}</p></div><b className="asset-split"><span>{euro(summary.assets.liquid)} dispo</span><em>{euro(summary.assets.invested)} investi</em></b><i>›</i></summary>
        <div>{summary.assets.entries.map((asset) => <article key={asset.id}><span><strong>{asset.name}</strong><small>{asset.bucket === "liquid" ? tr("Disponible") : tr("Investi · non mobilisable")}{asset.institution ? ` · ${asset.institution}` : ""}{asset.source === "banque" ? " · solde bancaire" : ""}{asset.contributions ? ` · ${asset.contributions > 0 ? "+" : "−"}${euro(Math.abs(asset.contributions))} depuis la saisie` : ""}</small></span><b>{euro(asset.amount)}</b></article>)}{!summary.assets.entries.length && <p className="finance-empty">{tr("Aucun actif configuré.")}</p>}</div>
        <footer><button className="ghost" onClick={() => onView("finance-modules")}>{tr("Gérer modules")}</button></footer>
      </details>

      <section className="finance-layout">
        <FinanceAdvicePanel month={month} />

        <details className="panel finance-insights foldable">
          <summary className="panel-head"><div><h3>{tr("Alertes & leviers")}</h3><p>{tr("Repères automatiques, pas conseil financier")}</p></div><b>{summary.warnings.length + summary.recommendations.length}</b><i>›</i></summary>
          <div className="insight-list">
            {summary.warnings.map((warning) => <article className={warning.tone} key={warning.id}><i /><span><strong>{warning.title}</strong><small>{warning.detail}</small></span></article>)}
            {summary.recommendations.map((recommendation, index) => <article className="tip" key={recommendation}><i>{index + 1}</i><span><strong>{tr("Optimisation")}</strong><small>{recommendation}</small></span></article>)}
            {!summary.warnings.length && !summary.recommendations.length && <p className="finance-empty">{tr("Importe opérations pour générer analyse.")}</p>}
          </div>
        </details>
      </section>

      <details className="panel finance-excluded">
        <summary><span><strong>{tr("Virements et mouvements exclus")}</strong><small>{summary.excludedTransactionCount}{" "}{tr("ce mois · non comptés comme revenu ou dépense")}</small></span><b>›</b></summary>
        <div>{data.transactions.filter(({ excluded }) => excluded).map((transaction) => <article key={transaction.id}><span><strong>{transaction.description}</strong><small>{operationDate(transaction)} · {transaction.account} · {exclusionLabel(transaction.exclusionReason)}</small></span><b className={transaction.amount >= 0 ? "income" : "expense"}>{transaction.amount >= 0 ? "+" : "−"}{euro(Math.abs(transaction.amount))}</b></article>)}{!summary.excludedTransactionCount && <p className="finance-empty">{tr("Aucun mouvement exclu.")}</p>}</div>
      </details>

      <section className="finance-forms">
        <form className="panel finance-settings" onSubmit={saveSettings}>
          <details className="finance-settings-fold" open={false}>
          <summary className="panel-head"><div><h3>{tr("Plan mensuel")}</h3><p>{tr("Base calcul épargne")}</p></div><i>›</i></summary>
          <div className="finance-form-grid">
            <label><span>{tr("Objectif épargne / mois")}</span><input type="number" min="0" step="0.01" value={settings.savingsGoal} onChange={(event) => setSettings({ ...settings, savingsGoal: event.target.value })} placeholder="0 €" /></label>
            <label><span>{tr("Réserve imprévus (0 = auto)")}</span><input type="number" min="0" step="0.01" value={settings.safetyBuffer} onChange={(event) => setSettings({ ...settings, safetyBuffer: event.target.value })} placeholder={tr("Auto")} /></label>
            <label><span>{tr("Fonds sécurité")}</span><select value={settings.emergencyMonths} onChange={(event) => setSettings({ ...settings, emergencyMonths: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6, 9, 12].map((value) => <option key={value} value={value}>{value} mois</option>)}</select></label>
          </div>
          <div className="budget-inputs">{data.categories.map((category) => <label key={category.id}><span>{category.label}</span><input type="number" min="0" step="0.01" value={settings.budgets[category.id]} onChange={(event) => setSettings({ ...settings, budgets: { ...settings.budgets, [category.id]: event.target.value } })} placeholder={tr("Budget €")} /></label>)}</div>
          <div className="finance-settings-actions"><button className="primary" disabled={saving}>{saving ? "…" : tr("Enregistrer")}</button></div>
          </details>
        </form>
      </section>
      <FinanceAgentDock month={month} onExpand={() => onView("finance-agent")} onChanged={load} />
    </div>
  );
}

function FinanceBankingView({ onView }) {
  const month = localIsoDate().slice(0, 7);
  const [data, setData] = useState(() => cachedView(`finance-${month}`));
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setError("");
      const payload = await api(`/api/finance?month=${encodeURIComponent(month)}`);
      setData(payload);
      storeView(`finance-${month}`, payload);
    } catch (reason) {
      setError(reason.message);
    }
  }, [month]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="page finance-page">
      <section className="hero-row finance-hero"><div><p className="eyebrow">{tr("BUDGET · RÉGLAGES")}</p><h1>{tr("Banques")}</h1><p className="muted">{tr("Connexions, configuration et synchronisation.")}</p></div><div className="budget-child-actions"><button className="ghost" onClick={() => onView("finances")}>{tr("← Budget")}</button><BudgetMenu onView={onView} /></div></section>
      {error && <p className="finance-error">{error}</p>}
      {data ? <BankingPanel banks={data.banking.banks} month={month} onSynced={load} /> : !error && <section className="panel"><p className="finance-empty">{tr("Chargement connexions…")}</p></section>}
    </div>
  );
}

function financeModuleDraft(module = {}) {
  return {
    moduleType: module.moduleType || "asset",
    name: module.name || "",
    enabled: module.enabled !== false,
    amount: module.amount === undefined ? "" : String(module.amount),
    bucket: module.bucket || "liquid",
    institution: module.institution || "",
    accountMatch: module.accountMatch || "",
    transactionMatch: module.transactionMatch || "",
    category: module.category || "housing",
    startDate: module.startDate || localIsoDate(),
    endDate: module.endDate || "",
    dayOfMonth: module.dayOfMonth || 1,
  };
}

function FinanceModuleFields({ draft, onChange, categories, lockType = false }) {
  const field = (key, value) => onChange({ ...draft, [key]: value });
  return (
    <div className="finance-module-fields">
      <label><span>{tr("Type")}</span><select value={draft.moduleType} disabled={lockType} onChange={(event) => field("moduleType", event.target.value)}><option value="asset">{tr("Actif")}</option><option value="recurring">{tr("Charge récurrente")}</option><option value="envelope">{tr("Enveloppe dépenses")}</option><option value="transfer">{tr("Règle transfert interne")}</option></select></label>
      <label className="wide"><span>{tr("Nom")}</span><input value={draft.name} onChange={(event) => field("name", event.target.value)} maxLength="120" required placeholder={tr("Nom libre")} /></label>
      {draft.moduleType === "asset" && <>
        <label><span>{tr("Valeur actuelle")}</span><input type="number" min="0" step="0.01" value={draft.amount} onChange={(event) => field("amount", event.target.value)} required placeholder="0,00 €" /></label>
        <label><span>{tr("Classe")}</span><select value={draft.bucket} onChange={(event) => field("bucket", event.target.value)}><option value="liquid">{tr("Liquide")}</option><option value="invested">{tr("Investi")}</option></select></label>
        <label><span>{tr("Établissement")}</span><input value={draft.institution} onChange={(event) => field("institution", event.target.value)} maxLength="80" placeholder={tr("Optionnel")} /></label>
        <label className="wide"><span>{tr("Motifs transferts à exclure")}</span><input value={draft.transactionMatch} onChange={(event) => field("transactionMatch", event.target.value)} maxLength="240" placeholder={tr("Sépare avec virgules")} /></label>
      </>}
      {draft.moduleType === "recurring" && <>
        <label><span>{tr("Montant mensuel")}</span><input type="number" min="0.01" step="0.01" value={draft.amount} onChange={(event) => field("amount", event.target.value)} required /></label>
        <label><span>{tr("Catégorie")}</span><select value={draft.category} onChange={(event) => field("category", event.target.value)}>{categories.map((category) => <option value={category.id} key={category.id}>{category.label}</option>)}</select></label>
        <label><span>{tr("Jour")}</span><input type="number" min="1" max="31" value={draft.dayOfMonth} onChange={(event) => field("dayOfMonth", event.target.value)} required /></label>
        <label><span>{tr("Début")}</span><input type="date" value={draft.startDate} onChange={(event) => field("startDate", event.target.value)} required /></label>
        <label><span>{tr("Fin")}</span><input type="date" value={draft.endDate} onChange={(event) => field("endDate", event.target.value)} /></label>
        <label className="wide"><span>{tr("Motifs bancaires pour catégorie")}</span><input value={draft.transactionMatch} onChange={(event) => field("transactionMatch", event.target.value)} maxLength="240" placeholder={tr("Nom créancier, séparé par virgules")} /></label>
      </>}
      {draft.moduleType === "envelope" && <label className="wide"><span>{tr("Nom du compte à suivre")}</span><input value={draft.accountMatch} onChange={(event) => field("accountMatch", event.target.value)} maxLength="120" required placeholder={tr("Correspondance partielle")} /></label>}
      {draft.moduleType === "transfer" && <label className="wide"><span>{tr("Motifs transactions à exclure")}</span><input value={draft.transactionMatch} onChange={(event) => field("transactionMatch", event.target.value)} maxLength="240" required placeholder={tr("Sépare avec virgules")} /></label>}
      <label className="module-enabled"><input type="checkbox" checked={draft.enabled} onChange={(event) => field("enabled", event.target.checked)} /><span>{tr("Module actif")}</span></label>
    </div>
  );
}

function FinanceModuleEditor({ module, categories, onSaved, onRemoved }) {
  const [draft, setDraft] = useState(() => financeModuleDraft(module));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/api/finance/modules/${encodeURIComponent(module.id)}`, { method: "PATCH", body: JSON.stringify({ ...draft, amount: Number(draft.amount || 0), dayOfMonth: Number(draft.dayOfMonth), endDate: draft.endDate || null }) });
      await onSaved();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!await noyauConfirm(tr("Supprimer module « {0} » ?", module.name), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    setBusy(true);
    try {
      await api(`/api/finance/modules/${encodeURIComponent(module.id)}`, { method: "DELETE" });
      await onRemoved();
    } catch (reason) {
      setError(reason.message);
      setBusy(false);
    }
  }
  const typeLabel = { asset: "ACTIF", recurring: "CHARGE", envelope: "ENVELOPPE", transfer: "TRANSFERT" }[module.moduleType];
  const detail = module.moduleType === "asset" ? `${euro(module.amount)} · ${module.institution || (module.bucket === "liquid" ? "liquide" : "investi")}` : module.moduleType === "recurring" ? `${euro(module.amount)} / mois · jour ${module.dayOfMonth}` : module.moduleType === "envelope" ? module.accountMatch : tr("Mouvements exclus du budget");
  return <details className="panel finance-module-card"><summary><span><strong>{module.name}</strong><small>{typeLabel} · {module.enabled === false ? tr("désactivé") : detail}</small></span><b>›</b></summary><form onSubmit={save}>{error && <p className="finance-error">{error}</p>}<FinanceModuleFields draft={draft} onChange={setDraft} categories={categories} lockType /><footer className="finance-module-actions"><button type="button" className="danger-link" onClick={remove} disabled={busy} aria-label={`Supprimer ${module.name}`}>×</button><button className="primary" disabled={busy}>{busy ? "…" : tr("Enregistrer")}</button></footer></form></details>;
}

function FinanceModulesView({ onView }) {
  const [data, setData] = useState(() => cachedView(`finance-${localIsoDate().slice(0, 7)}`));
  const [draft, setDraft] = useState(() => financeModuleDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const payload = await api(`/api/finance?month=${localIsoDate().slice(0, 7)}`);
      setData(payload);
      storeView(`finance-${localIsoDate().slice(0, 7)}`, payload);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  async function add(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/finance/modules", { method: "POST", body: JSON.stringify({ ...draft, amount: Number(draft.amount || 0), dayOfMonth: Number(draft.dayOfMonth), endDate: draft.endDate || null }) });
      setDraft(financeModuleDraft());
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  const modules = data?.modules || [];
  return (
    <div className="page finance-page finance-modules-page">
      <section className="hero-row finance-hero"><div><p className="eyebrow">{tr("BUDGET · COMPOSANTS")}</p><h1>{tr("Modules financiers")}</h1><p className="muted">{tr("Données et règles configurables. Aucun compte personnel codé dans moteur.")}</p></div><div className="budget-child-actions"><button className="ghost" onClick={() => onView("finances")}>{tr("← Budget")}</button><BudgetMenu onView={onView} /></div></section>
      {error && <p className="finance-error">{error}</p>}
      <section className="finance-module-list">{modules.map((module) => <FinanceModuleEditor key={module.id} module={module} categories={data.categories} onSaved={load} onRemoved={load} />)}{data && !modules.length && <section className="panel"><p className="finance-empty">{tr("Aucun module.")}</p></section>}</section>
      <details className="panel new-module"><summary><span><strong>{tr("Ajouter module")}</strong><small>{tr("Actif, charge, enveloppe ou règle transfert")}</small></span><b>＋</b></summary><form onSubmit={add}><FinanceModuleFields draft={draft} onChange={setDraft} categories={data?.categories || []} /><footer><button className="primary" disabled={busy}>{busy ? tr("Ajout…") : tr("Ajouter module")}</button></footer></form></details>
    </div>
  );
}

function FinanceTransactionsView({ onView }) {
  const today = localIsoDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState(() => cachedView(`finance-${today.slice(0, 7)}`));
  const [transaction, setTransaction] = useState({ kind: "expense", amount: "", description: "", category: "food", date: today, account: "" });
  const [adding, setAdding] = useState(false);
  const [categorizing, setCategorizing] = useState(false);
  const [sortOrder, setSortOrder] = useState("date-desc");
  const [grouped, setGrouped] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setError("");
      const payload = await api(`/api/finance?month=${encodeURIComponent(month)}`);
      setData(payload);
      storeView(`finance-${month}`, payload);
    } catch (reason) {
      setError(reason.message);
    }
  }, [month]);
  useEffect(() => { load(); }, [load]);
  function shiftMonth(offset) {
    const [year, value] = month.split("-").map(Number);
    setMonth(new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7));
  }
  async function addTransaction(event) {
    event.preventDefault();
    setAdding(true);
    try {
      await api("/api/finance/transactions", { method: "POST", body: JSON.stringify({ ...transaction, amount: Number(transaction.amount) }) });
      setTransaction((current) => ({ ...current, amount: "", description: "" }));
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setAdding(false);
    }
  }
  const assetModules = (data?.modules || []).filter(({ moduleType, enabled }) => moduleType === "asset" && enabled !== false);

  async function assignAsset(id, assetId) {
    try {
      const result = await api(`/api/finance/transactions/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ assetId: assetId || null, month }) });
      setData(result.finance);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function removeTransaction(id) {
    if (!await noyauConfirm(tr("Supprimer cette opération ?"), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    try {
      await api(`/api/finance/transactions/${encodeURIComponent(id)}`, { method: "DELETE" });
      await load();
    } catch (reason) {
      setError(reason.message);
    }
  }
  async function categorizeTransactions() {
    setCategorizing(true);
    setError("");
    try {
      const response = await api("/api/finance/transactions/categorize", { method: "POST", body: JSON.stringify({ month, force: true }) });
      setData(response.finance);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setCategorizing(false);
    }
  }
  const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const lastSync = data?.banking?.lastSyncAt ? new Date(data.banking.lastSyncAt) : null;
  const sortedTransactions = useMemo(() => [...(data?.transactions || [])].sort((a, b) => {
    if (sortOrder === "amount-desc") return Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date);
    if (sortOrder === "amount-asc") return Math.abs(a.amount) - Math.abs(b.amount) || b.date.localeCompare(a.date);
    return b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  }), [data?.transactions, sortOrder]);
  // Achats repetes (cafes, courses…): on les empile sous une seule ligne depliable.
  const groups = useMemo(() => {
    if (!grouped) return sortedTransactions.map((item) => ({ key: item.id, items: [item] }));
    const buckets = new Map();
    for (const item of sortedTransactions) {
      const key = `${item.kind}:${merchantKey(item.description)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    }
    return [...buckets.entries()].map(([key, items]) => ({ key, items }));
  }, [sortedTransactions, grouped]);

  function transactionRow(item) {
    return (
      <article className={item.excluded ? "excluded" : ""} key={item.id}>
        <span className={`transaction-kind ${item.kind}`}>{item.excluded ? "↔" : item.kind === "income" ? "+" : "−"}</span>
        <span><strong>{item.description}</strong><small title={item.categoryReason || ""}>{operationDate(item)} · {item.account} · {item.excluded ? exclusionLabel(item.exclusionReason) : data.categories.find(({ id }) => id === item.category)?.label || tr("Revenu")}{item.categorySource === "codex" ? ` · Codex: ${item.categoryReason}` : ""}</small></span>
        <b className={item.amount >= 0 ? "income" : "expense"}>{item.amount >= 0 ? "+" : "−"}{euro(Math.abs(item.amount))}</b>
        <button onClick={() => removeTransaction(item.id)} aria-label={`Supprimer ${item.description}`}>×</button>
        {(item.excluded || item.assetId || item.assetAuto) && assetModules.length > 0 && (
          <label className="transaction-asset">
            <span>{item.assetAuto && !item.assetId ? tr("Épargne détectée") : tr("Versé sur")}</span>
            <select value={item.assetId || item.assetAuto || ""} onChange={(event) => assignAsset(item.id, event.target.value)} aria-label={tr("Rattacher à un actif")}>
              <option value="">{tr("Aucun actif")}</option>
              {assetModules.map((module) => <option value={module.id} key={module.id}>{module.name}</option>)}
            </select>
          </label>
        )}
      </article>
    );
  }

  function transactionGroup({ key, items }) {
    if (items.length === 1) return transactionRow(items[0]);
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    const dates = items.map((item) => item.date).sort();
    return (
      <details className="transaction-group" key={key}>
        <summary>
          <span className={`transaction-kind ${items[0].kind}`}>{items.length}×</span>
          <span><strong>{items[0].description}</strong><small>{items.length}{" "}{tr("opérations · du")}{" "}{dates[0].split("-").reverse().join("/")} au {dates.at(-1).split("-").reverse().join("/")}</small></span>
          <b className={total >= 0 ? "income" : "expense"}>{total >= 0 ? "+" : "−"}{euro(Math.abs(total))}</b>
        </summary>
        {items.map(transactionRow)}
      </details>
    );
  }

  return (
    <div className="page finance-page finance-operations-page has-finance-dock">
      <section className="hero-row finance-hero"><div><p className="eyebrow">{tr("BUDGET · HISTORIQUE LOCAL")}</p><h1>{tr("Opérations")}</h1><p className="muted">{tr("Saisie manuelle et imports bancaires")}{lastSync ? ` · synchro ${lastSync.toLocaleDateString(LOCALE)} ${lastSync.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}` : ""}.</p></div><div className="budget-child-actions"><button className="ghost" onClick={() => onView("finances")}>{tr("← Budget")}</button><BudgetMenu onView={onView} /><div className="month-switch"><button onClick={() => shiftMonth(-1)}>‹</button><strong>{monthName}</strong><button onClick={() => shiftMonth(1)}>›</button></div></div></section>
      {error && <p className="finance-error">{error}</p>}
      <section className="operations-layout">
        <form className="panel transaction-form" onSubmit={addTransaction}>
          <div className="panel-head"><div><h3>{tr("Ajouter opération")}</h3><p>{tr("Dépense ou revenu manuel")}</p></div></div>
          <div className="transaction-fields">
            <label><span>{tr("Type")}</span><select value={transaction.kind} onChange={(event) => setTransaction({ ...transaction, kind: event.target.value })}><option value="expense">{tr("Dépense")}</option><option value="income">{tr("Revenu")}</option></select></label>
            <label><span>{tr("Montant")}</span><input type="number" min="0.01" step="0.01" value={transaction.amount} onChange={(event) => setTransaction({ ...transaction, amount: event.target.value })} required placeholder="0,00 €" /></label>
            <label className="wide"><span>{tr("Description")}</span><input value={transaction.description} onChange={(event) => setTransaction({ ...transaction, description: event.target.value })} required maxLength="120" placeholder={tr("Courses, loyer, salaire…")} /></label>
            {transaction.kind === "expense" && <label><span>{tr("Catégorie")}</span><select value={transaction.category} onChange={(event) => setTransaction({ ...transaction, category: event.target.value })}>{(data?.categories || []).map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}</select></label>}
            <label><span>{tr("Date")}</span><input type="date" value={transaction.date} onChange={(event) => setTransaction({ ...transaction, date: event.target.value })} required /></label>
            <label className="wide"><span>{tr("Compte")}</span><input value={transaction.account} onChange={(event) => setTransaction({ ...transaction, account: event.target.value })} maxLength="60" placeholder={tr("Optionnel")} /></label>
            <button className="primary wide" disabled={adding}>{adding ? tr("Ajout…") : tr("Ajouter")}</button>
          </div>
        </form>
        <section className="panel finance-transactions">
          <div className="panel-head"><div><h3>{tr("Historique")}</h3><p>{data?.transactions.length || 0}{" "}{tr("opérations ·")}{" "}{data?.classification.categorizedByCodex || 0}/{data?.classification.bankTransactions || 0}{" "}{tr("classées Codex")}</p></div><div className="transaction-tools"><button className={grouped ? "ghost active" : "ghost"} onClick={() => setGrouped((value) => !value)}>{grouped ? tr("Groupés") : tr("Détaillés")}</button><button className="ghost" onClick={categorizeTransactions} disabled={categorizing}>{categorizing ? tr("Codex classe…") : tr("Reclasser Codex")}</button><label className="transaction-sort"><span>{tr("Trier")}</span><select value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}><option value="date-desc">{tr("Date récente")}</option><option value="amount-desc">{tr("Montant décroissant")}</option><option value="amount-asc">{tr("Montant croissant")}</option></select></label></div></div>
          <div className="transaction-list">
            {groups.map(transactionGroup)}
            {data && !data.transactions.length && <p className="finance-empty">{tr("Aucune opération ce mois.")}</p>}
          </div>
        </section>
      </section>
      <FinanceAgentDock month={month} onExpand={() => onView("finance-agent")} onChanged={load} />
    </div>
  );
}

function FinanceAgentView({ onView }) {
  const month = localIsoDate().slice(0, 7);
  const [messages, setMessages] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const data = await api(`/api/finance?month=${month}`);
      setMessages(data.agent.history);
      setRecurring(data.recurring);
    } catch (reason) {
      setError(reason.message);
    }
  }, [month]);
  useEffect(() => { load(); }, [load]);
  async function send(event, suggested = "") {
    event?.preventDefault();
    const content = (suggested || message).trim();
    if (!content || sending) return;
    setSending(true);
    setError("");
    setMessages((current) => [...current, { id: `local-${Date.now()}`, role: "user", content }]);
    setMessage("");
    try {
      const response = await api("/api/finance/agent/message", { method: "POST", body: JSON.stringify({ message: content, month }) });
      setMessages(response.history);
      setRecurring(response.recurring);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSending(false);
    }
  }
  async function removeRule(id) {
    if (!await noyauConfirm(tr("Supprimer cette charge des prévisions ?"), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    try {
      await api(`/api/finance/recurring/${encodeURIComponent(id)}`, { method: "DELETE" });
      await load();
    } catch (reason) {
      setError(reason.message);
    }
  }
  return (
    <div className="page finance-agent-page">
      <section className="hero-row finance-hero"><div><p className="eyebrow">{tr("BUDGET · CODEX")}</p><h1>{tr("Agent finances")}</h1><p className="muted">{tr("Connaît comptes, transactions, catégories, modules et calculs Noyau.")}</p></div><div className="budget-child-actions"><button className="ghost" onClick={() => onView("finances")}>{tr("− Réduire")}</button><BudgetMenu onView={onView} /></div></section>
      {error && <p className="finance-error">{error}</p>}
      <section className="finance-agent-layout">
        <section className="panel finance-chat">
          <div className="panel-head"><div><h3>{tr("Discussion Codex")}</h3><p>{tr("Snapshot financier envoyé au compte Codex configuré sur ce PC")}</p></div><span className="ready">{tr("CODEX")}</span></div>
          <div className="finance-chat-messages">
            {!messages.length && <article className="assistant"><strong>{tr("Agent finances · Codex")}</strong><p>{tr("Demande explication, analyse, prévision ou modification de charge mensuelle.")}</p></article>}
            {messages.map((item) => <article className={item.role} key={item.id}><strong>{item.role === "user" ? tr("Toi") : tr("Agent finances · Codex")}</strong><p>{item.content}</p></article>)}
          </div>
          <div className="finance-prompts"><button onClick={(event) => send(event, "Chaque mois je paye 950 euros de loyer")}>{tr("Ajouter loyer")}</button><button onClick={(event) => send(event, "Combien je peux encore dépenser ce mois ?")}>{tr("Reste dépensable")}</button><button onClick={(event) => send(event, "Liste mes charges mensuelles")}>{tr("Lister charges")}</button></div>
          <form className="finance-chat-input" onSubmit={send}><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder={tr("Pourquoi prévision élevée ? Où réduire ?…")} maxLength="1000" enterKeyHint="send" /><button className="primary" disabled={sending || !message.trim()}>{sending ? tr("Analyse…") : tr("Envoyer")}</button></form>
        </section>
        <section className="panel recurring-panel">
          <div className="panel-head"><div><h3>{tr("Charges prévues")}</h3><p>{trCount(recurring.filter(({ endDate }) => !endDate).length, "{0} active", "{0} actives")}</p></div></div>
          <div className="recurring-list">{recurring.map((rule) => <article className={rule.endDate ? "ended" : ""} key={rule.id}><span><strong>{rule.description}</strong><small>{tr("Le")}{" "}{rule.dayOfMonth}{" "}{tr("· depuis")}{" "}{rule.startDate.split("-").reverse().join("/")}{rule.endDate ? ` · fin ${rule.endDate.split("-").reverse().join("/")}` : ""}</small></span><b>{euro(rule.amount)}</b>{!rule.endDate && <button onClick={() => removeRule(rule.id)} aria-label={`Supprimer ${rule.description}`}>×</button>}</article>)}{!recurring.length && <p className="finance-empty">{tr("Aucune charge. Écris première règle dans discussion.")}</p>}</div>
        </section>
      </section>
    </div>
  );
}

function todoDueLabel(value) {
  if (!value) return tr("Sans échéance");
  const today = localIsoDate();
  if (value === today) return tr("Aujourd’hui");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (value === localIsoDate(tomorrow)) return tr("Demain");
  if (value < today) return tr("En retard · {0}", value.split("-").reverse().join("/"));
  return tr("Pour le {0}", value.split("-").reverse().join("/"));
}

// Les agents coupent une URL sur plusieurs lignes: on recolle les morceaux d'une ligne pleine
// tant que la suite ne contient que des caracteres d'URL.
function extractLinks(rows, width) {
  const safe = /^[A-Za-z0-9%&=_\-.~:/?#[\]@!$'()*+,;]+$/;
  const links = [];
  for (let index = 0; index < rows.length; index += 1) {
    const matches = rows[index].matchAll(/https?:\/\/[^\s"'<>)\]]+/g);
    for (const match of matches) {
      let url = match[0].replace(/[.,;:)]+$/, "");
      let cursor = index;
      while (cursor + 1 < rows.length) {
        const filled = rows[cursor].replace(/\s+$/, "").length >= width - 4;
        const next = rows[cursor + 1].trim();
        if (!filled || next.length < 3 || !safe.test(next)) break;
        url += next;
        cursor += 1;
      }
      links.push(url.replace(/[.,;:)]+$/, ""));
    }
  }
  return [...new Set(links)];
}

function completedLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return tr("Terminé le {0} à {1}", date.toLocaleDateString(LOCALE), date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }));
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

function FolderCreateModal({ parentFolder, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const fullName = trimmed;
      await onCreated({
        name: fullName,
        parentId: parentFolder ? parentFolder.id : null,
        projectId: parentFolder ? (parentFolder.projectId || null) : null,
      });
      onClose();
    } catch {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} size="sm" as="form" onSubmit={submit} className="todo-folder-modal" dismissible={!busy} dirty={Boolean(name.trim())}
      title={parentFolder ? tr("Sous-dossier dans {0}", parentFolder.name) : tr("Nouveau dossier")}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true, disabled: busy },
        { key: "ok", type: "submit", variant: "primary", disabled: busy || !name.trim(), busy, label: busy ? tr("Création…") : parentFolder ? tr("Créer sous-dossier") : tr("Créer dossier") },
      ]}>
          <label htmlFor="folder-name-input">{tr("Nom")}{" "}{parentFolder ? tr("du sous-dossier") : tr("du dossier")}</label>
          <input
            id="folder-name-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={parentFolder ? tr("ex: Développement, Design, Idées…") : tr("ex: Projets, Personnel…")}
            maxLength={100}
          />
    </Modal>
  );
}

function CalendarSyncModal({ onClose, onUpdated }) {
  const [subscriptions, setSubscriptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [color, setColor] = useState("#3b82f6");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [sharingCalendar, setSharingCalendar] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api("/api/calendar/subscriptions");
      setSubscriptions(res.subscriptions || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleAdd(e) {
    e.preventDefault();
    if (!url.trim()) return;
    setAdding(true);
    setError("");
    try {
      await api("/api/calendar/subscriptions", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() || tr("Mon calendrier"), url: url.trim(), color }),
      });
      setName("");
      setUrl("");
      await load();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(id) {
    try {
      await api(`/api/calendar/subscriptions/${id}`, { method: "DELETE" });
      await load();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
    }
  }

  const exportUrl = `${window.location.origin}/api/calendar/export.ics`;
  const copyExport = () => {
    navigator.clipboard?.writeText(exportUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Modal onClose={onClose} size="lg" phone="full" className="calendar-sync-modal" title={tr("Liaison iCal / Webcal")}
      actions={[{ key: "close", label: tr("Fermer"), variant: "primary", onClick: onClose }]}>
        <div className="calendar-sync-body">
          <section className="calendar-sync-section">
            <h3>{" "}{tr("Synchroniser dans votre calendrier perso")}</h3>
            <p className="muted small">{tr("Abonnez Google Calendar, Apple Calendar ou Outlook à vos tâches Noyau :")}</p>
            <div className="calendar-export-row">
              <input readOnly value={exportUrl} className="calendar-export-input" />
              <button type="button" className="ghost" onClick={copyExport}>
                {copied ? tr("✓ Copié") : tr("Copier lien")}
              </button>
              <a href="/api/calendar/export.ics" download="noyau-todos.ics" className="button ghost">
                {tr("Télécharger .ics")}
              </a>
            </div>
          </section>

          <section className="calendar-sync-section">
            <h3>{tr("+ Ajouter un calendrier perso (iCal / Webcal)")}</h3>
            <form onSubmit={handleAdd} className="calendar-add-form">
              {error && <p className="finance-error">{error}</p>}
              <div className="calendar-form-row">
                <input
                  type="text"
                  placeholder={tr("Nom (ex: Google Agenda, Apple Cal...)")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="calendar-color-picker"
                  title={tr("Couleur des pastilles")}
                />
              </div>
              <input
                type="text"
                placeholder="URL iCal (webcal://... ou https://... .ics)"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
              <button type="submit" className="primary" disabled={adding || !url.trim()}>
                {adding ? tr("Connexion…") : tr("Ajouter ce calendrier")}
              </button>
            </form>
          </section>

          <section className="calendar-sync-section">
            <h3>{" "}{tr("Vos abonnements actifs (")}{subscriptions.length})</h3>
            {loading ? (
              <p className="muted">{tr("Chargement…")}</p>
            ) : subscriptions.length === 0 ? (
              <p className="muted small">{tr("Aucun calendrier externe configuré pour le moment.")}</p>
            ) : (
              <ul className="calendar-subs-list">
                {subscriptions.map((sub) => (
                  <li key={sub.id} className="calendar-sub-item">
                    <span className="calendar-sub-dot" style={{ backgroundColor: sub.color || "#3b82f6" }} />
                    <div className="calendar-sub-info">
                      <strong>{sub.name}</strong>
                      <small className="muted">{sub.url}</small>
                    </div>
                    {sub.owner && <button type="button" className="ghost" onClick={() => setSharingCalendar(sub)}>{tr("Partager")}</button>}
                    {sub.owner && <button
                      type="button"
                      className="icon-button danger-link"
                      onClick={() => handleDelete(sub.id)}
                      title={tr("Supprimer l'abonnement")}
                    >
                      ×
                    </button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        {sharingCalendar && <ShareDialog api={api} title={sharingCalendar.name} kindLabel={tr("Calendrier externe")} sharing={sharingCalendar.sharing} ownerId={activeProfileId()} onClose={() => setSharingCalendar(null)} onSave={async (sharing) => { await api(`/api/calendar/subscriptions/${encodeURIComponent(sharingCalendar.id)}`, { method: "PATCH", body: JSON.stringify({ sharing }) }); await load(); onUpdated?.(); }} />}
    </Modal>
  );
}

// Deleting a task list: its tasks go back to « Sans dossier ».
function TodoFolderDeleteModal({ folder, busy, onCancel, onConfirm }) {
  return (
    <Modal onClose={onCancel} size="sm" className="todo-delete-modal" icon="trash" tone="danger" title={tr("Supprimer la liste « {0} »", folder.name)} dismissible={!busy}
      actions={[
        { key: "cancel", label: tr("Annuler"), onClick: onCancel, disabled: busy },
        { key: "ok", label: busy ? tr("Suppression…") : tr("Supprimer la liste"), variant: "danger", busy, disabled: busy, onClick: onConfirm },
      ]}>
      <p className="todo-delete-modal__body">
        {folder.count
          ? trCount(folder.count, "{0} tâche de cette liste repart dans « Sans dossier ». Rien n'est perdu.", "{0} tâches de cette liste repartent dans « Sans dossier ». Rien n'est perdu.")
          : tr("Cette liste est vide.")}
        {folder.projectId ? tr(" La liste est rattachée à un projet : elle réapparaîtra tant que le projet existe.") : ""}
      </p>
    </Modal>
  );
}

function getCalendarProjectColor(projectOrId, projects = []) {
  if (!projectOrId) return "#64748b";
  const proj = typeof projectOrId === "object" ? projectOrId : (projects || []).find((p) => p.id === projectOrId);
  const str = proj?.name || proj?.id || (typeof projectOrId === "string" ? projectOrId : "");
  if (!str) return "#64748b";
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash << 5) - hash + str.charCodeAt(i);
  const colors = ["#38bdf8", "#34d399", "#a78bfa", "#f59e0b", "#ec4899", "#6366f1", "#14b8a6", "#f97316"];
  return colors[Math.abs(hash) % colors.length];
}

function resolveCalendarTodoProject(todo, folders = [], projects = []) {
  if (todo?.projectId) {
    return (projects || []).find((p) => p.id === todo.projectId) || { id: todo.projectId, name: tr("Projet") };
  }
  if (todo?.folderId) {
    const folder = (folders || []).find((f) => f.id === todo.folderId);
    if (folder?.projectId) {
      return (projects || []).find((p) => p.id === folder.projectId) || { id: folder.projectId, name: folder.name || tr("Projet") };
    }
  }
  return null;
}

// Les compteurs ne montrent que le travail restant: une tache terminee ne compte plus.
const isTodoDone = (todo) => todo.status === "done" || Boolean(todo.completed);
const countOpenTodos = (list) => list.reduce((total, todo) => total + (isTodoDone(todo) ? 0 : 1), 0);

function TodoCalendar({ todos = [], folders = [], projects = [], onSelectDate, onOpenFolder, onTodoClick }) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("noyau-calendar-collapsed") === "true"; } catch { return false; }
  });
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => localIsoDate());
  const [projectFilter, setProjectFilter] = useState("all");
  const [externalEvents, setExternalEvents] = useState(() => cachedView("calendar")?.events || []);
  const [subscriptions, setSubscriptions] = useState(() => cachedView("calendar")?.subscriptions || []);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [widgetMode, setWidgetMode] = useState(false);
  const [newTodoText, setNewTodoText] = useState("");
  const [newTodoProjectId, setNewTodoProjectId] = useState("");
  const [newTodoAssignee, setNewTodoAssignee] = useState(() => {
    try {
      return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId();
    } catch {
      return primaryAssigneeId();
    }
  });
  const [addingTodo, setAddingTodo] = useState(false);
  const [schedulingId, setSchedulingId] = useState(null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem("noyau-calendar-collapsed", String(next)); } catch {}
      return next;
    });
  };

  const loadCalendarData = useCallback(async () => {
    try {
      const scope = profileCacheKey("calendar");
      const data = await api("/api/calendar/events");
      if (profileCacheKey("calendar") !== scope) return;
      if (data?.events) setExternalEvents(data.events);
      if (data?.subscriptions) setSubscriptions(data.subscriptions);
      const snapshot = calendarSnapshot(data); if (snapshot) storeView("calendar", snapshot);
    } catch {}
  }, []);

  useEffect(() => {
    loadCalendarData();
    const timer = setInterval(loadCalendarData, 60_000);
    window.addEventListener("noyau:todos-refresh", loadCalendarData);
    return () => { clearInterval(timer); window.removeEventListener("noyau:todos-refresh", loadCalendarData); };
  }, [loadCalendarData]);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric" }).format(currentDate);

  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
  const goToday = () => {
    const now = new Date();
    setCurrentDate(now);
    setSelectedDay(localIsoDate(now));
  };

  const firstDayOfMonth = new Date(year, month, 1);
  const startingDayOfWeek = (firstDayOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayIso = localIsoDate();

  const filteredTodos = useMemo(() => {
    if (projectFilter === "all") return todos;
    if (projectFilter === "none") {
      return todos.filter((t) => !resolveCalendarTodoProject(t, folders, projects));
    }
    return todos.filter((t) => {
      const p = resolveCalendarTodoProject(t, folders, projects);
      return p?.id === projectFilter;
    });
  }, [todos, projectFilter, folders, projects]);

  const todosByDay = useMemo(() => {
    const map = new Map();
    for (const todo of filteredTodos) {
      if (todo.dueDate) {
        const list = map.get(todo.dueDate) || [];
        list.push({ ...todo, _calKind: "due" });
        map.set(todo.dueDate, list);
      } else if (todo.completedAt && (todo.status === "done" || todo.completed)) {
        const compDate = todo.completedAt.slice(0, 10);
        const list = map.get(compDate) || [];
        list.push({ ...todo, _calKind: "completed" });
        map.set(compDate, list);
      }
    }
    return map;
  }, [filteredTodos]);

  const unscheduledTodos = useMemo(() => {
    return filteredTodos.filter((t) => !t.dueDate && t.status !== "done" && !t.completed);
  }, [filteredTodos]);

  async function scheduleTodo(todoId, dateStr) {
    setSchedulingId(todoId);
    try {
      await api(`/api/todos/${encodeURIComponent(todoId)}`, {
        method: "PATCH",
        body: JSON.stringify({ dueDate: dateStr }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setSchedulingId(null);
    }
  }

  async function unscheduleTodo(todoId) {
    setSchedulingId(todoId);
    try {
      await api(`/api/todos/${encodeURIComponent(todoId)}`, {
        method: "PATCH",
        body: JSON.stringify({ dueDate: null }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setSchedulingId(null);
    }
  }

  async function toggleTodoStatus(todo) {
    const nextStatus = (todo.status === "done" || todo.completed) ? "todo" : "done";
    try {
      await api(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    }
  }

  async function toggleTodoShared(todo) {
    try {
      await api(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ shared: !todo.shared }),
      });
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch (err) {
      noyauAlert(err.message);
    }
  }

  const externalEventsByDay = useMemo(() => {
    const map = new Map();
    for (const evt of externalEvents) {
      if (!evt.start) continue;
      const list = map.get(evt.start) || [];
      list.push(evt);
      map.set(evt.start, list);
    }
    return map;
  }, [externalEvents]);

  const selectedTodos = todosByDay.get(selectedDay) || [];
  const selectedExtEvents = externalEventsByDay.get(selectedDay) || [];

  const groupedSelectedTodos = useMemo(() => {
    const groups = new Map();
    for (const todo of selectedTodos) {
      const proj = resolveCalendarTodoProject(todo, folders, projects);
      const key = proj ? proj.id : "__none__";
      const name = proj ? proj.name : tr("Sans projet");
      const color = proj ? getCalendarProjectColor(proj, projects) : "#64748b";
      if (!groups.has(key)) {
        groups.set(key, { id: key, name, color, isProject: Boolean(proj), items: [] });
      }
      groups.get(key).items.push(todo);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.id === "__none__") return 1;
      if (b.id === "__none__") return -1;
      return a.name.localeCompare(b.name);
    });
  }, [selectedTodos, folders, projects]);

  const groupedUnscheduledTodos = useMemo(() => {
    const groups = new Map();
    for (const todo of unscheduledTodos) {
      const proj = resolveCalendarTodoProject(todo, folders, projects);
      const key = proj ? proj.id : "__none__";
      const name = proj ? proj.name : tr("Sans projet");
      const color = proj ? getCalendarProjectColor(proj, projects) : "#64748b";
      if (!groups.has(key)) {
        groups.set(key, { id: key, name, color, isProject: Boolean(proj), items: [] });
      }
      groups.get(key).items.push(todo);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.id === "__none__") return 1;
      if (b.id === "__none__") return -1;
      return a.name.localeCompare(b.name);
    });
  }, [unscheduledTodos, folders, projects]);

  async function handleQuickAddTodo(e) {
    e.preventDefault();
    if (!newTodoText.trim() || addingTodo) return;
    setAddingTodo(true);
    try {
      const targetProjectId = newTodoProjectId || (projectFilter !== "all" && projectFilter !== "none" ? projectFilter : null);
      const isBoth = newTodoAssignee === "all" || newTodoAssignee === "both";
      await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text: newTodoText.trim(),
          dueDate: selectedDay,
          projectId: targetProjectId || undefined,
          assignee: newTodoAssignee,
          shared: isBoth,
        }),
      });
      setNewTodoText("");
      window.dispatchEvent(new CustomEvent("noyau:todos-refresh"));
    } catch {} finally {
      setAddingTodo(false);
    }
  }

  const formattedSelectedDay = useMemo(() => {
    try {
      const [y, m, d] = selectedDay.split("-").map(Number);
      const date = new Date(y, m - 1, d);
      return new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);
    } catch {
      return selectedDay;
    }
  }, [selectedDay]);

  const days = [];
  for (let i = 0; i < startingDayOfWeek; i++) {
    days.push({ dayNumber: null, key: `empty-${i}` });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dayTodos = todosByDay.get(dateStr) || [];
    const dayEvents = externalEventsByDay.get(dateStr) || [];
    days.push({
      dayNumber: d,
      dateStr,
      isToday: dateStr === todayIso,
      isSelected: dateStr === selectedDay,
      todos: dayTodos,
      events: dayEvents,
      key: dateStr,
    });
  }

  const projectCounts = useMemo(() => {
    const counts = {};
    for (const t of todos) {
      if (isTodoDone(t)) continue;
      const p = resolveCalendarTodoProject(t, folders, projects);
      const key = p ? p.id : "__none__";
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [todos, folders, projects]);

  return (
    <div className={`todo-calendar-panel ${collapsed ? "collapsed" : ""}`}>
      {syncModalOpen && (
        <CalendarSyncModal
          onClose={() => setSyncModalOpen(false)}
          onUpdated={loadCalendarData}
        />
      )}

      <div className="todo-calendar-header">
        <div className="todo-calendar-title-group">
          <button type="button" className="cal-collapse-btn" onClick={toggleCollapsed} title={collapsed ? tr("Déplier le calendrier") : tr("Replier le calendrier")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={collapsed ? "chevron-collapsed" : ""}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          <div className="cal-header-title-box">
            <h2 className="todo-calendar-month-name">{monthName.charAt(0).toUpperCase() + monthName.slice(1)}</h2>
            {!collapsed && (
              <div className="cal-nav-buttons">
                <button type="button" className="cal-nav-btn" onClick={prevMonth} title={tr("Mois précédent")} aria-label={tr("Mois précédent")}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button type="button" className="cal-today-btn" onClick={goToday}>
                  {tr("Aujourd'hui")}
                </button>
                <button type="button" className="cal-nav-btn" onClick={nextMonth} title={tr("Mois suivant")} aria-label={tr("Mois suivant")}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6" /></svg>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="todo-calendar-actions">
          {subscriptions.length > 0 && (
            <div className="calendar-active-subs-pills">
              {subscriptions.map((s) => (
                <span key={s.id} className="calendar-sub-pill" style={{ borderColor: s.color || "#3b82f6" }}>
                  <span className="dot" style={{ backgroundColor: s.color || "#3b82f6" }} />
                  {s.name}
                </span>
              ))}
            </div>
          )}
          <button type="button" className="cal-action-btn" onClick={() => setSyncModalOpen(true)} title={tr("Lier calendriers Google, Apple ou Outlook")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
            <span>{tr("Sync iCal")}</span>
          </button>
          <a href="/api/calendar/export.ics" download="noyau-todos.ics" className="cal-action-btn" title={tr("Exporter les todos Noyau en flux .ics")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
            <span>{tr("Export .ics")}</span>
          </a>
          <button
            type="button"
            className={`cal-action-btn ${widgetMode ? "active" : ""}`}
            onClick={() => setWidgetMode(!widgetMode)}
            title={tr("Basculer entre vue calendrier et vue widgets")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /></svg>
            <span>{widgetMode ? tr("Vue grille") : tr("Vue widgets")}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="cal-filter-toolbar">
          <div className="cal-filter-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
            <span>{tr("Filtrer par projet :")}</span>
          </div>
          <div className="cal-project-filter-chips">
            <button
              type="button"
              className={`cal-filter-chip ${projectFilter === "all" ? "active" : ""}`}
              onClick={() => setProjectFilter("all")}
            >
              {tr("Tous les projets")}
              <span className="cal-chip-count">{countOpenTodos(todos)}</span>
            </button>
            {projects.map((p) => {
              const count = projectCounts[p.id] || 0;
              const color = getCalendarProjectColor(p, projects);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`cal-filter-chip ${projectFilter === p.id ? "active" : ""}`}
                  onClick={() => setProjectFilter(p.id)}
                >
                  <span className="cal-chip-dot" style={{ backgroundColor: color }} />
                  <span>{p.name}</span>
                  {count > 0 && <span className="cal-chip-count">{count}</span>}
                </button>
              );
            })}
            {(projectCounts["__none__"] || 0) > 0 && (
              <button
                type="button"
                className={`cal-filter-chip ${projectFilter === "none" ? "active" : ""}`}
                onClick={() => setProjectFilter("none")}
              >
                {tr("Sans projet")}
                <span className="cal-chip-count">{projectCounts["__none__"]}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!collapsed && (
        <div className="todo-calendar-body">
          {!widgetMode ? (
            <div className="todo-calendar-grid-wrap">
              <div className="todo-calendar-weekdays">
                <span>{tr("Lun")}</span><span>{tr("Mar")}</span><span>{tr("Mer")}</span><span>{tr("Jeu")}</span><span>{tr("Ven")}</span><span>{tr("Sam")}</span><span>{tr("Dim")}</span>
              </div>
              <div className="todo-calendar-grid">
                {days.map((item) => {
                  if (!item.dayNumber) {
                    return <div key={item.key} className="todo-calendar-cell empty" />;
                  }
                  const hasItems = item.todos.length > 0 || item.events.length > 0;
                  const openTodos = item.todos.filter((t) => t.status !== "done" && !t.completed && t._calKind === "due");
                  const doneTodos = item.todos.filter((t) => t.status === "done" || t.completed || t._calKind === "completed");

                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={`todo-calendar-cell ${item.isToday ? "today" : ""} ${item.isSelected ? "selected" : ""} ${hasItems ? "has-items" : ""}`}
                      onClick={() => {
                        setSelectedDay(item.dateStr);
                        onSelectDate?.(item.dateStr);
                      }}
                    >
                      <div className="cal-cell-header">
                        <span className={`day-number ${item.isToday ? "is-today" : ""}`}>{item.dayNumber}</span>
                        {item.isToday && <span className="cal-cell-today-pill">{tr("Auj.")}</span>}
                      </div>
                      <div className="calendar-markers">
                        {openTodos.slice(0, 3).map((t, idx) => {
                          const p = resolveCalendarTodoProject(t, folders, projects);
                          const color = p ? getCalendarProjectColor(p, projects) : "#f59e0b";
                          return (
                            <span
                              key={t.id || idx}
                              className="cal-dot todo-open"
                              style={{ backgroundColor: color }}
                              title={`[${p?.name || tr("Tâche")}] ${t.text}`}
                            />
                          );
                        })}
                        {openTodos.length > 3 && (
                          <span className="cal-dot-more">+{openTodos.length - 3}</span>
                        )}
                        {doneTodos.length > 0 && openTodos.length <= 2 && (
                          <span className="cal-dot todo-done" title={trCount(doneTodos.length, "{0} terminée", "{0} terminées")} />
                        )}
                        {item.events.slice(0, 2).map((evt, idx) => (
                          <span
                            key={evt.uid || idx}
                            className="cal-dot ext-event"
                            style={{ backgroundColor: evt.color || "#38bdf8" }}
                            title={`[${evt.calendarName}] ${evt.title}`}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="todo-calendar-widget-view">
              <div className="widget-card widget-today">
                <span className="widget-eyebrow">{tr("AUJOURD’HUI")}</span>
                <strong className="widget-date-num">{new Date().getDate()}</strong>
                <span className="widget-month-sub">{new Intl.DateTimeFormat(LOCALE, { weekday: "long", month: "short" }).format(new Date())}</span>
                <small className="widget-count">
                  {trCount(countOpenTodos(todosByDay.get(todayIso) || []), "{0} tâche planifiée", "{0} tâches planifiées")}
                </small>
              </div>
              <div className="widget-upcoming-list">
                <span className="widget-eyebrow">{tr("PROCHAINES ÉCHÉANCES")}</span>
                {Array.from(todosByDay.entries())
                  .filter(([date]) => date >= todayIso)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .slice(0, 6)
                  .map(([date, list]) => (
                    <div key={date} className="widget-upcoming-row" onClick={() => setSelectedDay(date)}>
                      <span className="widget-upcoming-date">{date.split("-").reverse().slice(0, 2).join("/")}</span>
                      <div className="widget-upcoming-todos">
                        {list.map((t) => {
                          const p = resolveCalendarTodoProject(t, folders, projects);
                          const color = p ? getCalendarProjectColor(p, projects) : "#64748b";
                          return (
                            <span
                              key={t.id}
                              className={`widget-todo-tag ${t.status === "done" ? "done" : ""}`}
                              style={{ borderLeftColor: color }}
                            >
                              {p && <strong style={{ color }}>{p.name}: </strong>}
                              {t.text}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                {Array.from(todosByDay.entries()).filter(([date]) => date >= todayIso).length === 0 && (
                  <p className="muted small">{tr("Aucune échéance à venir.")}</p>
                )}
              </div>
            </div>
          )}

          <div className="todo-calendar-day-detail">
            <div className="day-detail-header">
              <div className="day-detail-title-wrap">
                <span className="cal-day-detail-icon"><AppIcon name="calendar" size={16}/></span>
                <div>
                  <h3 className="day-detail-date-title">
                    {formattedSelectedDay.charAt(0).toUpperCase() + formattedSelectedDay.slice(1)}
                  </h3>
                  <small className="muted">
                    {trCount(countOpenTodos(selectedTodos), "{0} tâche", "{0} tâches")}
                    {selectedExtEvents.length > 0 ? trCount(selectedExtEvents.length, " · {0} événement", " · {0} événements") : ""}
                    {projectFilter !== "all" && projectFilter !== "none" ? ` (filtre: ${projects.find((p) => p.id === projectFilter)?.name || ""})` : ""}
                  </small>
                </div>
              </div>
              {selectedDay === todayIso && (
                <span className="day-detail-today-badge">{tr("Aujourd'hui")}</span>
              )}
            </div>

            <form onSubmit={handleQuickAddTodo} className="day-quick-add-form">
              <input
                type="text"
                placeholder={tr("+ Ajouter une tâche pour ce jour…")}
                value={newTodoText}
                onChange={(e) => setNewTodoText(e.target.value)}
              />
              {projects.length > 0 && (
                <select
                  value={newTodoProjectId}
                  onChange={(e) => setNewTodoProjectId(e.target.value)}
                  className="day-quick-project-select"
                  title={tr("Assigner directement à un projet")}
                >
                  <option value="">{tr("(Projet…)")}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <select
                value={newTodoAssignee}
                onChange={(e) => {
                  setNewTodoAssignee(e.target.value);
                  try { localStorage.setItem("noyau-todo-last-assignee", e.target.value); } catch {}
                }}
                className={`todo-assignee-select cal-quick-assignee-select assignee-${newTodoAssignee}`}
                title={tr("Attribuer la tâche à un profil ou à tout le monde")}
                aria-label={tr("Attribution de la tâche")}
              >
                <AssigneeOptions />
              </select>
              <button type="submit" className="primary mini quick-add-btn" disabled={addingTodo || !newTodoText.trim()}>
                {addingTodo ? "…" : tr("Ajouter")}
              </button>
            </form>

            <div className="day-detail-items">
              {selectedExtEvents.map((evt) => (
                <div key={evt.uid} className="calendar-event-card">
                  <span className="event-color-bar" style={{ backgroundColor: evt.color || "#38bdf8" }} />
                  <div className="event-content">
                    <div className="event-title-row">
                      <strong>{evt.title}</strong>
                      <span className="event-source-badge" style={{ color: evt.color || "#38bdf8" }}>{evt.calendarName}</span>
                    </div>
                    {evt.description && <p className="event-desc">{evt.description}</p>}
                    {evt.location && <span className="event-loc"> {evt.location}</span>}
                  </div>
                </div>
              ))}

              {groupedSelectedTodos.map((group) => (
                <div key={group.id} className="cal-day-project-group">
                  <div className="cal-day-project-header">
                    <span className="cal-chip-dot" style={{ backgroundColor: group.color }} />
                    <span className="cal-day-project-name">{group.name}</span>
                    <span className="cal-day-project-count">{countOpenTodos(group.items)}</span>
                  </div>
                  <div className="cal-day-project-tasks">
                    {group.items.map((todo) => {
                      const isDone = todo.status === "done" || todo.completed;
                      return (
                        <div key={todo.id} className={`calendar-todo-card ${isDone ? "done" : ""}`}>
                          <button
                            type="button"
                            className={`cal-todo-checkbox ${isDone ? "checked" : ""}`}
                            onClick={(e) => { e.stopPropagation(); toggleTodoStatus(todo); }}
                            title={isDone ? tr("Marquer à faire") : tr("Marquer terminé")}
                          >
                            {isDone ? "✓" : ""}
                          </button>
                          <span className="todo-text" onClick={() => onTodoClick?.(todo)}>{todo.text}</span>
                          {todo.shared && (
                            <span className="todo-shared-chip" title={todo.ownerName ? tr("Partagé par {0}", todo.ownerName) : tr("Tâche partagée")}>
                               {todo.ownerName || tr("Partagée")}
                            </span>
                          )}
                          <button
                            type="button"
                            className={`cal-share-btn ${todo.shared ? "is-shared" : ""}`}
                            onClick={(e) => { e.stopPropagation(); toggleTodoShared(todo); }}
                            title={todo.shared ? tr("Tâche partagée (cliquer pour rendre privée)") : tr("Tâche privée (cliquer pour partager)")}
                          ><AppIcon name="share" size={16}/></button>
                          {todo._calKind === "completed" && (
                            <span className="todo-completed-tag">{tr("✓ Réalisé")}</span>
                          )}
                          {todo._calKind === "due" && (
                            <button
                              type="button"
                              className="icon-button mini remove-due-btn"
                              onClick={() => unscheduleTodo(todo.id)}
                              title={tr("Retirer la date d'échéance")}
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {selectedTodos.length === 0 && selectedExtEvents.length === 0 && (
                <p className="calendar-day-empty">{tr("Rien de planifié pour cette date.")}</p>
              )}
            </div>

            {unscheduledTodos.length > 0 && (
              <div className="calendar-unscheduled-box">
                <div className="unscheduled-head">
                  <div className="unscheduled-head-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg>
                    <strong>{tr("Tâches à planifier (")}{unscheduledTodos.length})</strong>
                  </div>
                  <small className="muted">{tr("Triées par projet · Planifier pour le")}{" "}{selectedDay.split("-").reverse().join("/")}</small>
                </div>
                <div className="unscheduled-grouped-list">
                  {groupedUnscheduledTodos.map((group) => (
                    <div key={group.id} className="unscheduled-project-group">
                      <div className="unscheduled-group-bar">
                        <span className="cal-chip-dot" style={{ backgroundColor: group.color }} />
                        <span>{group.name}</span>
                        <span className="cal-chip-count">{group.items.length}</span>
                      </div>
                      <div className="unscheduled-group-items">
                        {group.items.slice(0, 4).map((todo) => (
                          <div key={todo.id} className="unscheduled-item">
                            <span className="todo-text" title={todo.text}>{todo.text}</span>
                            {todo.shared && (
                              <span className="todo-shared-chip" title={todo.ownerName ? tr("Partagé par {0}", todo.ownerName) : tr("Tâche partagée")}><AppIcon name="tag" size={16}/></span>
                            )}
                            <button
                              type="button"
                              className="ghost mini schedule-here-btn"
                              disabled={schedulingId === todo.id}
                              onClick={() => scheduleTodo(todo.id, selectedDay)}
                            >
                              {schedulingId === todo.id ? "…" : tr(" Planifier")}
                            </button>
                          </div>
                        ))}
                        {group.items.length > 4 && (
                          <small className="muted more-unscheduled">
                            {trCount(group.items.length - 4, "+{0} autre dans {1}", "+{0} autres dans {1}", group.name)}
                          </small>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CalendarView({ projects = [], onView }) {
  const cached = cachedView("todos");
  const [todos, setTodos] = useState(() => (Array.isArray(cached) ? cached : cached?.todos) || []);
  const [folders, setFolders] = useState(() => (Array.isArray(cached) ? [] : cached?.folders) || []);

  const load = useCallback(async () => {
    try {
      const scope = profileCacheKey("todos");
      const result = await api("/api/todos");
      if (profileCacheKey("todos") !== scope) return;
      if (result) {
        setTodos(result.todos || []);
        setFolders(result.folders || []);
        storeView("todos", result);
      }
    } catch {}
  }, []);

  useEffect(() => {
    load();
    window.addEventListener("noyau:todos-refresh", load);
    return () => window.removeEventListener("noyau:todos-refresh", load);
  }, [load]);

  const scheduledCount = todos.filter((t) => t.dueDate && t.status !== "done" && !t.completed).length;
  const unscheduledCount = todos.filter((t) => !t.dueDate && t.status !== "done" && !t.completed).length;
  const doneCount = todos.filter((t) => t.status === "done" || t.completed).length;

  return (
    <div className="page calendar-page">
      <div className="calendar-view-hero-card">
        <div className="calendar-hero-content">
          <div className="calendar-hero-badge">
            <span className="cal-hero-dot" />
            <span>{tr("Agenda & Échéances")}</span>
          </div>
          <h1>{tr("Calendrier")}</h1>
          <p className="calendar-hero-desc">
            {tr("Planification des tâches triées par projet, synchronisation flux iCal et widgets.")}
          </p>
          <div className="calendar-hero-stats">
            <span className="cal-hero-stat-pill">
              <strong>{scheduledCount}</strong>{" "}{trPlural(scheduledCount, "planifiée", "planifiées")}
            </span>
            <span className="cal-hero-stat-pill warning">
              <strong>{unscheduledCount}</strong>{" "}{tr("sans date")}
            </span>
            <span className="cal-hero-stat-pill success">
              <strong>{doneCount}</strong>{" "}{trPlural(doneCount, "terminée", "terminées")}
            </span>
            <span className="cal-hero-stat-pill muted">
              <strong>{projects.length}</strong> {trPlural(projects.length, "projet", "projets")}
            </span>
          </div>
        </div>
        <div className="calendar-hero-actions">
          <button type="button" className="ghost cal-hero-todo-btn" onClick={() => onView?.("todos")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
            <span>{tr("Tableau des tâches")}</span>
          </button>
        </div>
      </div>

      <TodoCalendar
        todos={todos}
        folders={folders}
        projects={projects}
        onTodoClick={() => onView?.("todos")}
      />
    </div>
  );
}

const getTodoAssignee = resolveAssignee;

function TodosView({ projects = [], onView, onOpenAgent, onProjectsChanged }) {
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const header = document.querySelector(".content > .topbar");
    const touchBar = document.querySelector(".touch-system-bar");
    const update = () => {
      const stickyTop = header ? Number.parseFloat(getComputedStyle(header).top) || 0 : 0;
      const height = header ? header.getBoundingClientRect().height + stickyTop : touchBar?.getBoundingClientRect().height || 0;
      root.style.setProperty("--todo-sticky-offset", `${Math.ceil(height)}px`);
    };
    update();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    if (header) observer?.observe(header);
    if (touchBar) observer?.observe(touchBar);
    window.addEventListener("resize", update);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); root.style.removeProperty("--todo-sticky-offset"); };
  }, []);
  const cached = cachedView("todos");
  const [todos, setTodos] = useState(() => (Array.isArray(cached) ? cached : cached?.todos) || []);
  const [folders, setFolders] = useState(() => (Array.isArray(cached) ? [] : cached?.folders) || []);
  const [storage, setStorage] = useState(tr("Fichier Markdown"));
  const [text, setText] = useState("");
  const [assignee, setAssignee] = useState(() => {
    try {
      return localStorage.getItem("noyau-todo-last-assignee") || primaryAssigneeId();
    } catch {
      return primaryAssigneeId();
    }
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [datePanel, setDatePanel] = useState(null);
  const [todoDetail, setTodoDetail] = useState(null);
  const [openComments, setOpenComments] = useState({});
  const [newComment, setNewComment] = useState({});
  const [filterTab, setFilterTab] = useState("all");
  const [viewMode, setViewMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-view-mode")) || "board"; } catch { return "board"; } });
  const [sortMode, setSortMode] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-sort-mode")) || "activity"; } catch { return "activity"; } });
  const [rawContent, setRawContent] = useState("");
  const [rawOriginal, setRawOriginal] = useState("");
  const [rawLoading, setRawLoading] = useState(false);
  const [rawSaving, setRawSaving] = useState(false);
  const [rawCopied, setRawCopied] = useState(false);
  const [rawError, setRawError] = useState("");
  const [addingInColumn, setAddingInColumn] = useState(null);
  const [columnText, setColumnText] = useState("");
  const [openFolder, setOpenFolder] = useState(() => { try { return localStorage.getItem(profileCacheKey("todo-folder")) || null; } catch { return null; } });
  const [subFolderFilter, setSubFolderFilter] = useState(() => {
    try {
      const savedFolder = localStorage.getItem(profileCacheKey("todo-folder"));
      if (savedFolder) {
        return localStorage.getItem(profileCacheKey(`todo-subfolder-${savedFolder}`)) || "all";
      }
      return "all";
    } catch {
      return "all";
    }
  });
  const [showCalendar, setShowCalendar] = useState(false);
  const [showDone, setShowDone] = useState({});
  // Long lists render in steps: 1,000 cards at once froze the tab for seconds on a slow phone.
  const [renderLimits, setRenderLimits] = useState({});
  const [revealedTodo, setRevealedTodo] = useState(null);
  const [columns, setColumns] = useState(() => (!Array.isArray(cached) && cached?.columns?.length ? cached.columns : DEFAULT_COLUMNS));
  const [mobileColumn, setMobileColumn] = useState("");
  const [mobileBoard, setMobileBoard] = useState(() => window.matchMedia("(max-width: 800px)").matches);
  useEffect(() => { const media = window.matchMedia("(max-width: 800px)"); const update = () => setMobileBoard(media.matches); media.addEventListener("change", update); return () => media.removeEventListener("change", update); }, []);
  const [expandedCards, setExpandedCards] = useState({});
  const [overflowCards, setOverflowCards] = useState({});
  const [correction, setCorrection] = useState(() => (Array.isArray(cached) ? true : cached?.correction !== false));
  const [taskSettings, setTaskSettings] = useState(() => (Array.isArray(cached) ? null : cached?.taskSettings) || null);
  const [projectTasks, setProjectTasks] = useState(() => (Array.isArray(cached) ? null : cached?.projectTasks) || {});
  const [taskSettingsOpen, setTaskSettingsOpen] = useState(false);
  const [ticketSuggestDismissed, setTicketSuggestDismissed] = useState([]);
  const [collapsedColumns, setCollapsedColumns] = useState(() => {
    // Toutes les colonnes ouvertes par défaut : le tableau défile en largeur plutôt que de cacher « Terminé ».
    try { return JSON.parse(localStorage.getItem(profileCacheKey("todo-collapsed-columns"))) || {}; } catch { return {}; }
  });
  const [renamingColumn, setRenamingColumn] = useState(null);
  const [folderToDelete, setFolderToDelete] = useState(null);
  const [folderToShare, setFolderToShare] = useState(null);
  const shareDialog = folderToShare && (
    <React.Suspense fallback={null}>
      <ShareDialog api={api} title={folderToShare.name} kindLabel={tr("Liste de tâches et ses sous-dossiers")} sharing={folderToShare.sharing} ownerId={activeProfileId()}
        onSave={async (sharing) => { apply(await api(`/api/todos/folders/${encodeURIComponent(folderToShare.id)}/sharing`, { method: "PUT", body: JSON.stringify({ sharing }) })); }}
        onClose={() => setFolderToShare(null)} />
    </React.Suspense>
  );
  const [folderModal, setFolderModal] = useState(null);
  const [dragging, setDragging] = useState("");
  const dragRef = React.useRef(null);
  const rowRefs = React.useRef(new Map());
  const seenRef = React.useRef(new Set());
  // Ids supprimes localement: une reponse partie avant la suppression ne doit pas les ressusciter.
  const deletedRef = React.useRef(new Map());
  const mutationRef = React.useRef(0);

  const apply = useCallback((result) => {
    if (!result) return;
    const now = Date.now();
    for (const [id, at] of deletedRef.current) if (now - at > 5 * 60_000) deletedRef.current.delete(id);
    // Une reponse partie avant le marquage ne doit pas rallumer une pastille deja lue.
    const nextTodos = (result.todos || [])
      .filter((todo) => !deletedRef.current.has(todo.id))
      .map((todo) => (seenRef.current.has(todo.id) ? { ...todo, unread: 0 } : todo));
    const nextFolders = result.folders || [];
    const nextColumns = result.columns?.length ? result.columns : DEFAULT_COLUMNS;
    const nextCorrection = result.correction !== false;
    setTodos(nextTodos);
    setFolders(nextFolders);
    setColumns(nextColumns);
    setCorrection(nextCorrection);
    if (result.taskSettings) setTaskSettings(result.taskSettings);
    if (result.projectTasks) setProjectTasks(result.projectTasks);
    storeView("todos", { todos: nextTodos, folders: nextFolders, columns: nextColumns, correction: nextCorrection, ...(result.taskSettings ? { taskSettings: result.taskSettings, projectTasks: result.projectTasks || {} } : {}) });
    window.dispatchEvent(new CustomEvent("noyau:todos-unread", { detail: totalTodoUnread(nextTodos) }));
  }, []);

  // Hors ligne, l'état affiché est la seule vérité : il reste sur l'appareil jusqu'à l'envoi de la file.
  useEffect(() => {
    if (!isNative || !nativeOffline) return;
    const saved = cachedView("todos");
    if (!saved && !todos.length && !folders.length) return;
    storeLocalView("todos", { ...(saved && !Array.isArray(saved) ? saved : {}), todos, folders });
  }, [todos, folders]);

  const addLocal = (result, todo) => {
    if (!result?.localId) return;
    seenRef.current.add(result.localId);
    setTodos((prev) => [{ id: result.localId, status: "todo", completed: false, completedAt: null, createdAt: new Date().toISOString(), comments: [], unread: 0, ...todo }, ...prev]);
  };

  const load = useCallback(async () => {
    try {
      const mutation = mutationRef.current;
      const scope = profileCacheKey("todos");
      const result = await api("/api/todos");
      // Un rafraichissement parti avant une action renverrait l'etat d'avant: on l'ignore.
      if (mutation !== mutationRef.current || profileCacheKey("todos") !== scope) return;
      apply(result);
      setStorage(tr(result.storage || "Fichier Markdown"));
      setError("");
    } catch (reason) {
      setError(isNative && nativeOffline ? cachedView("todos") ? "" : tr("Aucune tâche synchronisée sur cet appareil. Connectez-vous une première fois.") : reason.message);
    }
  }, [apply]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    const visible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", visible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [load]);

  useEffect(() => {
    function handleDocumentClick(event) {
      const openMenus = document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]");
      openMenus.forEach((menu) => {
        if (!menu.contains(event.target)) {
          menu.removeAttribute("open");
        }
      });
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        document.querySelectorAll(".todo-card-menu[open], .todo-column-menu[open]").forEach((m) => m.removeAttribute("open"));
      }
    }
    document.addEventListener("click", handleDocumentClick, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  async function run(key, task) {
    mutationRef.current += 1;
    setBusy(key);
    try {
      const result = await task();
      // Hors ligne : une tâche créée, cochée ou déplacée revient avec la vue locale ; le reste garde l'affichage optimiste.
      if (result?.offlineQueued && !result.todo) { setError(""); return; }
      apply(result);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  const handleAssigneeChange = (val) => {
    setAssignee(val);
    try {
      localStorage.setItem("noyau-todo-last-assignee", val);
    } catch {}
  };

  async function add(event) {
    event.preventDefault();
    if (!text.trim()) return;
    const effectiveFolderId = subFolderFilter && subFolderFilter !== "all"
      ? subFolderFilter
      : (!openFolder || openFolder === "all" || openFolder === ROOT_FOLDER ? null : openFolder);
    const targetProjectId = active?.folder?.projectId || null;
    const isBoth = assignee === "all" || assignee === "both";
    await run("new", async () => {
      const result = await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text,
          folderId: effectiveFolderId,
          projectId: targetProjectId,
          priority: "medium",
          assignee,
          shared: isBoth,
        }),
      });
      if (result?.todo?.id) seenRef.current.add(result.todo.id);
      addLocal(result, { text, folderId: effectiveFolderId, projectId: targetProjectId, priority: "medium", assignee, shared: isBoth });
      setText("");
      return result;
    });
  }

  async function addWithStatus(event, targetStatus) {
    event?.preventDefault();
    const raw = columnText.trim();
    if (!raw) return;
    setColumnText("");
    setAddingInColumn(null);
    const effectiveFolderId = subFolderFilter && subFolderFilter !== "all"
      ? subFolderFilter
      : (!openFolder || openFolder === "all" || openFolder === ROOT_FOLDER ? null : openFolder);
    const targetProjectId = active?.folder?.projectId || null;
    const isBoth = assignee === "all" || assignee === "both";
    await run("new", async () => {
      const result = await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          text: raw,
          folderId: effectiveFolderId,
          projectId: targetProjectId,
          priority: "medium",
          assignee,
          shared: isBoth,
        }),
      });
      if (result?.todo?.id) seenRef.current.add(result.todo.id);
      addLocal(result, { text: raw, folderId: effectiveFolderId, projectId: targetProjectId, priority: "medium", assignee, shared: isBoth, status: targetStatus || "todo", completed: targetStatus === "done" });
      const createdId = result?.todo?.id || result?.localId;
      if (targetStatus && targetStatus !== "todo" && createdId) {
        return await api(`/api/todos/${encodeURIComponent(createdId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: targetStatus }),
        });
      }
      return result;
    });
  }

  const update = (todo, changes) => {
    // Optimistic update
    setTodos((prev) => prev.map((item) => {
      if (item.id !== todo.id) return item;
      const next = { ...item, ...changes };
      if (changes.status !== undefined) {
        next.status = changes.status;
        next.completed = changes.status === "done";
        if (changes.status === "done" && !next.completedAt) next.completedAt = new Date().toISOString();
        if (changes.status !== "done") next.completedAt = null;
      } else if (changes.completed !== undefined) {
        next.completed = changes.completed === true;
        next.status = next.completed ? "done" : "todo";
        next.completedAt = next.completed ? (next.completedAt || new Date().toISOString()) : null;
      }
      if (next.completed || changes.proposal === null) delete next.proposal;
      return next;
    }));
    return run(todo.id, () => api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "PATCH", body: JSON.stringify(changes) }));
  };
  const move = (todo, direction) => run(todo.id, () => api(`/api/todos/${encodeURIComponent(todo.id)}/move`, { method: "POST", body: JSON.stringify({ direction }) }));

  async function addComment(todo, event) {
    event?.preventDefault();
    const commentText = (newComment[todo.id] || "").trim();
    if (!commentText) return;
    await run(`comment:${todo.id}`, async () => {
      seenRef.current.add(todo.id);
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}/comments`, { method: "POST", body: JSON.stringify({ text: commentText }) });
      setNewComment((prev) => ({ ...prev, [todo.id]: "" }));
      return result;
    });
  }

  async function removeComment(todo, commentId) {
    await run(`comment-del:${commentId}`, () => api(`/api/todos/${encodeURIComponent(todo.id)}/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" }));
  }

  const noteOverflow = useCallback((id, value) => {
    setOverflowCards((current) => (current[id] === value ? current : { ...current, [id]: value }));
  }, []);

  // Glissé vers la gauche : la tâche disparaît tout de suite, la suppression part au bout de 5 s sauf Annuler.
  const [todoUndo, setTodoUndo] = useState(null);
  const todoUndoRef = React.useRef(null);
  function swipeRemoveTodo(todo) {
    const pending = todoUndoRef.current;
    if (pending) { clearTimeout(pending.timer); removeTodo(pending.todo, { confirm: false }); }
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    const entry = { todo, key: Date.now() };
    entry.timer = setTimeout(() => { todoUndoRef.current = null; setTodoUndo(null); removeTodo(todo, { confirm: false }); }, 5000);
    todoUndoRef.current = entry; setTodoUndo(entry);
  }
  function undoSwipeRemove() {
    const entry = todoUndoRef.current; if (!entry) return;
    clearTimeout(entry.timer); todoUndoRef.current = null; setTodoUndo(null);
    deletedRef.current.delete(entry.todo.id);
    setTodos((prev) => (prev.some((item) => item.id === entry.todo.id) ? prev : [...prev, entry.todo]));
  }
  useEffect(() => () => {
    const entry = todoUndoRef.current;
    if (entry) { clearTimeout(entry.timer); removeTodo(entry.todo, { confirm: false }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function removeTodo(todo, { confirm = true } = {}) {
    if (confirm && !await noyauConfirm(tr("Supprimer la tâche « {0} » ? Action définitive.", todo.text), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    mutationRef.current += 1;
    deletedRef.current.set(todo.id, Date.now());
    setTodos((prev) => prev.filter((item) => item.id !== todo.id));
    try {
      const result = await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: "DELETE" });
      if (!result?.offlineQueued) apply(result);
      setError("");
    } catch (reason) {
      if (/introuvable/i.test(reason.message)) return;
      deletedRef.current.delete(todo.id);
      setError(reason.message);
      load();
    }
  }

  const statusOf = (todo) => todo.status || (todo.completed ? "done" : "todo");
  // Vue tableau: la derniere activite remonte en tete de colonne.
  const byActivity = (a, b) => String(b.activityAt || "").localeCompare(String(a.activityAt || ""));

  const PRIORITY_ORDER = { high: 1, medium: 2, low: 3 };
  const byPriority = (a, b) => {
    const pA = PRIORITY_ORDER[a.priority] || 4;
    const pB = PRIORITY_ORDER[b.priority] || 4;
    if (pA !== pB) return pA - pB;
    return byActivity(a, b);
  };
  const byDueDate = (a, b) => {
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return byActivity(a, b);
  };
  const sortTodos = useCallback((list) => {
    if (sortMode === "priority") return [...list].sort(byPriority);
    if (sortMode === "dueDate") return [...list].sort(byDueDate);
    return [...list].sort(byActivity);
  }, [sortMode]);

  function switchSortMode(mode) {
    setSortMode(mode);
    try { localStorage.setItem(profileCacheKey("todo-sort-mode"), mode); } catch {}
  }

  function cyclePriority(todo) {
    const next = todo.priority === "high" ? "medium" : todo.priority === "medium" ? "low" : "high";
    update(todo, { priority: next });
  }

  const loadRaw = useCallback(async () => {
    setRawLoading(true);
    setRawError("");
    try {
      const res = await api("/api/todos/raw");
      setRawContent(res.raw || "");
      setRawOriginal(res.raw || "");
    } catch (err) {
      setRawError(err.message);
    } finally {
      setRawLoading(false);
    }
  }, []);

  useEffect(() => {
    if (viewMode === "raw") loadRaw();
  }, [viewMode, loadRaw]);

  async function saveRaw() {
    setRawSaving(true);
    setRawError("");
    try {
      const res = await api("/api/todos/raw", {
        method: "PUT",
        body: JSON.stringify({ raw: rawContent }),
      });
      setRawOriginal(rawContent);
      apply(res);
    } catch (err) {
      setRawError(err.message);
    } finally {
      setRawSaving(false);
    }
  }

  async function copyRaw() {
    await writeClipboard(rawContent);
    setRawCopied(true);
    setTimeout(() => setRawCopied(false), 2000);
  }

  function renderViewSwitcher() {
    return (
      <div className="todo-view-switcher" role="group" aria-label={tr("Vue des tâches")}>
        <button
          type="button"
          className={viewMode === "board" ? "active" : ""}
          aria-pressed={viewMode === "board"}
          onClick={() => switchViewMode("board")}
          aria-label={tr("Kanban")}
          title={tr("Vue en colonnes (Kanban)")}
        >
          <AppIcon name="board" size={14}/><span className="todo-view-label">{tr("Kanban")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "classic" ? "active" : ""}
          aria-pressed={viewMode === "classic"}
          onClick={() => switchViewMode("classic")}
          aria-label={tr("Classique")}
          title={tr("Vue Liste classique")}
        >
          <AppIcon name="list" size={14}/><span className="todo-view-label">{tr("Classique")}</span>
        </button>
        <button
          type="button"
          className={viewMode === "raw" ? "active" : ""}
          aria-pressed={viewMode === "raw"}
          onClick={() => switchViewMode("raw")}
          aria-label={tr(".MD")}
          title={tr("Vue Markdown brut (édition et copie)")}
        >
          <AppIcon name="file" size={14}/><span className="todo-view-label">{tr(".MD")}</span>
        </button>
      </div>
    );
  }

  function renderSortSwitcher() {
    return (
      <div className="todo-sort-switcher" role="group" aria-label={tr("Tri des tâches")}>
        <button
          type="button"
          className={`todo-sort-btn ${sortMode === "priority" ? "active" : ""}`}
          aria-pressed={sortMode === "priority"}
          onClick={() => switchSortMode(sortMode === "priority" ? "activity" : "priority")}
          title={tr("Trier par priorité ( Haute,  Moyenne,  Basse)")}
        >
          {tr("Priorité")}
        </button>
        <button
          type="button"
          className={`todo-sort-btn ${sortMode === "activity" ? "active" : ""}`}
          aria-pressed={sortMode === "activity"}
          onClick={() => switchSortMode("activity")}
          title={tr("Trier par récents / activité")}
        >
          {tr("Récents")}
        </button>
      </div>
    );
  }

  // phoneActions: board and subfolder actions that the phone moves out of crowded rows into « Options ».
  function renderCommandBar(folderActions, share = null, phoneActions = null) {
    return (
      <div className="todo-hero-right todo-command-bar task-settings-wrap" role="group" aria-label={tr("Commandes des tâches")}>
        {share}
        {renderViewSwitcher()}
        <TodoCommandMenu sort={renderSortSwitcher()} folderActions={folderActions} phoneActions={phoneActions} tools={<>

          <button
            type="button"
            className={`todo-command-btn ${showCalendar ? "active" : ""}`}
            aria-pressed={showCalendar}
            onClick={() => setShowCalendar(!showCalendar)}
            title={showCalendar ? tr("Masquer agenda") : tr("Afficher/masquer le calendrier")}
          >
            <AppIcon name="calendar" size={14}/>{tr("Agenda")}
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={correction}
            aria-label={tr("Correction IA")}
            className={`todo-command-btn todo-correction-toggle ${correction ? "active" : ""}`}
            onClick={toggleCorrection}
            disabled={busy === "correction"}
            title={correction ? tr("Correction IA active — cliquer pour désactiver") : tr("Correction IA désactivée — cliquer pour activer")}
          >
            <span>{tr("IA")}</span>
            <span className="todo-switch-track" aria-hidden="true"/>
          </button>
          <button
            type="button"
            className={`todo-command-btn ${taskSettingsOpen ? "active" : ""}`}
            aria-expanded={taskSettingsOpen}
            onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setTaskSettingsOpen((open) => !open); }}
            title={tr("Style des tâches, inactivité et clôture automatique")}
          >
            <AppIcon name="sliders" size={14}/>{tr("Réglages")}
          </button>
        </>} />
        {taskSettingsOpen && renderTaskSettings()}
      </div>
    );
  }

  function renderRawView() {
    return (
      <div className="todo-raw-wrap">
        <div className="todo-raw-toolbar">
          <div className="todo-raw-info">
            <span className="todo-raw-tag">{tr("MARKDOWN BRUT")}</span>
            <small className="muted">{rawContent ? rawContent.split(/\r?\n/).length : 0}{" "}{tr("lignes ·")}{" "}{rawContent.length} car.</small>
            {rawContent !== rawOriginal && <b className="todo-raw-dirty">{tr("● Modifié non enregistré")}</b>}
          </div>
          <div className="todo-raw-actions">
            <button
              type="button"
              className="ghost"
              onClick={loadRaw}
              disabled={rawLoading || rawSaving}
              title={tr("Recharger le fichier depuis le serveur")}
            >
              {rawLoading ? "…" : tr(" Recharger")}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={copyRaw}
              disabled={!rawContent}
              title={tr("Copier tout le Markdown")}
            >
              {rawCopied ? tr("✓ Copié !") : tr(" Copier")}
            </button>
            <button
              type="button"
              className="primary"
              onClick={saveRaw}
              disabled={rawSaving || rawContent === rawOriginal}
              title={tr("Enregistrer les modifications dans le fichier Markdown")}
            >
              {rawSaving ? tr("Enregistrement…") : tr(" Enregistrer")}
            </button>
          </div>
        </div>
        {rawError && <p className="finance-error todo-error">{rawError}</p>}
        <textarea
          className="todo-raw-textarea"
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          placeholder={tr("Chargement du contenu Markdown brut…")}
          spellCheck={false}
        />
      </div>
    );
  }

  async function markSeen(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (!list.length) return;
    for (const id of list) seenRef.current.add(id);
    setTodos((prev) => prev.map((item) => (list.includes(item.id) ? { ...item, unread: 0 } : item)));
    try {
      const result = await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: list }) });
      for (const id of list) if ((result.todos || []).find((todo) => todo.id === id)?.unread === 0) seenRef.current.delete(id);
      apply(result);
      window.dispatchEvent(new Event("noyau:todos"));
    } catch { /* le compteur se recalera au prochain chargement */ }
  }
  const knownStatus = useMemo(() => new Set(columns.map((column) => column.id)), [columns]);
  // Arborescence des dossiers avec sous-dossiers indentés pour les menus déroulants
  const hierarchicalFolders = useMemo(() => {
    const rootFolders = folders.filter((f) => !f.parentId && f.id !== ROOT_FOLDER);
    const result = [];
    for (const parent of rootFolders) {
      result.push(parent);
      const children = folders.filter((f) => f.parentId === parent.id);
      result.push(...children);
    }
    const handled = new Set(result.map((f) => f.id));
    for (const f of folders) {
      if (!handled.has(f.id) && f.id !== ROOT_FOLDER) result.push(f);
    }
    const root = folders.find((f) => f.id === ROOT_FOLDER);
    if (root) result.push(root);
    return result;
  }, [folders]);

  // Une tache dont la zone a disparu retombe visuellement dans « A faire ».
  const inColumn = useCallback(
    (list, columnId) => sortTodos(
      list.filter((todo) => statusOf(todo) === columnId || (columnId === "todo" && !knownStatus.has(statusOf(todo))))
    ),
    [knownStatus, sortTodos],
  );

  async function addColumn() {
    const name = await noyauPrompt(tr("Nom de la nouvelle zone (ex: Idée, Backlog, En cours…) ?"), { confirmLabel: tr("Créer") });
    if (!name?.trim()) return;
    await run("column", () => api("/api/todos/columns", { method: "POST", body: JSON.stringify({ name }) }));
  }

  async function renameColumn(column, name) {
    setRenamingColumn(null);
    if (!name?.trim() || name.trim() === column.name) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function toggleColumnEnabled(column) {
    const next = column.enabled === false;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: next }) }));
  }

  async function removeColumn(column) {
    if (!await noyauConfirm(tr("Supprimer la zone « {0} » ? Ses tâches repartent dans « À faire ».", column.name), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    await run(`column:${column.id}`, () => api(`/api/todos/columns/${encodeURIComponent(column.id)}`, { method: "DELETE" }));
  }

  // A Kanban project whose folder is a Git repository: offer Tickets once, never forced.
  function renderTicketSuggestion() {
    const folder = folders.find((item) => item.id === openFolder);
    const project = folder?.projectId ? projects.find((item) => item.id === folder.projectId && item.canEdit !== false && (!item.access || item.access === "owner")) : null;
    const info = project ? projectTasks[project.id] : null;
    const dismissKey = project ? `noyau:tickets-suggest-dismissed:${project.id}` : "";
    if (!info?.codeRepo || info.mode !== "kanban" || project.taskMode || info.backend === "jira" || ticketSuggestDismissed.includes(project.id) || localStorage.getItem(dismissKey)) return null;
    const dismiss = () => { localStorage.setItem(dismissKey, "1"); setTicketSuggestDismissed((list) => [...list, project.id]); };
    return (
      <div className="task-ticket-suggest" role="status">
        <AppIcon name="branch" size={16}/>
        <p>{tr("Ce projet est un dépôt de code. Passer en mode Tickets ? Chaque tâche aura une clé ({0}-1), sa branche et se fermera à la fusion de sa PR.", info.prefix)}</p>
        <span className="task-ticket-suggest-actions">
        <button type="button" className="todo-command-btn" onClick={dismiss}>{tr("Non merci")}</button>
        <button type="button" className="todo-command-btn primary" disabled={busy === "tickets-suggest"} onClick={async () => { setBusy("tickets-suggest"); try { await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ taskMode: "tickets" }) }); await onProjectsChanged?.(); await load(); setError(""); } catch (failure) { setError(failure.message); } finally { setBusy(""); } }}>{tr("Passer en Tickets")}</button></span>
      </div>
    );
  }

  function renderTaskSettings() {
    const folder = folders.find((item) => item.id === openFolder);
    const project = folder?.projectId ? projects.find((item) => item.id === folder.projectId && item.canEdit !== false && (!item.access || item.access === "owner")) : null;
    return (
      <TaskSettingsPanel
        settings={taskSettings}
        project={project}
        projectTask={project ? projectTasks[project.id] : null}
        api={api}
        onJiraChanged={async () => { await onProjectsChanged?.(); await load(); }}
        onClose={() => setTaskSettingsOpen(false)}
        onSave={async (change) => { apply(await api("/api/todos/settings", { method: "PATCH", body: JSON.stringify(change) })); }}
        onSaveProject={async (change) => { await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify(change) }); await onProjectsChanged?.(); await load(); }}
      />
    );
  }

  // The agent starts on the task's branch (a ticket names it) and is tied to the task from its first turn.
  async function startAgentOn(todo) {
    const label = todo.key ? `${todo.key} ${todo.text}` : todo.text;
    setBusy(`agent:${todo.id}`);
    try {
      const result = await api("/api/sessions", { method: "POST", body: JSON.stringify({ assistant: "claude", name: label.slice(0, 60), todoId: todo.id }) });
      setError("");
      await load();
      if (result?.session?.id) onOpenAgent?.(result.session.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function toggleCorrection() {
    const next = !correction;
    setCorrection(next);
    await run("correction", () => api("/api/todos/settings", { method: "PATCH", body: JSON.stringify({ correction: next }) }));
  }

  function toggleColumn(column) {
    setCollapsedColumns((current) => {
      const next = { ...current, [column.id]: !current[column.id] };
      try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch { /* stockage optionnel */ }
      return next;
    });
  }

  async function shiftColumn(column, offset) {
    const order = columns.map((item) => item.id);
    const index = order.indexOf(column.id);
    const target = index + offset;
    if (index === -1 || target < 0 || target >= order.length) return;
    order.splice(target, 0, ...order.splice(index, 1));
    setColumns(order.map((id) => columns.find((item) => item.id === id)));
    await run(`column:${column.id}`, () => api("/api/todos/columns/order", { method: "PATCH", body: JSON.stringify({ ids: order }) }));
  }

  // Un dossier a la fois: la page liste les dossiers, le clic ouvre son contenu.
  function selectFolder(id, subId = null) {
    setOpenFolder(id);
    let targetSub = subId;
    if (targetSub === null) {
      try {
        targetSub = (id && localStorage.getItem(profileCacheKey(`todo-subfolder-${id}`))) || "all";
      } catch {
        targetSub = "all";
      }
    }
    setSubFolderFilter(targetSub);
    setDatePanel(null);
    setFilterTab("all");
    setAddingInColumn(null);
    setColumnText("");
    try {
      if (id) {
        localStorage.setItem(profileCacheKey("todo-folder"), id);
        localStorage.setItem(profileCacheKey(`todo-subfolder-${id}`), targetSub);
      } else {
        localStorage.removeItem(profileCacheKey("todo-folder"));
      }
    } catch { /* stockage optionnel */ }
  }

  const highlightTargetTodo = useCallback((targetInfo) => {
    if (!targetInfo) return;
    const targetId = targetInfo.id;
    const targetRef = targetInfo.ref ? String(targetInfo.ref).toUpperCase() : null;
    const found = todos.find((t) => t.id === targetId || (targetRef && (todoRef(t.id) === targetRef || String(t.ref || "").toUpperCase() === targetRef)));
    if (!found) return;
    setRevealedTodo(found.id);

    if (found.folderId && found.folderId !== openFolder) {
      selectFolder(found.folderId);
    }

    const isDone = found.status === "done" || Boolean(found.completed);
    if (isDone) {
      setCollapsedColumns((prev) => {
        const next = { ...prev, done: false };
        try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
        return next;
      });
    } else if (found.status && collapsedColumns[found.status]) {
      setCollapsedColumns((prev) => {
        const next = { ...prev, [found.status]: false };
        try { localStorage.setItem(profileCacheKey("todo-collapsed-columns"), JSON.stringify(next)); } catch {}
        return next;
      });
    }

    setTimeout(() => {
      const cardEl = document.querySelector(`[data-todo-id="${found.id}"]`) ||
                     (targetRef ? document.querySelector(`[data-todo-ref="${targetRef}"]`) : null);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
        cardEl.classList.remove("highlight-targeted");
        void cardEl.offsetWidth;
        cardEl.classList.add("highlight-targeted");
        setTimeout(() => {
          cardEl.classList.remove("highlight-targeted");
        }, 1800);
      }
    }, 220);
  }, [todos, openFolder, collapsedColumns]);

  useEffect(() => {
    const handleNavigate = (event) => {
      if (event.detail) {
        highlightTargetTodo(event.detail);
      }
    };
    window.addEventListener("noyau:navigate-todo", handleNavigate);

    try {
      const pendingRaw = sessionStorage.getItem("noyau-target-todo");
      if (pendingRaw) {
        sessionStorage.removeItem("noyau-target-todo");
        const parsed = JSON.parse(pendingRaw);
        setTimeout(() => highlightTargetTodo(parsed), 250);
      }
    } catch {}

    return () => window.removeEventListener("noyau:navigate-todo", handleNavigate);
  }, [highlightTargetTodo]);

  // Lien externe (?todo=<id ou *REF>): on attend que la liste soit chargee pour ouvrir la fiche.
  const urlTodoRef = React.useRef(new URLSearchParams(location.search).get("todo"));
  useEffect(() => {
    const target = urlTodoRef.current;
    if (!target || !todos.length) return;
    const ref = `*${target.replace(/^\*/, "").toUpperCase()}`;
    const found = todos.find((t) => t.id === target || todoRef(t.id) === ref);
    if (!found) return;
    urlTodoRef.current = null;
    const params = new URLSearchParams(location.search);
    params.delete("todo");
    history.replaceState(history.state, "", `${location.pathname}?${params}`);
    highlightTargetTodo({ id: found.id });
    setTodoDetail(found);
  }, [todos, highlightTargetTodo]);

  function changeSubFolderFilter(subId) {
    setSubFolderFilter(subId);
    try {
      if (openFolder) {
        localStorage.setItem(profileCacheKey(`todo-subfolder-${openFolder}`), subId);
      }
    } catch { /* stockage optionnel */ }
  }

  function switchViewMode(mode) {
    setViewMode(mode);
    try {
      localStorage.setItem(profileCacheKey("todo-view-mode"), mode);
    } catch { /* stockage optionnel */ }
  }

  function createFolder() {
    setFolderModal({ parentFolder: null });
  }

  function createSubFolder(parentFolder) {
    setFolderModal({ parentFolder });
  }

  async function handleFolderCreated(folderData) {
    await run("folder", () => api("/api/todos/folders", {
      method: "POST",
      body: JSON.stringify(folderData),
    }));
  }

  async function renameFolder(folder) {
    const name = await noyauPrompt(tr("Nouveau nom du dossier ?"), { value: folder.name, confirmLabel: tr("Renommer") });
    if (!name?.trim() || name === folder.name) return;
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
  }

  async function removeFolder(folder) {
    setFolderToDelete(null);
    if (openFolder === folder.id) selectFolder(null);
    await run(folder.id, () => api(`/api/todos/folders/${encodeURIComponent(folder.id)}`, { method: "DELETE" }));
  }

  // Les projets ouvrent la liste, les dossiers libres suivent, le hors-dossier ferme la marche.
  const sections = useMemo(() => {
    const rank = (folder) => folder.projectId ? 0 : folder.id === ROOT_FOLDER ? 2 : 1;
    const rootFolders = folders.filter((folder) => !folder.parentId);
    return [...rootFolders]
      .sort((a, b) => rank(a) - rank(b))
      .map((folder) => {
        const subFolderIds = new Set();
        const collectDescendants = (parentId) => {
          for (const f of folders) {
            if (f.parentId === parentId && !subFolderIds.has(f.id)) {
              subFolderIds.add(f.id);
              collectDescendants(f.id);
            }
          }
        };
        collectDescendants(folder.id);
        const subFolders = folders.filter((f) => subFolderIds.has(f.id));
        const folderIds = new Set([folder.id, ...subFolderIds]);
        const items = todos.filter((todo) =>
          folderIds.has(todo.folderId || ROOT_FOLDER) ||
          (folder.projectId && todo.projectId === folder.projectId)
        );
        return { folder, subFolders, items };
      })
      .filter((section) => section.folder.id !== ROOT_FOLDER || section.items.length);
  }, [folders, todos]);

  // Glisser-deposer: on reordonne localement avec hysteresis sans jitter, on confirme au relachement.
  function startDrag(event, todo, items) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      id: todo.id,
      folderId: todo.folderId || ROOT_FOLDER,
      items,
      startIndex: items.findIndex((item) => item.id === todo.id),
      targetIndex: items.findIndex((item) => item.id === todo.id),
      startY: event.clientY,
      lastHysteresisY: event.clientY,
    };
    setDragging(todo.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag) return;
    const deltaY = event.clientY - drag.lastHysteresisY;
    const HYSTERESIS_THRESHOLD = 18;
    if (Math.abs(deltaY) < HYSTERESIS_THRESHOLD) return;
    let nextIndex = drag.targetIndex;
    for (let index = 0; index < drag.items.length; index += 1) {
      const node = rowRefs.current.get(drag.items[index].id);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
        nextIndex = index;
        break;
      }
    }
    if (nextIndex !== drag.targetIndex) {
      drag.targetIndex = nextIndex;
      drag.lastHysteresisY = event.clientY;
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging("");
    event.currentTarget.releasePointerCapture?.(drag.pointerId);
    if (event.type === "pointercancel") return;
    const dropTarget = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const sourceTodo = todos.find((item) => item.id === drag.id);
    if (sourceTodo && dropTarget) { const changes = todoDropChange(sourceTodo, { folderId: dropTarget.dataset.dropFolder, status: dropTarget.dataset.dropStatus }); if (changes) update(sourceTodo, changes); return; }
    if (drag.targetIndex === drag.startIndex) return;

    const source = drag.items[drag.startIndex];
    const isDone = source.status === "done" || source.completed;
    const target = drag.items[drag.targetIndex];
    let beforeId = drag.targetIndex > drag.startIndex ? drag.items[drag.targetIndex + 1]?.id || null : target?.id || null;

    if (!beforeId && !isDone) {
      const activeDone = todos.filter((t) => (t.folderId || ROOT_FOLDER) === (drag.folderId || ROOT_FOLDER) && (t.completed || t.status === "done"));
      if (activeDone.length > 0) {
        beforeId = activeDone[0].id;
      }
    }

    await run(drag.id, () => api(`/api/todos/${encodeURIComponent(drag.id)}/move`, { method: "POST", body: JSON.stringify({ beforeId }) }));
  }

  function handleBoardDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function handleBoardDrop(event, targetStatus) {
    event.preventDefault();
    const todoId = event.dataTransfer.getData("text/plain");
    if (!todoId) return;
    const targetTodo = todos.find((t) => t.id === todoId);
    if (!targetTodo) return;
    const currentStatus = targetTodo.status || (targetTodo.completed ? "done" : "todo");
    if (currentStatus !== targetStatus) {
      update(targetTodo, { status: targetStatus });
    }
  }

  function handleFolderDrop(event, folderId) {
    event.preventDefault(); event.stopPropagation();
    const todo = todos.find((item) => item.id === event.dataTransfer.getData("text/plain"));
    const changes = todoDropChange(todo, { folderId }); if (changes) update(todo, changes);
  }
  function boardTouchStart(event, todo) {
    if (event.pointerType === "mouse") return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true }; setDragging(todo.id);
  }
  function boardTouchEnd(event) {
    const drag = dragRef.current; if (!drag?.board) return;
    dragRef.current = null; setDragging("");
    try { event.currentTarget.releasePointerCapture?.(drag.pointerId); } catch { /* pointer already gone */ }
    if (event.type === "pointercancel") return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-folder], [data-drop-status]");
    const todo = todos.find((item) => item.id === drag.id); if (!todo || !target) return;
    const changes = todoDropChange(todo, { folderId: target.dataset.dropFolder, status: target.dataset.dropStatus }); if (changes) update(todo, changes);
  }

  // Phone cards have no visible handle: holding a card still for a moment picks it up, then it drops on a zone or subfolder.
  const longPressRef = useRef(null);
  function cancelLongPress() {
    const press = longPressRef.current; if (!press) return;
    clearTimeout(press.timer); press.card.closest(".ny-swipe")?.removeAttribute("data-holding");
    document.removeEventListener("touchmove", press.block, { capture: true }); document.removeEventListener("touchend", press.block, { capture: true });
    longPressRef.current = null;
  }
  function boardLongPressStart(event, todo) {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button, select, a, input, summary, .todo-text-input:focus")) return;
    cancelLongPress();
    const card = event.currentTarget;
    const press = { x: event.clientX, y: event.clientY, card, held: false, block: (touch) => { if (touch.cancelable) touch.preventDefault(); } };
    press.timer = setTimeout(() => {
      press.held = true; card.closest(".ny-swipe")?.setAttribute("data-holding", "");
      // Non-passive listeners keep the page from scrolling and the title from taking focus while a card is carried.
      document.addEventListener("touchmove", press.block, { capture: true, passive: false }); document.addEventListener("touchend", press.block, { capture: true, passive: false });
      try { card.setPointerCapture(event.pointerId); } catch { /* finger already lifted */ }
      dragRef.current = { id: todo.id, pointerId: event.pointerId, board: true }; setDragging(todo.id); hapticTick(true);
    }, 450);
    longPressRef.current = press;
  }
  function boardLongPressMove(event) {
    const press = longPressRef.current;
    if (press && !press.held && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancelLongPress();
  }
  function boardLongPressEnd(event) {
    const held = longPressRef.current?.held; cancelLongPress();
    if (held) boardTouchEnd(event);
  }
  useEffect(() => cancelLongPress, []);

  const todoReadOnly = (todo) => folders.find((item) => item.id === (todo.folderId || ROOT_FOLDER))?.access === "read";

  // A task opened from a link or a notification is always rendered, even past the current step.
  const shownCount = (key, list) => {
    const target = revealedTodo ? list.findIndex((todo) => todo.id === revealedTodo) : -1;
    return Math.max(renderLimits[key] || TODO_RENDER_STEP, target + 1);
  };
  const visibleSlice = (key, list) => list.slice(0, shownCount(key, list));
  function showMoreButton(key, list) {
    const shown = shownCount(key, list);
    if (list.length <= shown) return null;
    return (
      <button type="button" className="todo-done-toggle todo-show-more" onClick={() => setRenderLimits((current) => ({ ...current, [key]: shown + TODO_RENDER_STEP }))}>
        {tr("Afficher {0} de plus", Math.min(TODO_RENDER_STEP, list.length - shown))}
      </button>
    );
  }

  function renderBoardCard(todo, currentColumn) {
    const readOnly = todoReadOnly(todo);
    const activeColumns = columns.filter((item) => item.enabled !== false);
    const columnIndex = columns.findIndex((item) => item.id === currentColumn);
    const column = columns[columnIndex] || columns[0];
    const activeIndex = activeColumns.findIndex((item) => item.id === currentColumn);
    const previousColumn = activeIndex > 0 ? activeColumns[activeIndex - 1] : null;
    const nextColumn = activeIndex >= 0 && activeIndex < activeColumns.length - 1 ? activeColumns[activeIndex + 1] : null;
    const nextCycleColumn = activeColumns.length > 0
      ? (activeColumns[(activeIndex + 1) % activeColumns.length] || activeColumns[0])
      : column;
    const isDone = column?.kind === "done";
    const isReview = column?.kind === "review";
    const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
    const commentsCount = todo.comments?.length || 0;
    const commentsOpen = !!openComments[todo.id];
    const expanded = !!expandedCards[todo.id];
    const overflows = !!overflowCards[todo.id];
    const folderObj = folders.find((f) => f.id === (todo.folderId || ROOT_FOLDER));
    const reference = todoRef(todo.id);

    const doneColumn = activeColumns.find((item) => item.kind === "done") || columns.find((item) => item.kind === "done");
    const openColumn = activeColumns.find((item) => item.kind !== "done" && item.kind !== "review") || activeColumns[0];
    const leadingTarget = isDone ? openColumn : doneColumn;
    return (
      <SwipeRow key={todo.id} className="todo-board-swipe" disabled={readOnly}
        leading={leadingTarget && { label: isDone ? tr("Rouvrir") : tr("Terminer"), icon: isDone ? "refresh" : "check", tone: "success", onAction: () => update(todo, { status: leadingTarget.id }) }}
        trailing={{ label: tr("Supprimer"), icon: "trash", tone: "danger", dismiss: true, onAction: () => swipeRemoveTodo(todo) }}>
      <div
        data-todo-id={todo.id}
        data-todo-ref={reference}
        className={`todo-board-card ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${expanded ? "expanded" : ""}${readOnly ? " is-readonly" : ""}${dragging === todo.id ? " dragging" : ""}`}
        draggable={!readOnly}
        onPointerDownCapture={readOnly ? undefined : (event) => boardLongPressStart(event, todo)}
        onPointerMoveCapture={readOnly ? undefined : boardLongPressMove}
        onPointerUpCapture={readOnly ? undefined : boardLongPressEnd}
        onPointerCancelCapture={readOnly ? undefined : boardLongPressEnd}
        onContextMenu={(e) => { if (longPressRef.current) e.preventDefault(); }}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", todo.id);
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        <div
          className="todo-card-top"
          onClick={() => { if (overflows || expanded) setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}
        >
          {!readOnly && <button type="button" className="todo-board-drag-handle" data-no-swipe="" aria-label={tr("Déplacer {0}", todo.text)} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => boardTouchStart(event, todo)} onPointerUp={boardTouchEnd} onPointerCancel={boardTouchEnd}>⠿</button>}
          <button
            type="button"
            className={`todo-tri-box status-${column?.kind || "custom"}`}
            onClick={(event) => { event.stopPropagation(); update(todo, { status: nextCycleColumn.id }); }}
            disabled={readOnly || busy === todo.id}
            title={tr("{0} — cliquer pour passer à : {1}", column?.name || tr("Zone"), nextCycleColumn?.name || tr("Suivant"))}
            aria-label={tr("{0} — changer d'état", column?.name || tr("Zone"))}
          >
            {isDone && <span className="todo-tri-icon done-check">✓</span>}
            {isReview && <span className="todo-tri-icon review-bar" />}
            {!isDone && !isReview && column?.kind === "custom" && <span className="todo-tri-icon custom-dot">○</span>}
            {column?.kind === "doing" && <span className="todo-tri-icon custom-dot">◔</span>}
          </button>
          <div className="todo-card-text">
            <TodoInlineText
              text={todo.text}
              expanded={expanded}
              onOverflow={(value) => noteOverflow(todo.id, value)}
              onSave={(newText) => update(todo, { text: newText })}
              disabled={readOnly || busy === todo.id}
            />
          </div>
          {(overflows || expanded) && (
            <button
              type="button"
              className="todo-card-expand"
              onClick={(event) => { event.stopPropagation(); setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}
              title={expanded ? tr("Replier le texte") : tr("Déplier le texte")}
              aria-label={expanded ? tr("Replier le texte") : tr("Déplier le texte")}
            >{expanded ? "⌃" : "⌄"}</button>
          )}
          {!readOnly && <button type="button" className="todo-card-delete" onClick={(event) => { event.stopPropagation(); removeTodo(todo); }} title={tr("Supprimer la tâche")} aria-label={tr("Supprimer la tâche")}><AppIcon name="trash" size={15}/></button>}
          {!readOnly && <TodoCardMenu>
              {todo.projectId && !isDone && <button type="button" onClick={() => startAgentOn(todo)} disabled={busy === `agent:${todo.id}`}>{todo.sessionId && !todo.sessionArchived ? tr("Démarrer un autre agent") : tr("Démarrer un agent")}</button>}
              {previousColumn && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); update(todo, { status: previousColumn.id }); }}>
                  {tr("Déplacer vers :")}{" "}{previousColumn.name}
                </button>
              )}
              {nextColumn && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); update(todo, { status: nextColumn.id }); }}>
                  {tr("Déplacer vers :")}{" "}{nextColumn.name}
                </button>
              )}
              {(overflows || expanded) && (
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setExpandedCards((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                  {expanded ? tr("Replier le texte") : tr("Déplier le texte")}
                </button>
              )}
              <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((c) => (c === todo.id ? null : todo.id)); }}>
                {todo.dueDate ? tr("Modifier la date limite") : tr("Ajouter une date limite")}
              </button>
              <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                {tr("Commentaires (")}{commentsCount})
              </button>
              <label className="todo-card-menu-move">
                <span>{tr("Attribuée à")}</span>
                <select
                  value={getTodoAssignee(todo)}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, {
                      assignee: nextVal,
                      shared: nextVal === "all" || nextVal === "both",
                    });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Changer l'attribution")}
                >
                  <AssigneeOptions />
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Priorité")}</span>
                <select
                  value={todo.priority || "medium"}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { priority: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Priorité de la tâche")}
                >
                  <option value="high">{tr("Haute")}</option>
                  <option value="medium">{tr("Moyenne")}</option>
                  <option value="low">{tr("Basse")}</option>
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Zone")}</span>
                <select
                  value={statusOf(todo)}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { status: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Déplacer vers une autre zone")}
                >
                  {columns.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="todo-card-menu-move">
                <span>{tr("Déplacer vers")}</span>
                <select
                  value={todo.folderId || ROOT_FOLDER}
                  onChange={(event) => {
                    const next = event.target.value;
                    event.target.closest("details")?.removeAttribute("open");
                    update(todo, { folderId: next });
                  }}
                  disabled={busy === todo.id}
                  aria-label={tr("Déplacer la tâche vers un autre projet ou dossier")}
                >
                  {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="danger"
                onClick={(e) => {
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  removeTodo(todo);
                }}
                disabled={busy === `del:${todo.id}`}
              >
                {tr("Supprimer la tâche")}
              </button>
          </TodoCardMenu>}
        </div>

        <div className="todo-card-meta">
          <div className="todo-card-pills">
            <TaskKeyPill todo={todo} fallback={reference} onCopy={writeClipboard} />
            {todo.priority === "high" && (
              <span className="todo-pill-badge prio-high" title={tr("Priorité haute — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>
                {tr("Haute")}
              </span>
            )}
            {todo.priority === "low" && (
              <span className="todo-pill-badge prio-low" title={tr("Priorité basse — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>
                {tr("Basse")}
              </span>
            )}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("Attribuée à {0}", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            {todo.takenBy && (
              <span className="todo-pill-badge taken-pill" title={tr("Prise par l'agent {0}", todo.takenBy)}>
                {`IA · ${todo.takenBy}`}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.unread > 0 && (
              <button
                type="button"
                className="todo-unread-pill"
                onClick={() => markSeen(todo.id)}
                title={trCount(todo.unread, "{0} non lu", "{0} non lus")}
              >● {todo.unread}</button>
            )}
            {openFolder === "all" && folderObj && (
              <span className="todo-folder-pill" title={`Dossier : ${folderObj.name}`}>{tr(folderObj.name)}</span>
            )}
          </div>

          <div className="todo-card-badges">
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-pill ${overdue ? "overdue" : "has-date"} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((c) => (c === todo.id ? null : todo.id))}
                disabled={busy === todo.id}
                title={tr("Date limite : {0}", todo.dueDate)}
              >
                <AppIcon name="calendar" size={13}/>
                <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
              </button>
            )}
            {commentsCount > 0 && (
              <button
                type="button"
                className={`todo-comments-trigger ${commentsOpen ? "active" : ""}`}
                onClick={() => {
                  setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] }));
                  if (todo.unread) markSeen(todo.id);
                }}
                title={`Commentaires (${commentsCount})`}
              >
                <AppIcon name="chat" size={13}/>
                <span>{commentsCount}</span>
              </button>
            )}
          </div>
        </div>

        <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => doneColumn && update(todo, { status: doneColumn.id })} onDismiss={() => update(todo, { proposal: null })} />

        {datePanel === todo.id && (
          <div className="todo-date-popover">
            <button type="button" onClick={async () => { await update(todo, { dueDate: localIsoDate() }); setDatePanel(null); }}>{tr("Auj.")}</button>
            <button type="button" onClick={async () => { await update(todo, { dueDate: shiftIsoDate(1) }); setDatePanel(null); }}>{tr("Demain")}</button>
            <button type="button" onClick={async () => { await update(todo, { dueDate: shiftIsoDate(7) }); setDatePanel(null); }}>+7 j</button>
            <input
              type="date"
              value={todo.dueDate || ""}
              onChange={async (event) => { await update(todo, { dueDate: event.target.value || null }); setDatePanel(null); }}
              disabled={busy === todo.id}
              aria-label={tr("Date limite")}
            />
            <button
              type="button"
              className="clear"
              onClick={async () => { await update(todo, { dueDate: null }); setDatePanel(null); }}
              disabled={busy === todo.id || !todo.dueDate}
              title={tr("Effacer la date")}
            >×</button>
          </div>
        )}

        {commentsOpen && (
          <div className="todo-comments-panel">
            <div className="todo-comments-header">
              <strong>{tr("Commentaires (")}{commentsCount})</strong>
              <small>{tr("Discussions et notes illimitées")}</small>
            </div>
            <div className="todo-comments-list">
              {todo.comments && todo.comments.map((comment) => {
                const isAgent = isCommentByAgent(comment);
                const authorText = comment.author
                  ? (isAgent ? (comment.author.startsWith("IA ·") ? comment.author : `IA · ${comment.author}`) : comment.author)
                  : (isAgent ? "IA" : tr("Vous"));
                return (
                  <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={comment.id}>
                    <div className="todo-comment-meta">
                      <CommentAvatar comment={comment} isAgent={isAgent} />
                      <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                        {authorText}
                      </strong>
                      <span className="todo-comment-time">{formatCommentDate(comment.createdAt)}</span>
                      <button
                        className="todo-comment-delete"
                        onClick={() => removeComment(todo, comment.id)}
                        disabled={busy === `comment-del:${comment.id}`}
                        title={tr("Supprimer ce commentaire")}
                      >×</button>
                    </div>
                    <p className="todo-comment-text">{comment.text}</p>
                  </div>
                );
              })}
              {(!todo.comments || !todo.comments.length) && (
                <p className="todo-comments-empty">{tr("Aucun commentaire pour le moment.")}</p>
              )}
            </div>
            <form className="todo-comment-form" onSubmit={(e) => addComment(todo, e)}>
              <input
                value={newComment[todo.id] || ""}
                onChange={(e) => setNewComment({ ...newComment, [todo.id]: e.target.value })}
                placeholder={tr("Ajouter un commentaire ou une note…")}
                maxLength="2000"
              />
              <button className="primary" disabled={busy === `comment:${todo.id}` || !(newComment[todo.id] || "").trim()}>
                {busy === `comment:${todo.id}` ? "…" : tr("Commenter")}
              </button>
            </form>
          </div>
        )}
      </div>
      </SwipeRow>
    );
  }

  function folderRow(todo, items) {
    const status = todo.status || (todo.completed ? "done" : "todo");
    const isDone = status === "done";
    const isReview = status === "review";
    const currentColumn = columns.find((c) => c.id === status);
    const isCustom = !isDone && !isReview && status !== "todo";
    const overdue = todo.dueDate && todo.dueDate < localIsoDate() && !isDone;
    const commentsCount = todo.comments?.length || 0;
    const commentsOpen = !!openComments[todo.id];
    const readOnly = todoReadOnly(todo);

    function cycleStatus() {
      const activeCols = columns.filter((c) => c.enabled !== false);
      if (activeCols.length === 0) return;
      const colIndex = activeCols.findIndex((c) => c.id === status);
      const nextCol = colIndex >= 0 ? activeCols[(colIndex + 1) % activeCols.length] : activeCols[0];
      update(todo, { status: nextCol.id });
    }

    return (
      <React.Fragment key={todo.id}>
        <SwipeRow className="todo-swipe" disabled={readOnly}
          leading={{ label: isDone ? tr("Rouvrir") : tr("Terminer"), icon: isDone ? "refresh" : "check", tone: "success", onAction: () => update(todo, { status: isDone ? "todo" : "done" }) }}
          trailing={{ label: tr("Supprimer"), icon: "trash", tone: "danger", dismiss: true, onAction: () => swipeRemoveTodo(todo) }}>
        <article
          data-todo-id={todo.id}
          data-todo-ref={todoRef(todo.id)}
          className={`todo-item ${isDone ? "completed" : ""} ${isReview ? "in-review" : ""} ${dragging === todo.id ? "dragging" : ""}${readOnly ? " is-readonly" : ""}`}
          ref={(node) => { if (node) rowRefs.current.set(todo.id, node); else rowRefs.current.delete(todo.id); }}
        >
          {!readOnly && <button
            className="todo-drag"
            data-no-swipe=""
            onPointerDown={(event) => startDrag(event, todo, items)}
            onPointerMove={dragOver}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            aria-label={tr("Déplacer {0}", todo.text)}
          >⠿</button>}
          <div className="todo-item-main">
            <button
              type="button"
              className={`todo-tri-box status-${status}`}
              onClick={cycleStatus}
              disabled={readOnly || busy === todo.id}
              title={currentColumn ? `${currentColumn.name} (cliquer pour changer de zone)` : tr("Changer d'état")}
              aria-label={tr("Changer état de {0}", todo.text)}
            >
              {isDone && <span className="todo-tri-icon done-check">✓</span>}
              {isReview && <span className="todo-tri-icon review-bar" />}
              {isCustom && <span className="todo-tri-icon custom-dot">○</span>}
            </button>
            <div className="todo-text-group">
              <TodoInlineText
                text={todo.text}
                onSave={(newText) => update(todo, { text: newText })}
                disabled={readOnly || busy === todo.id}
              />
              <small className={overdue ? "overdue" : isReview ? "status-review-label" : isCustom ? "status-custom-label" : ""}>
                {isDone ? completedLabel(todo.completedAt) || tr("Terminée") : isReview ? tr("◐ À vérifier / tester") : isCustom ? ` ${currentColumn?.name || tr("Zone")}` : todoDueLabel(todo.dueDate)}
              </small>
            </div>
          </div>
          <div className="todo-actions">
            <TaskKeyPill todo={todo} fallback={todoRef(todo.id)} onCopy={writeClipboard} />
            {todo.priority === "high" && <span className="todo-pill-badge prio-high" title={tr("Priorité haute — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>{tr("Haute")}</span>}
            {todo.priority === "low" && <span className="todo-pill-badge prio-low" title={tr("Priorité basse — cliquer pour modifier")} onClick={() => { if (!readOnly) cyclePriority(todo); }}>{tr("Basse")}</span>}
            {todo.assignee && todo.assignee !== "all" && (
              <span className={`todo-pill-badge assignee-pill ${assigneeClass(getTodoAssignee(todo))}`} title={tr("Attribuée à {0}", assigneeName(getTodoAssignee(todo)))}>
                {assigneeName(getTodoAssignee(todo))}
              </span>
            )}
            <TaskLinkPills todo={todo} onOpenAgent={onOpenAgent} />
            {todo.dueDate && (
              <button
                type="button"
                className={`todo-date-trigger dated ${overdue ? "overdue" : ""} ${datePanel === todo.id ? "active" : ""}`}
                onClick={() => setDatePanel((current) => current === todo.id ? null : todo.id)}
                disabled={readOnly || busy === todo.id}
                title={tr("Date limite : {0}", todo.dueDate)}
              >
                <AppIcon name="calendar" size={13}/>
                <span>{todo.dueDate.slice(5).split("-").reverse().join("/")}</span>
              </button>
            )}
            {commentsCount > 0 && (
              <button
                type="button"
                className={`todo-comments-trigger ${commentsOpen ? "active" : ""}`}
                onClick={() => {
                  setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] }));
                  if (todo.unread) markSeen(todo.id);
                }}
                title={`Commentaires (${commentsCount})`}
              >
                <AppIcon name="chat" size={13}/>
                <span>{commentsCount}</span>
              </button>
            )}
            {todo.unread > 0 && <button type="button" className="todo-unread-pill" onClick={() => markSeen(todo.id)} title={tr("Marquer comme lu")}>● {todo.unread}</button>}
            {!readOnly && <button type="button" className="todo-card-delete" onClick={(event) => { event.stopPropagation(); removeTodo(todo); }} title={tr("Supprimer la tâche")} aria-label={tr("Supprimer la tâche")}><AppIcon name="trash" size={15}/></button>}
            {!readOnly && <TodoCardMenu>
                {todo.projectId && !isDone && <button type="button" onClick={() => startAgentOn(todo)} disabled={busy === `agent:${todo.id}`}>{todo.sessionId && !todo.sessionArchived ? tr("Démarrer un autre agent") : tr("Démarrer un agent")}</button>}
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setDatePanel((c) => (c === todo.id ? null : todo.id)); }}>
                  {todo.dueDate ? tr("Modifier la date limite") : tr("Ajouter une date limite")}
                </button>
                <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setOpenComments((prev) => ({ ...prev, [todo.id]: !prev[todo.id] })); }}>
                  {tr("Commentaires (")}{commentsCount})
                </button>
                <label className="todo-card-menu-move">
                  <span>{tr("Zone")}</span>
                  <select
                    value={status}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { status: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Zone de la tâche")}
                  >
                    {columns.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Attribuée à")}</span>
                  <select
                    value={getTodoAssignee(todo)}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, {
                        assignee: nextVal,
                        shared: nextVal === "all" || nextVal === "both",
                      });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Attribution de la tâche")}
                  >
                    <AssigneeOptions />
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Priorité")}</span>
                  <select
                    value={todo.priority || "medium"}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { priority: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Priorité de la tâche")}
                  >
                    <option value="high">{tr("Haute")}</option>
                    <option value="medium">{tr("Moyenne")}</option>
                    <option value="low">{tr("Basse")}</option>
                  </select>
                </label>
                <label className="todo-card-menu-move">
                  <span>{tr("Déplacer vers")}</span>
                  <select
                    value={todo.folderId || ROOT_FOLDER}
                    onChange={(event) => {
                      const next = event.target.value;
                      event.target.closest("details")?.removeAttribute("open");
                      update(todo, { folderId: next });
                    }}
                    disabled={busy === todo.id}
                    aria-label={tr("Dossier")}
                  >
                    {hierarchicalFolders.map((item) => <option value={item.id} key={item.id}>{item.parentId ? `  ↳ ${item.name}` : item.name}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="danger"
                  onClick={(e) => {
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    removeTodo(todo);
                  }}
                  disabled={busy === `del:${todo.id}`}
                >
                  {tr("Supprimer la tâche")}
                </button>
            </TodoCardMenu>}
          </div>
          <TaskProposal todo={todo} readOnly={readOnly} onValidate={() => update(todo, { status: "done" })} onDismiss={() => update(todo, { proposal: null })} />
          {datePanel === todo.id && <div className="todo-inline-panel todo-date-panel"><span>{tr("Date limite")}</span><input type="date" value={todo.dueDate || ""} onChange={async (event) => { await update(todo, { dueDate: event.target.value || null }); setDatePanel(null); }} disabled={busy === todo.id} /><button onClick={async () => { await update(todo, { dueDate: null }); setDatePanel(null); }} disabled={busy === todo.id || !todo.dueDate}>{tr("Effacer")}</button></div>}
        </article>
        </SwipeRow>
        {commentsOpen && (
          <div className="todo-comments-panel">
            <div className="todo-comments-header">
              <strong>{tr("Commentaires (")}{commentsCount})</strong>
              <small>{tr("Discussions et notes illimitées")}</small>
            </div>
            <div className="todo-comments-list">
              {todo.comments && todo.comments.map((comment) => {
                const isAgent = isCommentByAgent(comment);
                const authorText = comment.author
                  ? (isAgent ? (comment.author.startsWith("IA ·") ? comment.author : `IA · ${comment.author}`) : comment.author)
                  : (isAgent ? "IA" : tr("Vous"));
                return (
                  <div className={`todo-comment-item ${isAgent ? "comment-agent" : "comment-user"}`} key={comment.id}>
                    <div className="todo-comment-meta">
                      <CommentAvatar comment={comment} isAgent={isAgent} />
                      <strong className={`todo-comment-author ${isAgent ? "agent" : "user"}`}>
                        {authorText}
                      </strong>
                      <span className="todo-comment-time">{formatCommentDate(comment.createdAt)}</span>
                      <button
                        className="todo-comment-delete"
                        onClick={() => removeComment(todo, comment.id)}
                        disabled={busy === `comment-del:${comment.id}`}
                        title={tr("Supprimer ce commentaire")}
                      >×</button>
                    </div>
                    <p className="todo-comment-text">{comment.text}</p>
                  </div>
                );
              })}
              {(!todo.comments || !todo.comments.length) && (
                <p className="todo-comments-empty">{tr("Aucun commentaire pour le moment.")}</p>
              )}
            </div>
            <form className="todo-comment-form" onSubmit={(e) => addComment(todo, e)}>
              <input
                value={newComment[todo.id] || ""}
                onChange={(e) => setNewComment({ ...newComment, [todo.id]: e.target.value })}
                placeholder={tr("Ajouter un commentaire ou une note…")}
                maxLength="2000"
              />
              <button className="primary" disabled={busy === `comment:${todo.id}` || !(newComment[todo.id] || "").trim()}>
                {busy === `comment:${todo.id}` ? "…" : tr("Commenter")}
              </button>
            </form>
          </div>
        )}
      </React.Fragment>
    );
  }

  const openCount = todos.filter((todo) => (todo.status || (todo.completed ? "done" : "todo")) === "todo").length;
  const reviewCount = todos.filter((todo) => todo.status === "review").length;
  const doneCount = todos.filter((todo) => (todo.status === "done" || todo.completed)).length;
  const globalUnread = totalTodoUnread(todos);
  const activeSection = sections.find((section) => section.folder.id === openFolder);
  const active = openFolder === "all"
    ? { folder: { id: "all", name: tr("Toutes les tâches") }, subFolders: [], items: todos, rawItems: todos }
    : activeSection
      ? {
          folder: activeSection.folder,
          subFolders: activeSection.subFolders || [],
          items: subFolderFilter === "all"
            ? activeSection.items
            : subFolderFilter === "__unread__" ? activeSection.items.filter((todo) => countedTodoUnread(todo) > 0)
            : activeSection.items.filter((todo) => todo.folderId === subFolderFilter || (subFolderFilter === activeSection.folder.id && (!todo.folderId || todo.folderId === ROOT_FOLDER))),
          rawItems: activeSection.items,
        }
      : null;

  if (!active) {
    return (
      <div className="page todos-page">
        {showCalendar && (
          <TodoCalendar
            todos={todos}
            folders={folders}
            projects={projects}
            onSelectDate={() => {}}
            onTodoClick={(todo) => {
              if (todo.folderId) selectFolder(todo.folderId);
            }}
          />
        )}
        {folderModal && (
          <FolderCreateModal
            parentFolder={folderModal.parentFolder}
            onClose={() => setFolderModal(null)}
            onCreated={handleFolderCreated}
          />
        )}
      {todoUndo && <div className="ny-undo-toast" role="status" aria-live="polite" key={todoUndo.key}>
        <span>{tr("Tâche supprimée")}</span>
        <button type="button" onClick={undoSwipeRemove}>{tr("Annuler")}</button>
        <i className="ny-undo-progress" aria-hidden="true" />
      </div>}
      {shareDialog}
      {folderToDelete && <TodoFolderDeleteModal folder={folderToDelete} busy={busy === folderToDelete.id} onCancel={() => setFolderToDelete(null)} onConfirm={() => removeFolder(folderToDelete)} />}
        <section className="hero-row todos-hero">
          <div>
            <h1>{tr("Tâches")}</h1>
            <p className="muted">
              {openCount}{" "}{tr("à faire")}
              {reviewCount > 0 ? tr(" · {0} à vérifier", reviewCount) : ""}
              {doneCount > 0 ? trCount(doneCount, " · {0} terminée", " · {0} terminées") : ""} · {storage}
            </p>
          </div>
          {renderCommandBar(
            <button type="button" className="todo-command-btn" onClick={createFolder} disabled={busy === "folder"}>{tr("+ Dossier")}</button>
          )}
        </section>
        {error && <p className="finance-error todo-error">{error}</p>}
        {viewMode === "raw" ? (
          renderRawView()
        ) : (
          <section className="todo-folder-grid">
          <button className="panel todo-folder-card all-tasks" onClick={() => selectFolder("all")}>
            <span className="todo-folder-name">{" "}<span className="todo-folder-label">{tr("Toutes les tâches")}</span>{globalUnread > 0 && <b className="todo-unread-badge" title={trCount(globalUnread, "{0} changement non lu", "{0} changements non lus")}>{globalUnread}</b>}</span>
            <span className="todo-folder-meta">
              {openCount}{" "}{tr("à faire")}{reviewCount > 0 ? tr(" · {0} à vérifier", reviewCount) : ""}{doneCount > 0 ? trCount(doneCount, " · {0} terminée", " · {0} terminées") : ""}
            </span>
          </button>
          {sections.map(({ folder, subFolders, items }) => {
            const folderTodos = items.filter((todo) => (todo.status || (todo.completed ? "done" : "todo")) === "todo");
            const folderReviews = items.filter((todo) => todo.status === "review");
            const folderDone = items.filter((todo) => todo.status === "done" || todo.completed);
            const late = folderTodos.filter((todo) => todo.dueDate && todo.dueDate < localIsoDate()).length;
            const folderUnread = totalTodoUnread(items);
            return (
              <div className="panel todo-folder-card" key={folder.id} role="button" tabIndex={0} onClick={() => selectFolder(folder.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectFolder(folder.id); } }}>
                {folder.id !== ROOT_FOLDER && folder.ownerProfileId === undefined && (
                  <button
                    type="button"
                    className="todo-folder-delete"
                    onClick={(event) => { event.stopPropagation(); setFolderToDelete({ ...folder, count: items.length }); }}
                    disabled={busy === folder.id}
                    title={tr("Supprimer la liste « {0} »", folder.name)}
                    aria-label={tr("Supprimer la liste {0}", folder.name)}
                  ><AppIcon name="trash" size={16}/></button>
                )}
                <span className="todo-folder-name">
                  {folder.projectId && projects.find((p) => p.id === folder.projectId)?.logoUrl && (
                    <ProjectImage src={projects.find((p) => p.id === folder.projectId).logoUrl} alt="" className="todo-card-project-logo" />
                  )}
                  <span className="todo-folder-label">{folder.name || tr("Dossier")}</span>{folderUnread > 0 && <b className="todo-unread-badge" title={trCount(folderUnread, "{0} changement non lu", "{0} changements non lus")}>{folderUnread}</b>}
                </span>
                <span className="todo-folder-meta">
                  {folderTodos.length ? tr("{0} à faire", folderTodos.length) : tr("0 à faire")}
                  {folderReviews.length ? tr(" · {0} à vérifier", folderReviews.length) : ""}
                  {folderDone.length ? trCount(folderDone.length, " · {0} terminée", " · {0} terminées") : ""}
                  {late ? ` · ${late} en retard` : ""}
                </span>
                {(folder.projectId || folder.ownerProfileId || folder.sharing) && (
                  <span className="todo-folder-badges">
                    {folder.projectId && <b className="todo-folder-tag">{tr("PROJET")}</b>}
                    {!folder.ownerProfileId && folder.sharing && <b className="shared-chip own" title={tr("Partagée avec d'autres utilisateurs")}>⇄ {tr("Partagée")}</b>}
                    {folder.ownerProfileId && <b className="shared-chip">⇄ {folder.ownerName}</b>}
                  </span>
                )}
                {folder.projectId && (
                  <div className="todo-folder-subpills" onClick={(e) => { if (e.target.closest("button")) e.stopPropagation(); }}>
                    {subFolders.map((sub) => {
                      const count = countOpenTodos(items.filter((t) => t.folderId === sub.id));
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          className="todo-folder-subpill"
                          onClick={() => selectFolder(folder.id, sub.id)}
                          title={`Ouvrir le sous-dossier ${sub.name}`}
                        >
                          {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="todo-folder-subpill add"
                      onClick={() => createSubFolder(folder)}
                      title={tr("Ajouter un sous-dossier dans {0}", folder.name)}
                    >
                      {tr("+ Sous-dossier")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {!sections.length && !error && <p className="finance-empty">{tr("Aucune tâche. Liste Obsidian vide.")}</p>}
        </section>
      )}
      {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} />}
    </div>
  );
}

  const { folder, items } = active;
  const readOnlyFolder = folder?.access === "read";
  const selectedMobileColumn = columns.some((column) => column.id === mobileColumn) ? mobileColumn : (columns.find((column) => column.enabled !== false)?.id || columns[0]?.id);
  const boardUnread = totalTodoUnread(items);
  const folderUnreadItems = (active.rawItems || active.items).filter((todo) => countedTodoUnread(todo) > 0);
  const hasSubfolderBar = (active.folder.projectId || (active.subFolders && active.subFolders.length > 0)) && active.folder.id !== "all";
  const selectedSubFolder = active.subFolders?.find((sub) => sub.id === subFolderFilter);
  function renderPhoneFolderActions() {
    const actions = [
      folderUnreadItems.length > 0 && <button key="seen" type="button" className="todo-command-btn" onClick={() => markSeen(folderUnreadItems.map((todo) => todo.id))}><AppIcon name="check" size={14}/>{tr("Tout marquer comme lu")} ({totalTodoUnread(folderUnreadItems)})</button>,
      !readOnlyFolder && viewMode === "board" && <button key="zone" type="button" className="todo-command-btn" onClick={addColumn} disabled={busy === "column"}><AppIcon name="plus" size={14}/>{tr("Ajouter une zone")}</button>,
      !readOnlyFolder && hasSubfolderBar && <button key="sub" type="button" className="todo-command-btn" onClick={() => createSubFolder(active.folder)} disabled={busy === "folder"}><AppIcon name="folder" size={14}/>{tr("Nouveau sous-dossier")}</button>,
      !readOnlyFolder && selectedSubFolder && <button key="rename" type="button" className="todo-command-btn" onClick={() => renameFolder(selectedSubFolder)}><AppIcon name="edit" size={14}/>{tr("Renommer « {0} »", selectedSubFolder.name)}</button>,
      !readOnlyFolder && selectedSubFolder && <button key="delete" type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete({ ...selectedSubFolder, count: countOpenTodos((active.rawItems || active.items).filter((t) => t.folderId === selectedSubFolder.id)) })}><AppIcon name="trash" size={14}/>{tr("Supprimer « {0} »", selectedSubFolder.name)}</button>,
    ].filter(Boolean);
    return actions.length ? actions : null;
  }
  const todoItems = inColumn(items, "todo");
  const reviewItems = items.filter((todo) => statusOf(todo) === "review");
  const doneItems = items.filter((todo) => statusOf(todo) === "done" || todo.completed);

  const sortedItems = sortTodos(items);
  const displayedItems = filterTab === "all" ? sortedItems : inColumn(items, filterTab);

  const openList = displayedItems.filter((t) => statusOf(t) !== "done");
  const doneList = displayedItems.filter((t) => statusOf(t) === "done");

  return (
    <div className="page todos-page">
      {showCalendar && (
        <TodoCalendar
          todos={items}
          folders={folders}
          projects={projects}
          onSelectDate={() => {}}
        />
      )}
      {folderModal && (
        <FolderCreateModal
          parentFolder={folderModal.parentFolder}
          onClose={() => setFolderModal(null)}
          onCreated={handleFolderCreated}
        />
      )}
      {todoUndo && <div className="ny-undo-toast" role="status" aria-live="polite" key={todoUndo.key}>
        <span>{tr("Tâche supprimée")}</span>
        <button type="button" onClick={undoSwipeRemove}>{tr("Annuler")}</button>
        <i className="ny-undo-progress" aria-hidden="true" />
      </div>}
      {shareDialog}
      {folderToDelete && <TodoFolderDeleteModal folder={folderToDelete} busy={busy === folderToDelete.id} onCancel={() => setFolderToDelete(null)} onConfirm={() => removeFolder(folderToDelete)} />}
      <section className="hero-row todos-hero">
        <div>
          <button className="todo-back" onClick={() => selectFolder(null)}>{tr("‹ Tous les dossiers")}</button>
          <div className="todo-header-title-row">
            {projects.find((p) => p.id === folder.projectId)?.logoUrl && (
              <ProjectImage
                src={projects.find((p) => p.id === folder.projectId).logoUrl}
                alt=""
                className="todo-header-project-logo"
              />
            )}
            <h1>{folder.name}</h1>
          </div>
          <p className="muted">
            {readOnlyFolder && <span className="todo-readonly-badge" title={tr("Partagée par {0}, en lecture seule", folder.ownerName || "")}>{tr("Lecture seule")}</span>}
            {todoItems.length}{" "}{tr("à faire")}
            {reviewItems.length ? tr(" · {0} à vérifier", reviewItems.length) : ""}
            {doneItems.length ? trCount(doneItems.length, " · {0} terminée", " · {0} terminées") : ""}
          </p>
        </div>
        {renderCommandBar(!folder.projectId && !folder.ownerProfileId && folder.id !== ROOT_FOLDER && folder.id !== "all" && (
          <>
            <button type="button" className="todo-command-btn" onClick={() => renameFolder(folder)} disabled={busy === folder.id} aria-label={`${tr("Renommer")} ${folder.name}`}>{tr("Renommer")}</button>
            <button type="button" className="todo-command-btn danger" onClick={() => setFolderToDelete(folder)} disabled={busy === folder.id} aria-label={`${tr("Supprimer")} ${folder.name}`}>{tr("Supprimer")}</button>
          </>
        ), !folder.projectId && folder.id !== ROOT_FOLDER && folder.id !== "all" && !folder.ownerProfileId && (
          <button type="button" className={`todo-command-btn todo-share-btn${folder.sharing ? " is-shared" : ""}`} onClick={() => setFolderToShare(folder)} aria-label={`${tr("Partager")} ${folder.name}`} title={folder.sharing ? tr("Partagée avec d'autres utilisateurs") : tr("Partager")}>
            <AppIcon name={folder.sharing ? "people" : "share"} size={14}/>{folder.sharing ? tr("Partagée") : tr("Partager")}
          </button>
        ), renderPhoneFolderActions())}
      </section>
      {!taskSettingsOpen && renderTicketSuggestion()}

      {hasSubfolderBar && (
        <div className="todo-subfolder-bar" role="group" aria-label={tr("Sous-dossiers")}>
          <button
            type="button"
            className={`todo-subfolder-tab ${subFolderFilter === "all" ? "active" : ""}`}
            aria-pressed={subFolderFilter === "all"}
            onClick={() => changeSubFolderFilter("all")}
          >
             {tr("Tout")}<span className="todo-subfolder-all-name">{active.folder.name}</span> ({countOpenTodos(active.rawItems || active.items)})
          </button>
          <div className={`todo-subfolder-tab-group ${subFolderFilter === "__unread__" ? "active" : ""}`}><button type="button" className="todo-subfolder-tab" aria-pressed={subFolderFilter === "__unread__"} onClick={() => changeSubFolderFilter("__unread__")}>{tr("Non lus")} ({totalTodoUnread(active.rawItems || active.items)})</button><button type="button" className="todo-subfolder-read-btn" disabled={!totalTodoUnread(active.rawItems || active.items)} aria-label={tr("Tout marquer comme lu")} title={tr("Tout marquer comme lu")} onClick={() => markSeen((active.rawItems || active.items).filter((todo) => countedTodoUnread(todo) > 0).map((todo) => todo.id))}><AppIcon name="task" size={15}/></button></div>
          <button type="button" className={`todo-subfolder-tab ${subFolderFilter === active.folder.id ? "active" : ""}`} data-drop-folder={active.folder.id} onDragOver={handleBoardDragOver} onDrop={(event) => handleFolderDrop(event, active.folder.id)} onClick={() => changeSubFolderFilter(active.folder.id)}>{tr("Sans sous-dossier")}</button>
          {active.subFolders.map((sub) => {
            const count = countOpenTodos((active.rawItems || active.items).filter((t) => t.folderId === sub.id));
            return (
              <div key={sub.id} className={`todo-subfolder-tab-group ${subFolderFilter === sub.id ? "active" : ""}`}>
                <button
                  type="button"
                  className="todo-subfolder-tab"
                  data-drop-folder={sub.id}
                  onDragOver={handleBoardDragOver}
                  onDrop={(event) => handleFolderDrop(event, sub.id)}
                  aria-pressed={subFolderFilter === sub.id}
                  onClick={() => changeSubFolderFilter(sub.id)}
                >
                  {/^\p{Extended_Pictographic}/u.test(sub.name) ? "" : " "}{sub.name} ({count})
                </button>
                {!readOnlyFolder && <>
                <button
                  type="button"
                  className="todo-subfolder-edit-btn"
                  onClick={(e) => { e.stopPropagation(); renameFolder(sub); }}
                  title={`${tr("Renommer")} ${sub.name}`}
                  aria-label={`${tr("Renommer")} ${sub.name}`}
                >✎</button>
                <button
                  type="button"
                  className="todo-subfolder-del-btn"
                  onClick={(e) => { e.stopPropagation(); setFolderToDelete({ ...sub, count }); }}
                  title={`${tr("Supprimer")} ${sub.name}`}
                  aria-label={`${tr("Supprimer")} ${sub.name}`}
                >×</button>
                </>}
              </div>
            );
          })}
          {!readOnlyFolder && <button
            type="button"
            className="todo-subfolder-add-btn"
            onClick={() => createSubFolder(active.folder)}
            disabled={busy === "folder"}
            title={`Créer un sous-dossier dans ${active.folder.name}`}
          >
            {tr("＋ Sous-dossier")}
          </button>}
        </div>
      )}

      {!readOnlyFolder && <form className={`panel todo-add${text.trim() ? " has-text" : ""}`} onSubmit={add}>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={tr("Ajouter dans {0}…", subFolderFilter && subFolderFilter !== "all" ? (active.subFolders?.find((s) => s.id === subFolderFilter)?.name || folder.name) : folder.name)}
          maxLength="300"
        />
        {hasAssigneeChoices() && <span className="todo-add-assignee-wrap">
          <span className={`todo-add-avatar ${assigneeClass(assignee)}`} aria-hidden="true">{assignee === "all" ? <AppIcon name="people" size={16}/> : <AvatarFace url={profileAvatarUrl({ id: assignee })} name={assigneeName(assignee)} size={64} fallback={assigneeInitials(assignee)} />}</span>
          <select
            className={`todo-assignee-select todo-add-assignee assignee-${assignee}`}
            value={assignee}
            onChange={(e) => handleAssigneeChange(e.target.value)}
            title={tr("Attribuer à un profil ou à tout le monde (enregistré par défaut)")}
            aria-label={tr("Attribution de la tâche")}
          >
            <AssigneeOptions />
          </select>
        </span>}
        <button className="primary" disabled={busy === "new" || !text.trim()} aria-label={tr("Ajouter")}><span className="todo-add-icon" aria-hidden="true"><AppIcon name="plus" size={18}/></span><span className="todo-add-label">{busy === "new" ? "…" : tr("Ajouter")}</span></button>
      </form>}

      {error && <p className="finance-error todo-error">{error}</p>}

      {viewMode === "raw" ? (
        renderRawView()
      ) : viewMode === "board" ? (
        <div className="todo-board-wrap">
          <div className="todo-board-toolbar">
            <small>
              {columns.length} {trPlural(columns.length, "zone", "zones")} · {trCount(countOpenTodos(items), "{0} tâche en cours", "{0} tâches en cours")}
              {boardUnread > 0 && <b className="todo-unread-inline"> · {trCount(boardUnread, "{0} non lu", "{0} non lus")}</b>}
            </small>
            {boardUnread > 0 && <button type="button" className="todo-mark-seen-btn" onClick={() => markSeen(items.filter((todo) => todo.unread).map((todo) => todo.id))} title={tr("Marquer toutes les nouveautés comme lues")}>{tr("Tout lu")}</button>}
            <button type="button" className="todo-add-column-btn" onClick={addColumn} disabled={busy === "column"} title={tr("Ajouter une zone")} aria-label={tr("Ajouter une zone")}>{tr("＋ Zone")}</button>
          </div>
          <nav className="todo-mobile-zones" aria-label={tr("Zones des tâches")}>{columns.map((column) => <button type="button" key={column.id} data-drop-status={column.id} onDragOver={handleBoardDragOver} onDrop={(event) => handleBoardDrop(event, column.id)} aria-pressed={selectedMobileColumn === column.id} onClick={() => { setMobileColumn(column.id); if (collapsedColumns[column.id]) toggleColumn(column); }}><span>{tr(column.name)}</span><b>{inColumn(items, column.id).length}</b></button>)}</nav>
          <div className="todo-board">
            {columns.map((column, index) => {
              const columnItems = inColumn(items, column.id);
              const renaming = renamingColumn === column.id;
              const collapsed = !!collapsedColumns[column.id] && !(mobileBoard && selectedMobileColumn === column.id);
              const isColDisabled = column.enabled === false;
              if (collapsed) {
                return (
                  <button
                    key={column.id}
                    data-mobile-selected={selectedMobileColumn === column.id}
                    data-drop-status={column.id}
                    className={`todo-board-column collapsed column-${column.kind} ${isColDisabled ? "disabled-zone" : ""}`}
                    onClick={() => toggleColumn(column)}
                    onDragOver={handleBoardDragOver}
                    onDrop={(e) => handleBoardDrop(e, column.id)}
                    title={tr("Déplier {0}{1}", column.name, isColDisabled ? tr(" (Désactivée)") : "")}
                  >
                    <span className="todo-column-count">{columnItems.length}</span>
                    <span className="todo-collapsed-title">{tr(column.name)}</span>
                    {isColDisabled && <span className="todo-column-disabled-badge">{tr("OFF")}</span>}
                    <span className="todo-collapsed-chevron">›</span>
                  </button>
                );
              }
              return (
                <div
                  className={`todo-board-column column-${column.kind} ${column.kind === "done" ? "muted" : ""} ${isColDisabled ? "disabled-zone" : ""}`}
                  data-mobile-selected={selectedMobileColumn === column.id}
                  data-drop-status={column.id}
                  key={column.id}
                  onDragOver={handleBoardDragOver}
                  onDrop={(e) => handleBoardDrop(e, column.id)}
                >
                  <header className="todo-column-header">
                    <div className="todo-column-title">
                      <button className="todo-column-fold" onClick={() => toggleColumn(column)} title={`Replier ${tr(column.name)}`} aria-label={`Replier ${tr(column.name)}`}>⌄</button>
                      {renaming ? (
                        <input
                          autoFocus
                          className="todo-column-rename"
                          defaultValue={tr(column.name)}
                          onBlur={(e) => renameColumn(column, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.target.blur();
                            if (e.key === "Escape") setRenamingColumn(null);
                          }}
                          aria-label={tr("Renommer la zone")}
                        />
                      ) : (
                        <h3 onDoubleClick={() => setRenamingColumn(column.id)} title="Double-clic pour renommer">{tr(column.name)}</h3>
                      )}
                      {isColDisabled && <span className="todo-column-disabled-badge">{tr("Désactivée")}</span>}
                      <span className="todo-column-count">{columnItems.length}</span>
                    </div>
                    <div className="todo-column-tools">
                      {column.kind !== "done" && !readOnlyFolder && (
                        <button type="button" className="todo-column-add-btn" onClick={() => setAddingInColumn((c) => (c === column.id ? null : column.id))} title={tr("Ajouter une tâche dans {0}", column.name)} aria-label={tr("Ajouter dans {0}", column.name)}>+</button>
                      )}
                      <details className="todo-column-menu">
                        <summary title={tr("Options de la zone")} aria-label={tr("Options de la zone")}>⋯</summary>
                        <div className="todo-column-menu-panel">
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setRenamingColumn(column.id); }}>{tr("Renommer")}</button>
                          {column.id !== "todo" && column.id !== "done" && (
                            <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); toggleColumnEnabled(column); }}>
                              {isColDisabled ? tr("Activer la zone") : tr("Désactiver la zone")}
                            </button>
                          )}
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); shiftColumn(column, -1); }} disabled={index === 0}>{tr("Déplacer à gauche")}</button>
                          <button onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); shiftColumn(column, 1); }} disabled={index === columns.length - 1}>{tr("Déplacer à droite")}</button>
                          {column.kind === "custom" && <button className="danger" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); removeColumn(column); }}>{tr("Supprimer la zone")}</button>}
                        </div>
                      </details>
                    </div>
                  </header>
                  {addingInColumn === column.id && (
                    <form className="todo-board-quick-add" onSubmit={(e) => addWithStatus(e, column.id)}>
                      <input
                        autoFocus
                        value={columnText}
                        onChange={(e) => setColumnText(e.target.value)}
                        placeholder={tr("Nouvelle tâche · {0}…", column.name)}
                        onKeyDown={(e) => { if (e.key === "Escape") setAddingInColumn(null); }}
                      />
                      <div className="quick-add-actions">
                        <button type="submit" className="primary" disabled={!columnText.trim()}>{tr("Ajouter")}</button>
                        <button type="button" className="ghost" onClick={() => setAddingInColumn(null)}>{tr("Annuler")}</button>
                      </div>
                    </form>
                  )}
                  <div className="todo-column-cards">
                    {visibleSlice(`${folder.id}:${column.id}`, columnItems).map((todo) => renderBoardCard(todo, column.id))}
                    {showMoreButton(`${folder.id}:${column.id}`, columnItems)}
                    {!columnItems.length && addingInColumn !== column.id && <p className="todo-column-empty">{tr("Aucune tâche")}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="todo-filter-tabs" role="group" aria-label={tr("Zones des tâches")}>
            <button type="button" className={filterTab === "all" ? "active" : ""} aria-pressed={filterTab === "all"} onClick={() => setFilterTab("all")}>{tr("Toutes (")}{countOpenTodos(items)})</button>
            {columns.map((col) => {
              const count = inColumn(items, col.id).length;
              return (
                <button
                  type="button"
                  key={col.id}
                  className={filterTab === col.id ? "active" : ""}
                  aria-pressed={filterTab === col.id}
                  onClick={() => setFilterTab(col.id)}
                >
                  {col.kind === "custom" ? ` ${tr(col.name)}` : col.name} ({count})
                </button>
              );
            })}
          </div>
          <section className="panel todo-list">
            {visibleSlice(`${folder.id}:open`, openList).map((todo) => folderRow(todo, openList))}
            {showMoreButton(`${folder.id}:open`, openList)}
            {!openList.length && !doneList.length && <p className="finance-empty">{tr("Aucune tâche dans cette vue.")}</p>}
            {doneList.length > 0 && (
              <>
                <button className="todo-done-toggle" onClick={() => setShowDone((current) => ({ ...current, [folder.id]: !current[folder.id] }))}>
                  {showDone[folder.id] ? "▾" : "▸"} {trCount(doneList.length, "{0} terminée", "{0} terminées")}
                </button>
                {showDone[folder.id] && visibleSlice(`${folder.id}:done`, doneList).map((todo) => folderRow(todo, doneList))}
                {showDone[folder.id] && showMoreButton(`${folder.id}:done`, doneList)}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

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

// Réglages > Mon compte : ce que chacun règle pour lui-même. Les autres comptes se gèrent dans Administration > Comptes.
function MyAccountSettings({ profile, profileId, isAdmin, onChanged, onOpenAdmin, onAccountDeleted }) {
  const [name, setName] = useState(profile?.name || "");
  const [theme, setTheme] = useState(profile?.theme || "noyau");
  const [todoFile, setTodoFile] = useState(profile?.todoFile || "");
  const [todoMountUri, setTodoMountUri] = useState(profile?.todoMountUri || "");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [clearing, setClearing] = useState(false);
  const [devicesVersion, setDevicesVersion] = useState(0);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pwdFeedback = getPasswordFeedback(password);

  useEffect(() => {
    setName(profile?.name || "");
    setTheme(profile?.theme || "noyau");
    setTodoFile(profile?.todoFile || "");
    setTodoMountUri(profile?.todoMountUri || "");
    setPassword(""); setCurrentPassword(""); setClearing(false);
  }, [profile?.id]);

  async function run(task) {
    setBusy(true); setError(""); setMsg("");
    try { await task(); await onChanged(); } catch (reason) { setError(friendlyError(reason, tr)); } finally { setBusy(false); }
  }
  const save = () => run(async () => {
    const payload = { name: name.trim(), theme, todoFile, todoMountUri: todoMountUri || null };
    if (password.trim()) { payload.password = password.trim(); if (profile.hasPassword) payload.currentPassword = currentPassword; }
    const result = await api(`/api/profiles/${encodeURIComponent(profileId)}`, { method: "PATCH", body: JSON.stringify(payload) });
    applyTheme(result.profile.theme, result.profile.appearance);
    setPassword(""); setCurrentPassword("");
    setMsg(tr("Compte enregistré."));
  });
  const clearPassword = () => {
    if (!clearing || !currentPassword) { setClearing(true); setError(""); setMsg(tr("Indique ton mot de passe actuel, puis Effacer.")); return; }
    return clearPasswordNow();
  };
  const clearPasswordNow = () => run(async () => {
    await api(`/api/profiles/${encodeURIComponent(profileId)}/password`, { method: "POST", body: JSON.stringify({ password: "", currentPassword }) });
    setPassword(""); setCurrentPassword(""); setClearing(false);
    setMsg(tr("Mot de passe supprimé : la clé de secours de la machine ouvre ce compte."));
  });
  if (!profile) return null;
  const dirty = name.trim() !== (profile.name || "") || theme !== (profile.theme || "noyau") || todoFile !== (profile.todoFile || "") || todoMountUri !== (profile.todoMountUri || "") || Boolean(password.trim());
  return <>
    <article className="my-account-row">
      <span className="setting-symbol" aria-hidden="true"><AvatarFace url={profile.avatarUrl} name={profile.name} size={128} /></span>
      <div><strong>{profile.name}</strong><small>{isAdmin ? tr("Administrateur de cette installation") : tr("Utilisateur")}{profile.hasPassword ? ` · ${tr("mot de passe actif")}` : ""}</small></div>
      {isAdmin && onOpenAdmin && <button type="button" className="ghost" onClick={onOpenAdmin}>{tr("Gérer les comptes")}</button>}
    </article>
    <AvatarEditor api={api} profile={profile} onChanged={onChanged} />
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-name">{tr("Nom affiché")}</label></strong><small>{tr("Visible par les autres comptes dans les partages.")}</small></div>
      <input id="account-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="nickname" /></article>
    <article className="setting-select-row my-account-field"><div><strong>{tr("Thème")}</strong><small>{tr("Couleurs de base ; les détails se règlent dans Apparence.")}</small></div>
      <MenuSelect className="setting-select" value={theme} onChange={setTheme} label={tr("Thème")} options={Object.entries(THEMES).map(([id, item]) => ({ value: id, label: tr(item.label) }))} /></article>
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-password">{tr("Mot de passe")}</label></strong><small>{profile.hasPassword ? tr("Configuré · laisse vide pour le garder") : tr("Aucun mot de passe : la clé de secours ouvre ce compte")}</small>
      {pwdFeedback && <span className="profile-pwd-strength"><span className={`profile-pwd-meter ${pwdFeedback.level}`}><span></span><span></span><span></span></span><span className={`profile-pwd-strength-label ${pwdFeedback.level}`}>{pwdFeedback.label}</span></span>}</div>
      <span className="profile-password-row">
        <input id="account-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={profile.hasPassword ? tr("Nouveau mot de passe") : tr("8 caractères minimum")} autoComplete="new-password" />
        {profile.hasPassword && profile.primary && <button type="button" className="ghost danger" onClick={clearPassword} disabled={busy} title={tr("Ne garder que la clé de secours de la machine")}>{tr("Effacer")}</button>}
      </span></article>
    {profile.hasPassword && (password.trim() || clearing) && <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-current-password">{tr("Mot de passe actuel")}</label></strong><small>{tr("Requis pour changer ou effacer le mot de passe.")}</small></div>
      <input id="account-current-password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" /></article>}
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-todo">{tr("Fichier des tâches")}</label></strong><small>{tr("Fichier Markdown (Obsidian par exemple) relu et écrit par Tâches.")}</small></div>
      <input id="account-todo" value={todoFile} onChange={(event) => setTodoFile(event.target.value)} placeholder="/chemin/taches.md" spellCheck={false} /></article>
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-mount">{tr("Partage réseau du fichier")}</label></strong><small>{tr("Optionnel : dossier partagé (SMB) qui contient ce fichier.")}</small></div>
      <input id="account-mount" value={todoMountUri} onChange={(event) => setTodoMountUri(event.target.value)} placeholder="smb://serveur/partage" spellCheck={false} /></article>
    <article className={`my-account-actions ${dirty ? "dirty" : ""}`}>
      {error ? <p className="form-error" role="alert">{error}</p> : msg ? <p className="form-success" role="status">{msg}</p> : <span />}
      <button type="button" className="primary" onClick={save} disabled={busy || !dirty || !name.trim()}>{busy ? tr("Enregistrement…") : tr("Enregistrer")}</button>
    </article>
    <BiometricSettings profileId={profileId} api={api} />
    {!isNative && !demoRequested() && <React.Suspense fallback={null}><ConnectPhone api={api} onPaired={() => setDevicesVersion((value) => value + 1)} /></React.Suspense>}
    <MySessions key={devicesVersion} api={api} />
    <ExportAccount api={api} demo={demoRequested() || nativeDemoActive()} />
    <DeleteAccount api={api} profile={profile} demo={demoRequested() || nativeDemoActive()} onDeleted={onAccountDeleted} />
  </>;
}

function ClearHistoryModal({ profile, onClose, onCleared }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e?.preventDefault();
    if (!password) {
      setError(tr("Mot de passe requis."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/sessions/clear-history", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      if (onCleared) onCleared(result);
      onClose();
    } catch (err) {
      setError(err.message || tr("Erreur lors de la suppression."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} size="sm" as="form" onSubmit={submit} className="clear-history-modal" icon="trash" tone="danger" title={tr("Purger les historiques")} dismissible={!busy}
      actions={[
        { key: "cancel", label: tr("Annuler"), onClick: onClose, disabled: busy },
        { key: "ok", type: "submit", variant: "danger", busy, disabled: busy || !password, label: busy ? tr("Purge en cours…") : tr("Purger les historiques") },
      ]}>
          <p>
            {tr("Efface le scrollback tmux et réinitialise les conversations pour tous les agents et terminaux CLI du profil")}{" "}<strong>{profile?.name || "actif"}</strong>{" "}{tr("ainsi que les agents partagés. Les passations et points de reprise automatiques de la mémoire commune sont aussi effacés ; les notes durables et mémoires de projet Claude restent conservées.")}
          </p>
          <label htmlFor="clear-history-pwd">{tr("Mot de passe de confirmation (")}{profile?.name || tr("Profil")})</label>
          <input
            id="clear-history-pwd"
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder={tr("Entre ton mot de passe")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
          {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

// Réglages · Accueil : chaque profil choisit ses widgets ; un administrateur peut en masquer pour tous.
const HOME_WIDGET_ROWS = [
  ["weather", "weather", "Météo", "Température et ciel près de chez toi (Open-Meteo). Ta position n'est demandée qu'à l'activation."],
  ["sensors", "thermometer", "Capteurs du PC", "Température du processeur et de la coque, vitesse du ventilateur."],
  ["resources", "gauge", "Ressources", "Processeur, mémoire, stockage et carte graphique, avec les programmes les plus gourmands."],
];

function HomeWidgetsSettings({ profile, isAdmin, onProfilesChanged, onSaved }) {
  const allowed = useAllowedWidgets();
  const [error, setError] = useState("");
  const mine = profile?.homeWidgets || {};
  const permitted = (id) => allowed?.[id] !== false;
  const saveMine = async (id, on) => {
    setError("");
    // Asked in the switch's click, so the prompt is tied to turning weather on.
    const located = id === "weather" && on && !demoRequested() ? requestWeatherLocation() : null;
    try {
      await api(`/api/profiles/${encodeURIComponent(profile.id)}`, { method: "PATCH", body: JSON.stringify({ homeWidgets: { ...mine, [id]: on } }) });
      const coords = await located;
      if (coords) await api(`/api/weather?latitude=${encodeURIComponent(coords.latitude)}&longitude=${encodeURIComponent(coords.longitude)}`).then((next) => localStorage.setItem("noyau-weather", JSON.stringify(next))).catch(() => {});
      await onProfilesChanged?.();
      onSaved?.();
    } catch (failure) { setError(failure.message); }
  };
  const saveAllowed = async (id, on) => {
    setError("");
    try {
      const result = await api("/api/config/home-widgets", { method: "PUT", body: JSON.stringify({ homeWidgets: { [id]: on } }) });
      setAllowedWidgets(result.homeWidgets);
      onSaved?.();
    } catch (failure) { setError(failure.message); }
  };
  if (!profile) return null;
  return <>
    {HOME_WIDGET_ROWS.map(([id, icon, title, hint]) => <article key={id} data-widget={id}>
      <span className="setting-symbol"><AppIcon name={icon}/></span>
      <div><strong>{tr(title)}</strong><small>{permitted(id) ? tr(hint) : tr("Masqué pour tous les profils par un administrateur.")}</small></div>
      <SettingSwitch checked={permitted(id) && mine[id] === true} disabled={!permitted(id)} onChange={(on) => saveMine(id, on)} label={tr("Afficher : {0}", tr(title))} />
    </article>)}
    {isAdmin && <article className="setting-select-row module-settings home-widgets-admin">
      <span className="setting-symbol"><AppIcon name="people"/></span>
      <div><strong>{tr("Pour tous les profils")}</strong><small>{tr("Un widget décoché disparaît de l'accueil de chacun, quel que soit son propre choix.")}</small>
        <div className="module-toggles">{HOME_WIDGET_ROWS.map(([id, , title]) => <label key={id} className={permitted(id) ? "on" : ""}><input type="checkbox" checked={permitted(id)} onChange={(event) => saveAllowed(id, event.target.checked)}/>{tr(title)}</label>)}</div>
      </div>
    </article>}
    {error && <p className="form-error home-widgets-error" role="alert">{error}</p>}
  </>;
}

// Shown until an instance setting answers, then on failure: keeps the row in place instead of popping it in later.
function SettingRowPending({ icon, title, error }) {
  return <article aria-busy={!error}><span className="setting-symbol"><AppIcon name={icon}/></span><div><strong>{title}</strong>{error ? <small className="error-text" role="alert">{error}</small> : <span className="setting-wait text" aria-hidden="true" />}</div>{!error && <span className="setting-wait switch" aria-hidden="true" />}</article>;
}

// Instance-wide: off by default, each engine then compacts on its own recommended setting; on, Noyau compacts idle agents past a threshold.
function ContextCompactSettings() {
  const [value, setValue] = useState(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const sync = (result) => { setValue(result); setDraft(String(Math.round(result.thresholdTokens / 1000))); };
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/context-compact").then(sync).catch((failure) => setLoadError(failure.message)); }, []);
  const save = async (change) => {
    setError("");
    try { sync({ ...value, ...await api("/api/config/context-compact", { method: "PUT", body: JSON.stringify(change) }) }); }
    catch (failure) { setError(failure.message); }
  };
  const commit = () => {
    const tokens = Math.round(Number(draft) * 1000);
    // Empty or out-of-range input falls back to the saved value instead of sending a rejected PUT.
    if (!(tokens >= 50_000 && tokens <= 2_000_000)) setDraft(String(Math.round(value.thresholdTokens / 1000)));
    else if (tokens !== value.thresholdTokens) void save({ thresholdTokens: tokens });
  };
  if (!value) return <SettingRowPending icon="minimize" title={tr("Compactage forcé par Noyau")} error={loadError} />;
  const locked = value.admin === false;
  return <article className="setting-compact"><span className="setting-symbol"><AppIcon name="minimize"/></span>
    <div><strong>{tr("Compactage forcé par Noyau")}</strong>
      <small>{value.enabled ? tr("Compacte un agent au repos dès que son contexte dépasse le seuil, jamais pendant un tour. S'applique à tous les agents.") : tr("Désactivé : chaque moteur compacte de lui-même, selon son réglage recommandé.")}</small>
      {value.enabled && <label className="setting-threshold"><span>{tr("Seuil")}</span>
        <input type="number" inputMode="numeric" min="50" max="2000" step="10" value={draft} disabled={locked} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} aria-label={tr("Seuil en milliers de jetons")}/>
        <span>{tr("k jetons")}</span></label>}
      {locked && <small>{tr("Réglé par un administrateur.")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={value.enabled} disabled={locked} onChange={(enabled) => save({ enabled })} label={tr("Compactage forcé par Noyau")} />
  </article>;
}

// Advanced option, off by default: asks agents for short replies.
function TerseRepliesSettings() {
  const [value, setValue] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/terse-replies").then(setValue).catch((failure) => setLoadError(failure.message)); }, []);
  const save = async (enabled) => { setError(""); try { const next = await api("/api/config/terse-replies", { method: "PUT", body: JSON.stringify({ enabled }) }); setValue((current) => ({ ...current, ...next })); } catch (failure) { setError(failure.message); } };
  if (!value) return <SettingRowPending icon="chat" title={tr("Réponses courtes des agents")} error={loadError} />;
  const locked = value.admin === false;
  return <article><span className="setting-symbol"><AppIcon name="chat"/></span>
    <div><strong>{tr("Réponses courtes des agents")}</strong><small>{tr("Demande aux agents Claude et Codex des réponses brèves, sans changer leur travail. Pris en compte au prochain démarrage de chaque agent.")}</small>
      {locked && <small>{tr("Réglé par un administrateur.")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={value.enabled} disabled={locked} onChange={save} label={tr("Réponses courtes des agents")} />
  </article>;
}

// The Noyau base agent: permanent (no archive, stays on its project) unless an admin turns it off.
function CoreAgentSettings() {
  const [value, setValue] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/core-agent").then(setValue).catch((failure) => setLoadError(failure.message)); }, []);
  const save = async (enabled) => { setError(""); try { const next = await api("/api/config/core-agent", { method: "PUT", body: JSON.stringify({ enabled }) }); setValue((current) => ({ ...current, ...next })); } catch (failure) { setError(failure.message); } };
  if (!value) return <SettingRowPending icon="pin" title={tr("Agent Noyau permanent")} error={loadError} />;
  const name = value.agent?.name || tr("Noyau");
  return <article><span className="setting-symbol"><AppIcon name="pin"/></span><div><strong>{tr("Agent Noyau permanent")}</strong>
    <small>{value.enabled ? (value.agent ? tr("« {0} » reste toujours là : ni archivé, ni déplacé vers un autre projet, relancé avec Noyau.", name) : tr("Activé : le premier agent ouvert sur le dossier de Noyau deviendra permanent.")) : tr("Désactivé : l'agent Noyau s'archive et se déplace comme les autres.")}</small>
    {!value.admin && <small>{tr("Réglé par un administrateur.")}</small>}
    {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={Boolean(value.enabled)} disabled={!value.admin} onChange={save} label={tr("Agent Noyau permanent")} />
  </article>;
}

// Choix du thème : enregistré dans le profil dès le clic, comme le reste des Réglages.
// Réglages · Aide et prise en main : checklist vivante et points d'entrée du mode aide.
function GuideSettings({ onView, projects, sessions }) {
  const state = useOnboarding(api, { projects, sessions });
  const action = (id) => window.dispatchEvent(new CustomEvent("noyau:guide-action", { detail: id }));
  const [skipped, setSkipped] = useState([]);
  useEffect(() => { api("/api/config").then((config) => setSkipped(Array.isArray(config?.setupSkipped) ? config.setupSkipped : [])).catch(() => {}); }, []);
  // Reprend l'assistant sur la première étape laissée pour plus tard.
  const resume = () => { if (skipped.length) window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: skipped[0] } })); else onView("setup"); };
  return <>
    <div className="ny-settings-onboard"><OnboardingChecklist state={state} onAction={action} /></div>
    {/* The checklist already offers the tour until it is done; afterwards this row relaunches it. */}
    {state.items.some((item) => item.id === "tour" && item.done) && <article><span className="setting-symbol">▶</span><div><strong>{tr("Visite guidée")}</strong><small>{tr("Les écrans principaux en 9 bulles, sur l'ordinateur comme sur le téléphone.")}</small></div><button type="button" className="ghost" onClick={() => startTour("welcome")}>{tr("Revoir la visite")}</button></article>}
    <article><span className="setting-symbol">?</span><div><strong>{tr("Centre d'aide")}</strong><small>{tr("Une fiche courte par fonctionnalité, avec « Montre-moi ». Touche ? partout.")}</small></div><button type="button" className="ghost" onClick={openHelp}>{tr("Ouvrir l'aide")}</button></article>
    <article><span className="setting-symbol">➜</span><div><strong>{tr("Assistant d'installation")}</strong><small>{skipped.length ? trCount(skipped.length, "{0} étape laissée pour plus tard. Reprends là où tu t'étais arrêté.", "{0} étapes laissées pour plus tard. Reprends là où tu t'étais arrêté.") : tr("Usage, comptes des moteurs, accès, projet et outils, un écran à la fois.")}</small></div><button type="button" className="ghost" onClick={resume}>{skipped.length ? tr("Reprendre l'assistant") : tr("Ouvrir l'assistant")}</button></article>
  </>;
}

function SettingsView({ projects = [], sessions = [], permission, notificationInfo, onNotifications, onRefresh, onView, profiles, profileId, onProfilesChanged, voice, onVoice, muted, onMuted, onUsage, onAccountDeleted }) {
  const [refreshing, setRefreshing] = useState(false);
  const [versionInfo, setVersionInfo] = useState(null);
  const [osk, setOsk] = useState(oskMode);
  const [confirmMode, setConfirmMode] = useState(() => {
    try { return localStorage.getItem(CONFIRM_KEY) || "on"; } catch { return "on"; }
  });
  const [power, setPower] = useState(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearStatus, setClearStatus] = useState("");

  useEffect(() => {
    api("/api/system/power").then(setPower).catch(() => {});
  }, []);

  async function toggleSleep() {
    setPowerBusy(true);
    try {
      if (power?.sleeping) {
        await api("/api/system/power/wake", { method: "POST" });
      } else {
        await api("/api/system/power/sleep", { method: "POST" });
      }
      setPower(await api("/api/system/power"));
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setPowerBusy(false);
    }
  }

  async function updatePowerSchedule(changes) {
    try {
      const result = await api("/api/system/power/schedule", { method: "PATCH", body: JSON.stringify(changes) });
      setPower((prev) => (prev ? { ...prev, schedule: result.schedule } : prev));
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  const activeProfile = profiles.find((item) => item.id === profileId) || profiles[0];
  const isAdmin = Boolean(activeProfile && (activeProfile.primary || activeProfile.role === "admin"));
  const quotaNotify = activeProfile?.quotaResetNotify || { codex: true, claude: true, antigravity: false };

  async function toggleQuotaReset(providerKey) {
    const current = quotaNotify;
    const next = { ...current, [providerKey]: !current[providerKey] };
    try {
      await api(`/api/profiles/${encodeURIComponent(profileId || activeProfile?.id || primaryAssigneeId())}`, {
        method: "PATCH",
        body: JSON.stringify({ quotaResetNotify: next }),
      });
      if (onProfilesChanged) await onProfilesChanged();
    } catch (error) {
      noyauAlert(tr("Erreur mise à jour réglages: {0}", error.message));
    }
  }

  async function togglePrivateNotifications(on) {
    try {
      await api(`/api/profiles/${encodeURIComponent(profileId || activeProfile?.id || primaryAssigneeId())}`, { method: "PATCH", body: JSON.stringify({ privateNotifications: on }) });
      if (onProfilesChanged) await onProfilesChanged();
      announceSettingsSaved();
    } catch (error) {
      noyauAlert(tr("Erreur mise à jour réglages: {0}", error.message));
    }
  }

  function chooseConfirm(value) {
    setConfirmMode(value);
    try { localStorage.setItem(CONFIRM_KEY, value); } catch { /* stockage optionnel */ }
    announceSettingsSaved();
  }

  function chooseOsk(value) {
    setOsk(value);
    try {
      localStorage.setItem(OSK_KEY, value);
      if (value === "always") localStorage.removeItem(PHYSICAL_KEY);
    } catch { /* stockage optionnel */ }
    announceSettingsSaved();
  }
  const notificationLabel = { active: tr("Tester notification"), local: tr("Alertes locales actives"), insecure: "HTTPS requis", denied: tr("Alertes bloquées") }[permission] || tr("Activer alertes");
  useEffect(() => {
    fetch("/version.json", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then(setVersionInfo).catch(() => {});
  }, []);
  async function refreshApp() {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  }
  return (
    <div className="page settings-page">
      <SettingsLayout>
      <SettingsSection id="general" group={tr("Général")} title={tr("Général")} description={tr("Langue, confirmations et mise à jour de l'interface.")}>
        <article className="setting-select-row"><span className="setting-symbol">文</span><div><strong>{tr("Langue")}</strong><small>{tr("Interface de cet appareil · recharge l'application")}</small></div><MenuSelect className="setting-select" value={currentLanguage()} onChange={setLanguage} label={tr("Langue")} options={LANGUAGE_OPTIONS}/></article>
        <article className="setting-select-row"><span className="setting-symbol">✓</span><div><strong>{tr("Confirmations")}</strong><small>{confirmMode === "off" ? tr("Redémarrage et changement de fournisseur immédiats") : tr("Demandées avant redémarrage et changement de fournisseur")}{" "}{tr("· suppressions toujours confirmées")}</small></div><MenuSelect className="setting-select" value={confirmMode} onChange={chooseConfirm} label={tr("Confirmations")} options={[{ value: "on", label: tr("Demander") }, { value: "off", label: tr("Sans confirmation") }]}/></article>
        <article className="setting-select-row"><span className="setting-symbol">📥</span><div><strong>{tr("Boîte « À traiter »")}</strong><small>{tr("Affiche ou masque la boîte « À traiter » pour cet utilisateur")}</small></div><MenuSelect className="setting-select" value={isInboxHidden() ? "off" : "on"} onChange={(value) => { setInboxHidden(value === "off"); refreshApp?.(); }} label={tr("Boîte « À traiter »")} options={[{ value: "on", label: tr("Afficher") }, { value: "off", label: tr("Masquer") }]}/></article>
        <article><span className="setting-symbol update-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6" /></svg></span><div><strong>{tr("Mise à jour interface")}</strong><small>{versionInfo ? tr("Interface {0} · serveur {1} · build {2}", RUNNING_VERSION, versionInfo.version, versionInfo.build) : tr("Interface {0} · serveur inaccessible", RUNNING_VERSION)}</small></div><button className="ghost" onClick={refreshApp} disabled={refreshing}>{refreshing ? tr("Actualisation…") : tr("Recharger dernière version")}</button></article>
        <article><span className="setting-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5" /></svg></span><div><strong>{tr("Propulsé par Noyau")}</strong><small>{tr("Logiciel libre sous licence AGPL-3.0, avec mention obligatoire : le code de cette version est disponible.")}</small></div><a className="ghost" href={versionInfo?.sourceUrl || "https://github.com/getnoyau/noyau"} target="_blank" rel="noopener noreferrer">{tr("Voir le code")}</a></article>
      </SettingsSection>
      <SettingsSection id="aide" group={tr("Général")} title={tr("Aide et prise en main")} description={tr("Visite guidée, fiches par fonctionnalité et assistant d'installation.")}>
        <GuideSettings onView={onView} projects={projects} sessions={sessions} />
      </SettingsSection>
      <SettingsSection id="accueil" group={tr("Général")} title={tr("Accueil")} description={tr("Widgets affichés sur ta page d'accueil, sur cet ordinateur comme sur ton téléphone.")}>
        <HomeWidgetsSettings profile={activeProfile} isAdmin={isAdmin} onProfilesChanged={onProfilesChanged} onSaved={announceSettingsSaved} />
      </SettingsSection>
      <SettingsSection id="apparence" group={tr("Général")} title={tr("Apparence")} description={tr("Thème, couleur, densité et police de ton profil : aperçu en direct, puis Appliquer.")}>
        <AppearanceSettings profile={activeProfile} profiles={profiles} themes={THEME_CHOICES} paint={applyTheme} api={api} onChanged={onProfilesChanged} onSaved={announceSettingsSaved} />
      </SettingsSection>
      <SettingsSection id="notifications" group={tr("Général")} title={tr("Notifications")} description={tr("Quand et comment Noyau te prévient.")}>
        <article><span className="setting-symbol">◉</span><div><strong>{tr("Notifications agents")}</strong><small>{notificationInfo || (permission === "local" ? tr("Alertes locales quand l'app fonctionne ; alertes en arrière-plan indisponibles sans configuration serveur.") : tr("Fin réponse, attente validation, migration terminée."))}</small></div><button className={`ghost ${permission === "active" ? "active" : ""}`} onClick={onNotifications}>{notificationLabel}</button></article>
        <article><span className="setting-symbol"><AppIcon name="lock"/></span><div><strong>{tr("Notifications sans contenu")}</strong><small>{activeProfile?.privateNotifications ? tr("Apple, Google et Noyau Connect ne voient que « Nouvelle activité » : ni nom d'agent, ni extrait. Ouvre Noyau pour lire.") : tr("Titre et extrait de la réponse affichés dans la notification.")}</small></div><SettingSwitch checked={Boolean(activeProfile?.privateNotifications)} onChange={togglePrivateNotifications} label={tr("Notifications sans contenu")} /></article>
        <article><span className="setting-symbol"><AppIcon name="settings"/></span><div><strong>{tr("Sons de notification")}</strong><small>{muted ? tr("Coupés") : tr("Un son quand un agent attend ta réponse, un autre quand il a terminé")}</small></div><SettingSwitch checked={!muted} onChange={(on) => { onMuted(!on); announceSettingsSaved(); }} label={tr("Sons de notification")} /></article>
        {!muted && <AlertSoundSettings onSaved={announceSettingsSaved}/>}
        {[["codex", tr("Codex")], ["claude", tr("Claude")], ["antigravity", tr("Antigravity")]].map(([key, name]) => (
          <article key={key}><span className="setting-symbol"></span><div><strong>{tr("Renouvellement des quotas {0}", name)}</strong><small>{tr("Notification push dès que le quota {0} se réinitialise.", name)}</small></div><SettingSwitch checked={Boolean(quotaNotify[key])} onChange={() => toggleQuotaReset(key)} label={tr("Alerte de renouvellement pour {0}", name)} /></article>
        ))}
      </SettingsSection>
      <SettingsSection id="moteurs" group={tr("Agents")} title={tr("Comptes et moteurs")} description={tr("Fournisseurs et comptes connectés. L'installation et les mises à jour des moteurs sont dans Administration.")}>
        <SubscriptionsSettings api={api}/><EngineProvidersSettings api={api}/>{isAdmin ? <ClaudeAccountsSettings api={api}/> : <MemberClaudeAccount api={api}/>}<CodexAccountsSettings api={api}/><EngineAccountsSettings api={api}/><NativeSessionsImport api={api}/>
      </SettingsSection>
      <SettingsSection id="agents" group={tr("Agents")} title={tr("Comportement des agents")} description={tr("Contexte, style des réponses et historique.")}>
        <CoreAgentSettings/><ContextCompactSettings/><TerseRepliesSettings/>
        <article>
          <span className="setting-symbol"><AppIcon name="trash"/></span>
          <div>
            <strong>{tr("Historique des agents et CLI")}</strong>
            <small>{tr("Efface l'historique du terminal et vide les conversations des agents de {0} et de ceux partagés avec ce profil.", activeProfile?.name || tr("profil actif"))}</small>
            {clearStatus && <small className="setting-ok">{clearStatus}</small>}
          </div>
          <button className="ghost danger-action" onClick={() => setClearModalOpen(true)}>
            {tr("Effacer l'historique")}
          </button>
        </article>
      </SettingsSection>
      {activeProfile?.primary && <SettingsSection id="skills" group={tr("Agents")} title={tr("Skills")} description={tr("Compétences des agents : globales, par moteur, par compte et par projet.")}>
        <article><span className="setting-symbol"><AppIcon name="code"/></span><div><strong>{tr("Gestionnaire de skills")}</strong><small>{tr("Créer, ranger, synchroniser vers chaque moteur et compte, importer un dossier ou un zip.")}</small></div><button className="ghost" onClick={() => onView("skills")}>{tr("Ouvrir")}</button></article>
      </SettingsSection>}
      <SettingsSection id="fils" group={tr("Agents")} title={tr("Fils")} description={tr("Règlement automatique, pauses et section « Au travail ».")}><ThreadSettingsPanel api={api} /></SettingsSection>
      <SettingsSection id="workers" group={tr("Agents")} title={tr("Workers IA")} description={tr("Machines distantes qui exécutent les modèles d'images et de texte.")} bare><React.Suspense fallback={null}><AiWorkersSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="automations" group={tr("Agents")} title={tr("Automatisations")} description={tr("Tâches planifiées confiées aux agents.")} bare><React.Suspense fallback={null}><AutomationsSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="api" group={tr("Accès")} title={tr("Accès API et MCP")} description={tr("Clés pour piloter Noyau depuis d'autres outils.")} bare><React.Suspense fallback={null}><ApiAccessSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="passerelle" group={tr("Accès")} title={tr("Passerelle de modèles")} description={tr("Une API compatible OpenAI pour brancher OpenCode, Continue, Cline ou Aider sur les modèles du serveur.")} bare><React.Suspense fallback={null}><GatewaySettings api={api} isAdmin={false} /></React.Suspense></SettingsSection>
      <SettingsSection id="runners" group={tr("Accès")} title={tr("Runners")} description={tr("Tes machines prêtent Blender, Unity ou un modèle local aux agents.")} bare><React.Suspense fallback={null}><RunnersSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="depots" group={tr("Accès")} title={tr("Dépôts Git")} description={tr("Comptes GitHub et GitLab pour cloner, pousser et ouvrir des PR sans le gh de la machine.")} bare><React.Suspense fallback={null}><GitAccountsSettings api={api} /></React.Suspense></SettingsSection>
      {STORE_APP && NOYAU_HOME_APP && <SettingsSection id="noyau-home" group={tr("Accès")} title="Noyau Connect" description={tr("Ton ordinateur joignable de partout, sans VPN, et ton abonnement.")}>
        <NoyauHomeSettings open={openNoyauHome} openLink={openRetailer} />
      </SettingsSection>}
      <SettingsSection id="appareil" group={tr("Accès")} title={tr("Cet appareil")} description={tr("Réglages propres à ce navigateur ou à ce téléphone.")}>
        <article className="setting-select-row"><span className="setting-symbol">⌨</span><div><strong>{tr("Clavier virtuel")}</strong><small>{tr("Réglage propre à cet appareil ·")}{" "}{osk === "auto" ? (wantsOnScreenKeyboard() ? tr("ouvert au toucher ici") : tr("désactivé ici (clavier physique ou PC)")) : osk === "always" ? tr("toujours ouvert au toucher") : tr("jamais ouvert")}</small></div><MenuSelect className="setting-select" value={osk} onChange={chooseOsk} label={tr("Clavier virtuel")} options={[{ value: "auto", label: tr("Automatique") }, { value: "always", label: tr("Toujours") }, { value: "never", label: tr("Jamais") }]}/></article>
        <MobileApplicationSettings api={api} />
        {STORE_APP && <NativeAppSettings />}
        <article><span className="setting-symbol">⌁</span><div><strong>{tr("Connexion privée")}</strong><small>{window.isSecureContext ? tr("HTTPS actif · notifications compatibles") : tr("Ouvre version HTTPS via VPN")}</small></div><b className={window.isSecureContext ? "setting-ok" : "setting-warn"}>{window.isSecureContext ? tr("Actif") : tr("Requis")}</b></article>
      </SettingsSection>
      <SettingsSection id="compte" group={tr("Accès")} title={tr("Mon compte")} description={tr("Ton nom, ton thème, ton mot de passe, tes clés d'accès et tes appareils connectés.")}>
        <MyAccountSettings profile={activeProfile} profileId={profileId} isAdmin={isAdmin} onAccountDeleted={onAccountDeleted} onChanged={onProfilesChanged} onOpenAdmin={() => { openAdminSection("comptes"); onView("admin"); }} />
      </SettingsSection>
      {isAdmin && <SettingsSection id="administration" group={tr("Accès")} title={tr("Administration")} description={tr("Comptes, moteurs, modules, accès depuis l'extérieur, sécurité et sauvegardes de toute l'installation.")}>
        <article><span className="setting-symbol"><SettingsIcon id="administration" /></span><div><strong>{tr("Panneau d'administration")}</strong><small>{tr("Une page à part, réservée aux administrateurs.")}</small></div><button type="button" className="ghost" onClick={() => onView("admin")}>{tr("Ouvrir")}</button></article>
      </SettingsSection>}
      {!isAdmin && <SettingsSection id="plugins" group={tr("Accès")} title={tr("Plugins")} description={tr("Les plugins installés sur cette instance. Demandez ceux qui ne vous sont pas encore ouverts.")} bare><PluginCatalog api={api} /></SettingsSection>}
      <SettingsSection id="machine" group={tr("Système")} title={tr("Machine")} description={tr("Veille, consommation et micro du PC qui héberge Noyau.")}>
        {power?.featureEnabled !== false && <article className="setting-select-row">
          <span className="setting-symbol"><AppIcon name="settings"/></span>
          <div>
            <strong>{tr("Mode basse consommation & veille")}</strong>
            <small>
              {power?.sleeping
                ? trCount(power.pausedContainers.length, "En veille depuis {1} · {0} conteneur Docker gelé", "En veille depuis {1} · {0} conteneurs Docker gelés", new Date(power.sleepingSince).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))
                : power?.canSleep
                  ? tr("Normal · Aucun agent au travail · Prêt pour la veille ({0} conteneurs Docker)", power?.runningContainersCount || 0)
                  : trCount(power?.workingAgents?.length || 0, "Actif · {0} agent en train de travailler", "Actif · {0} agents en train de travailler")}
            </small>
          </div>
          <button
            className={`ghost ${power?.sleeping ? "active" : ""}`}
            onClick={toggleSleep}
            disabled={powerBusy || (!power?.sleeping && !power?.canSleep)}
          >
            {powerBusy ? tr("Action en cours…") : power?.sleeping ? tr("Sortir de veille") : tr("Mettre en veille")}
          </button>
        </article>}
        {power?.featureEnabled !== false && <article><span className="setting-symbol"><AppIcon name="calendar"/></span><div><strong>{tr("Veille nocturne automatique")}</strong><small>{tr("Met en pause les conteneurs Docker de {0} à {1}, si aucun agent ne travaille.", power?.schedule?.start || "00:00", power?.schedule?.end || "07:30")}</small></div><SettingSwitch checked={Boolean(power?.schedule?.enabled)} onChange={(on) => updatePowerSchedule({ enabled: on })} label={tr("Veille nocturne automatique")} /></article>}
        <article><span className="setting-symbol"><AppIcon name="settings"/></span><div><strong>{tr("Mode micro")}</strong><small>{voice?.installed === false ? tr("Moteurs vocaux absents · lancer scripts/voice-install.sh") : voice?.error ? voice.error : voice?.listening ? tr("À l'écoute · dis « Noyau, ouvre l'agent … »") : tr("Éteint · rien n'est capté")}</small></div><SettingSwitch checked={Boolean(voice?.listening)} onChange={(on) => onVoice(on)} disabled={voice?.installed === false} label={tr("Mode micro")} /></article>
      </SettingsSection>
      <SettingsSection id="stockage" group={tr("Système")} title={tr("Stockage")} description={isAdmin ? tr("Place prise par les conversations, journaux et fichiers temporaires, et leur nettoyage automatique.") : tr("Place prise par tes conversations archivées et tes pièces jointes, et leur nettoyage.")}>
        <StorageMaintenanceSettings api={api} isAdmin={isAdmin} />
      </SettingsSection>
      {moduleEnabled("budget") && <SettingsSection id="banque" group={tr("Système")} title={tr("Connexions bancaires")} description={tr("Banques liées au module Budget.")}>
        <article><span className="setting-symbol">⌁</span><div><strong>{tr("Connexions bancaires")}</strong><small>{tr("Identifiant d'application, adresse de retour, clé privée et banques liées.")}</small></div><button className="ghost" onClick={() => onView("finance-banking")}>{tr("Ouvrir")}</button></article>
      </SettingsSection>}
      </SettingsLayout>
      {clearModalOpen && (
        <ClearHistoryModal
          profile={activeProfile}
          onClose={() => setClearModalOpen(false)}
          onCleared={(res) => {
            setClearStatus(res.message || tr("Historiques effacés."));
            if (onRefresh) onRefresh();
          }}
        />
      )}
    </div>
  );
}

function TerminalView(props) {
  const [ready, setReady] = useState(() => Boolean(Terminal));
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

function LoadedTerminalView({ session, sessions, projects = [], onOpenMap, onSwitchAgent, onBack, onKilled, onMigrated, onRefresh, onEdit, quotas, assistants, voice, onVoice, onInteract, draftStore }) {
  const [forking, setForking] = useState(false);
  const showAgentSwitcher = agentsInSameProject(session, sessions).length > 1;
  const [conversationMode, setConversationMode] = useState(session.assistant !== "shell");
  const conversationModeRef = useRef(conversationMode);
  conversationModeRef.current = conversationMode;
  function showTerminal() {
    setConversationMode(false);
    // Desktop: switching views leaves focus on the toolbar, not in xterm.
    if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) requestAnimationFrame(() => terminalRef.current?.focus());
  }
  // Chaque agent (nouveau ou bascule) s'ouvre en conversation, pas dans le mode du precedent.
  useEffect(() => { setConversationMode(session.assistant !== "shell"); }, [session.id, session.assistant]);
  const terminalNode = React.useRef(null);
  const terminalRef = React.useRef(null);
  const socketRef = React.useRef(null);
  const keyboardRef = React.useRef(null);
  const touchRef = React.useRef(null);
  const momentumRafRef = React.useRef(null);
  // « Revenir en bas » vide l'élan et la file de défilement : un « haut » parti après lui rouvrait l'historique.
  const cancelScrollRef = React.useRef(() => {});
  // Au pointerdown : un tap pendant l'élan d'un glisser ne produit pas de clic (le navigateur le prend pour « arrêter »).
  const scrollToBottom = () => {
    setScrollAway(false);
    cancelScrollRef.current();
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "scroll", direction: "bottom" }));
  };
  const migrationRef = React.useRef(session.migrationState === "summarizing");
  const snapBottomRef = React.useRef(true);
  const ctrlRef = React.useRef(false);
  const altRef = React.useRef(false);
  const viewportRefreshRef = React.useRef(() => {});
  const tapRef = React.useRef(null);
  const tapGuardRef = React.useRef(null); if (!tapGuardRef.current) tapGuardRef.current = createTapGuard();
  const clipboardBusyRef = React.useRef(false);
  const outboxRef = React.useRef(null);
  const sendQueuedRef = React.useRef(() => {});
  const fieldSentRef = React.useRef("");
  const [connected, setConnected] = useState(false);
  const [queued, setQueued] = useState(0);
  // Vue remontée dans l'historique (copy-mode tmux ou molette transmise à l'agent) : bouton « Revenir en bas ».
  const [scrollAway, setScrollAway] = useState(false);
  const [held, setHeld] = useState(0);
  const [restarting, setRestarting] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [todoPicker, setTodoPicker] = useState(false);
  const [projectFilesOpen, setProjectFilesOpen] = useState(false);
  // Échap ferme la fenêtre Fichiers, sauf si un menu, un aperçu ou une sélection l'a déjà pris.
  useEffect(() => {
    if (!projectFilesOpen) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(".project-file-preview-modal, .nysh-dialog, .ny-menu-select-list, .pf-menu")) return;
      setProjectFilesOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [projectFilesOpen]);
  const [changesOpen, setChangesOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [changeCount, setChangeCount] = useState(0);
  const [isRepo, setIsRepo] = useState(false);
  // Panneau Git: bouton dès que le dossier est un dépôt ; noyau:open-diff l'ouvre sur un fichier.
  useEffect(() => {
    const open = (event) => { if (event.detail?.sessionId === session.id) setChangesOpen({ path: event.detail.path || null, tab: event.detail.tab || "changes", pr: event.detail.pr || null, request: Date.now() }); };
    window.addEventListener("noyau:open-diff", open);
    return () => window.removeEventListener("noyau:open-diff", open);
  }, [session.id]);
  useEffect(() => {
    if (session.assistant === "shell") return undefined;
    let alive = true;
    const load = () => { if (document.visibilityState !== "hidden") api(`/api/sessions/${encodeURIComponent(session.id)}/changes?summary=1`).then((value) => { if (alive) { setIsRepo(Boolean(value.repo)); setChangeCount(value.repo ? value.files : 0); } }).catch(() => { if (alive) { setIsRepo(false); setChangeCount(0); } }); };
    load();
    const timer = setInterval(load, 45_000);
    return () => { alive = false; clearInterval(timer); };
  }, [session.id, session.assistant, changesOpen]);
  const attachedProject = projects.find((project) => project.id === session.projectId);
  useEffect(() => setProjectFilesOpen(false), [session.id]);
  const [todoDetail, setTodoDetail] = useState(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [createFileModal, setCreateFileModal] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [conversationInsert, setConversationInsert] = useState(null);
  // Dictated sentences can arrive faster than the composer consumes them: numbered chunks pile up,
  // the composer applies each number once, and clearing only removes the request it actually read.
  const insertSeq = React.useRef(0);
  const insertConversation = (text, { focus = true, submit = false } = {}) => {
    const seq = (insertSeq.current += 1);
    setConversationInsert((pending) => {
      const chunks = pending?.sessionId === session.id && pending.chunks ? pending.chunks : [];
      return { id: `insert-${seq}`, sessionId: session.id, chunks: [...chunks, { seq, text, focus, submit }] };
    });
  };
  const insertConsumed = useCallback((id) => setConversationInsert((current) => (current && current.id === id ? null : current)), []);
  const todoLinkRef = React.useRef(null);
  const [copiedLink, setCopiedLink] = useState(null);
  const snapshotRef = React.useRef(null);

  const handleInsertRawFiles = (createdFiles) => {
    if (!createdFiles?.length) return;
    const pathsStr = createdFiles.map((f) => (f.path.includes(" ") ? `"${f.path}"` : f.path)).join(" ") + " ";
    if (conversationMode) setConversationInsert({ id: globalThis.crypto?.randomUUID?.() || Math.random(), sessionId: session.id, text: "", attachments: createdFiles.map((file) => ({ path: file.path, name: file.name, image: false })) });
    else { transmit({ type: "input", data: pathsStr }); focusKeyboard(); }
  };

  const openVsCode = (e) => {
    const uri = !e?.shiftKey && directEditorUri(session.cwd);
    if (uri) window.location.href = uri;
    else setRemoteOpen(true);
  };
  const [oskEnabled, setOskEnabled] = useState(wantsOnScreenKeyboard);
  const oskEnabledRef = React.useRef(oskEnabled);
  oskEnabledRef.current = oskEnabled;
  const [ctrl, setCtrl] = useState(false);
  const [alt, setAlt] = useState(false);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [migrating, setMigrating] = useState(session.migrationState === "summarizing");
  const [descOpen, setDescOpen] = useState(false);
  useEscape(descOpen, () => setDescOpen(false));
  // Menu « ••• » du fil (threads/thread-menu.jsx) : ancré au bouton qui l'a ouvert, feuille du bas au téléphone.
  const [menuAnchor, setMenuAnchor] = useState(null);
  const phoneActions = Boolean(menuAnchor);
  const setPhoneActions = (value) => { if (!value) setMenuAnchor(null); };
  useBackLayer(phoneActions, () => setPhoneActions(false));

  useEffect(() => {
    if (session.migrationState === "summarizing") migrationRef.current = true;
    setMigrating(session.migrationState === "summarizing");
    if (session.migrationState === "complete" && migrationRef.current) {
      migrationRef.current = false;
      if (session.migratedTo) onMigrated(session.migratedTo);
    }
    // Bascule en echec: le selecteur redevient utilisable au lieu de rester bloque.
    if (session.migrationState === "failed" && migrationRef.current) {
      migrationRef.current = false;
      setMigrating(false);
      if (session.migrationError) noyauAlert(tr("Bascule impossible: {0}", session.migrationError));
    }
  }, [session.migrationState, session.migratedTo, session.migrationError, onMigrated]);

  useEffect(() => {
    const viewport = window.visualViewport;
    document.documentElement.classList.add("terminal-open");
    document.body.classList.add("terminal-open");
    let timer = null;
    let baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));
    const applyHeight = () => {
      const rootStyle = document.documentElement.style;
      const inputFocused = document.activeElement === keyboardRef.current;
      const layoutHeight = Math.floor(window.innerHeight);
      const visibleHeight = Math.floor(viewport?.height || layoutHeight);
      if (!inputFocused) {
        baseHeight = Math.max(layoutHeight, visibleHeight);
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      const keyboardVisible = baseHeight - visibleHeight > 100;
      if (!keyboardVisible) {
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      rootStyle.setProperty("--terminal-height", `${visibleHeight}px`);
      rootStyle.setProperty("--terminal-top", `${Math.max(0, Math.floor(viewport?.offsetTop || 0))}px`);
    };
    const updateHeight = (immediate = false) => {
      clearTimeout(timer);
      if (immediate === true) applyHeight();
      else timer = setTimeout(applyHeight, 90);
    };
    viewportRefreshRef.current = updateHeight;
    const restoreViewport = () => {
      if (document.visibilityState === "hidden") return;
      keyboardRef.current?.blur();
      setKeyboardActive(false);
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));
      window.scrollTo(0, 0);
      requestAnimationFrame(() => updateHeight(true));
    };
    applyHeight();
    viewport?.addEventListener("resize", updateHeight);
    viewport?.addEventListener("scroll", updateHeight);
    window.addEventListener("resize", updateHeight);
    window.addEventListener("pageshow", restoreViewport);
    document.addEventListener("visibilitychange", restoreViewport);
    return () => {
      viewport?.removeEventListener("resize", updateHeight);
      viewport?.removeEventListener("scroll", updateHeight);
      window.removeEventListener("resize", updateHeight);
      window.removeEventListener("pageshow", restoreViewport);
      document.removeEventListener("visibilitychange", restoreViewport);
      clearTimeout(timer);
      viewportRefreshRef.current = () => {};
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      document.documentElement.classList.remove("terminal-open");
      document.body.classList.remove("terminal-open");
    };
  }, []);

  useEffect(() => {
    const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    const isTouchDevice = TOUCH_MODE || coarsePointer;
    // Sans clavier virtuel, l'agent recoit les touches directement: pas de champ de capture cache.
    const touchTerminal = isTouchDevice && oskEnabled;
    // Capture au niveau du document seulement la ou un clavier systeme peut surgir:
    // sur un poste souris-clavier, xterm garde sa saisie native, plus fiable.
    const captureMode = isTouchDevice && !oskEnabled;
    const terminal = new Terminal({
      cursorBlink: true,
      disableStdin: touchTerminal || captureMode,
      fontSize: 13,
      fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
      scrollback: isTouchDevice ? 0 : 5000,
      // Les agents activent le suivi de souris: sans ces options, un clic part dans l'agent
      // au lieu de selectionner. Option+glisser (macOS) et clic droit reprennent la main.
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: true,
      altClickMovesCursor: false,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(terminalNode.current);
    fit.fit();
    terminalRef.current = terminal;
    // Ecran plein (Claude, agy): sans suivi souris, xterm traduit la molette en fleches Haut/Bas,
    // ce qui fait defiler l'historique des invites partage par tous les agents du dossier.
    // On remplace par Page precedente/suivante, qui fait defiler la conversation elle-meme.
    let wheelDelta = 0;
    terminal.attachCustomWheelEventHandler?.((event) => {
      if (terminal.buffer.active.type !== "alternate") return true;
      event.preventDefault?.();
      wheelDelta += event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
      if (Math.abs(wheelDelta) >= 160) {
        transmit({ type: "key", key: wheelDelta < 0 ? "PageUp" : "PageDown" });
        wheelDelta = 0;
      }
      return false;
    });
    terminal.attachCustomKeyEventHandler?.((event) => {
      const copyKey = String(event?.key || "").toLowerCase() === "c";
      const modifier = Boolean(event?.metaKey || event?.ctrlKey);
      if (copyKey && modifier && !event?.altKey && session.assistant !== "shell") {
        if (event.type === "keydown") {
          const selection = terminal.getSelection();
          if (selection) void copyTerminal();
        }
        return false;
      }
      return true;
    });
    // Une reference *XXXX ecrite par l'agent s'ouvre comme un lien vers la tache.
    terminal.registerLinkProvider({
      provideLinks(lineNumber, callback) {
        const line = terminal.buffer.active.getLine(lineNumber - 1)?.translateToString(true) || "";
        const links = [];
        for (const match of line.matchAll(/\*[0-9A-Fa-f]{4}\b/g)) {
          const start = match.index + 1;
          links.push({
            range: { start: { x: start, y: lineNumber }, end: { x: start + match[0].length - 1, y: lineNumber } },
            text: match[0],
            activate: () => todoLinkRef.current?.(match[0].toUpperCase()),
          });
        }
        callback(links.length ? links : undefined);
      },
    });
    const xtermViewport = terminalNode.current.querySelector(".xterm-viewport");
    if (touchTerminal || captureMode) {
      const helper = terminalNode.current.querySelector(".xterm-helper-textarea");
      if (helper) {
        helper.readOnly = true;
        helper.inputMode = "none";
        helper.tabIndex = -1;
      }
    }
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let socket = null;
    let reconnectTimer = null;
    if (outboxRef.current?.session !== session.id) {
      outboxRef.current = { session: session.id, client: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, seq: 0, items: [] };
      setQueued(0);
      fieldSentRef.current = "";
      if (keyboardRef.current) keyboardRef.current.value = "";
    }
    const outbox = outboxRef.current;
    setScrollAway(false);
    let resizeTimer = null;
    let disposed = false;

    const resize = () => {
      try {
        const buffer = terminal.buffer.active;
        const wasAtBottom = buffer.viewportY >= buffer.baseY;
        const viewportLine = buffer.viewportY;
        const previousCols = terminal.cols;
        const previousRows = terminal.rows;
        fit.fit();
        if (wasAtBottom) terminal.scrollToBottom();
        else terminal.scrollToLine(Math.min(viewportLine, terminal.buffer.active.baseY));
        if ((terminal.cols !== previousCols || terminal.rows !== previousRows) && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      } catch { /* terminal disposed */ }
    };
    const scheduleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resize, 100);
    };
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(terminalNode.current);
    const keyDisposable = terminal.onKey(({ domEvent }) => {
      if (domEvent && ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(domEvent.key)) return;
      onInteract?.();
    });
    const inputDisposable = terminal.onData((raw) => {
      // Réponses automatiques de xterm aux requêtes rejouées (identité, couleurs, curseur): tmux y répond déjà, les renvoyer les tape en clair.
      const data = stripTerminalReplies(raw);
      if (!data) return;
      if (data === "\r") {
        transmit({ type: "key", key: tr("Enter") });
        return;
      }
      if (data === "\x7f") {
        transmit({ type: "key", key: tr("Backspace") });
        return;
      }
      let output = data;
      if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      if (altRef.current) output = `\x1b${output}`;
      ctrlRef.current = false;
      altRef.current = false;
      setCtrl(false);
      setAlt(false);
      transmit({ type: "input", data: output });
    });
    const scrollQueue = { up: 0, down: 0 };
    let scrollFlushTimer = null;

    const flushScroll = () => {
      scrollFlushTimer = null;
      if (socketRef.current?.readyState !== WebSocket.OPEN) return;
      if (scrollQueue.up > 0) {
        socketRef.current.send(JSON.stringify({ type: "scroll", direction: "up", count: scrollQueue.up }));
        scrollQueue.up = 0;
      } else if (scrollQueue.down > 0) {
        socketRef.current.send(JSON.stringify({ type: "scroll", direction: "down", count: scrollQueue.down }));
        scrollQueue.down = 0;
      }
    };

    const queueScroll = (direction, count) => {
      if (count <= 0) return;
      if (direction === "up") {
        scrollQueue.up += count;
        scrollQueue.down = 0;
      } else {
        scrollQueue.down += count;
        scrollQueue.up = 0;
      }
      if (!scrollFlushTimer) {
        scrollFlushTimer = setTimeout(flushScroll, 16);
      }
    };

    const stopMomentum = () => {
      if (momentumRafRef.current) {
        cancelAnimationFrame(momentumRafRef.current);
        momentumRafRef.current = null;
      }
    };
    cancelScrollRef.current = () => {
      stopMomentum();
      clearTimeout(scrollFlushTimer);
      scrollFlushTimer = null;
      scrollQueue.up = 0;
      scrollQueue.down = 0;
    };

    const getCellHeight = () => {
      try {
        const h = terminal._core?._renderService?.dimensions?.actualCellHeight;
        if (h && h > 8 && h < 50) return h;
      } catch {}
      return 18;
    };

    const beginTouchScroll = (x, y, pointerId = null) => {
      stopMomentum();
      terminal.clearSelection();
      touchRef.current = {
        startX: x,
        startY: y,
        lastY: y,
        lastTime: performance.now(),
        velocity: 0,
        remainderY: 0,
        pointerId,
        moved: false,
        scrolling: false,
      };
    };

    const continueTouchScroll = (x, y) => {
      const touch = touchRef.current;
      if (!touch) return;
      const now = performance.now();
      const dt = Math.max(1, now - touch.lastTime);
      const dy = y - touch.lastY;

      const currentV = dy / dt;
      touch.velocity = touch.velocity * 0.3 + currentV * 0.7;
      touch.lastTime = now;
      touch.lastY = y;

      const deltaX = x - touch.startX;
      const deltaY = y - touch.startY;
      if (!touch.moved && Math.hypot(deltaX, deltaY) > 6) {
        touch.moved = true;
        touch.scrolling = Math.abs(deltaY) > Math.abs(deltaX);
      }

      if (touch.scrolling) {
        touch.remainderY += dy;
        const cellH = getCellHeight();
        if (Math.abs(touch.remainderY) >= cellH) {
          const lines = Math.trunc(touch.remainderY / cellH);
          touch.remainderY -= lines * cellH;
          if (lines !== 0) {
            queueScroll(lines > 0 ? "up" : "down", Math.min(25, Math.abs(lines)));
          }
        }
      }
    };

    const focusTouchKeyboard = () => {
      const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
      if (oskEnabledRef.current || autoTouch) {
        if (!oskEnabledRef.current) setOskEnabled(true);
        focusKeyboard(true);
      } else focusKeyboard();
    };

    const finishTouchScroll = (y) => {
      const touch = touchRef.current;
      if (!touch) return;
      if (touch.scrolling) {
        if (typeof y === "number") continueTouchScroll(touch.startX, y);
        let vel = touch.velocity;
        if (Math.abs(vel) > 0.2) {
          let remainder = touch.remainderY;
          const cellH = getCellHeight();
          let lastFrame = performance.now();
          const step = (now) => {
            const frameDt = Math.min(32, Math.max(8, now - lastFrame));
            lastFrame = now;
            vel *= Math.pow(0.92, frameDt / 16);
            if (Math.abs(vel) < 0.04) {
              momentumRafRef.current = null;
              return;
            }
            remainder += vel * frameDt;
            if (Math.abs(remainder) >= cellH) {
              const lines = Math.trunc(remainder / cellH);
              remainder -= lines * cellH;
              if (lines !== 0) {
                queueScroll(lines > 0 ? "up" : "down", Math.min(12, Math.abs(lines)));
              }
            }
            momentumRafRef.current = requestAnimationFrame(step);
          };
          momentumRafRef.current = requestAnimationFrame(step);
        }
      } else if (!touch.moved) focusTouchKeyboard();
      touchRef.current = null;
    };

    const cancelTouchScroll = () => {
      stopMomentum();
      touchRef.current = null;
    };

    const stopPointerEvent = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const pointerStart = (event) => {
      if (event.pointerType !== "touch") return;
      // Full-screen TUIs can focus xterm's hidden helper on the synthetic mouse
      // event, stealing focus back from the iPhone keyboard input.
      if (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")) stopPointerEvent(event);
      terminalNode.current.setPointerCapture?.(event.pointerId);
      beginTouchScroll(event.clientX, event.clientY, event.pointerId);
    };
    const pointerMove = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      if (touchRef.current?.scrolling) stopPointerEvent(event);
      continueTouchScroll(event.clientX, event.clientY);
    };
    const pointerEnd = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      terminalNode.current.releasePointerCapture?.(event.pointerId);
      if (touchRef.current?.scrolling || (!touchRef.current?.moved && (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")))) stopPointerEvent(event);
      finishTouchScroll(event.clientY);
    };
    const pointerCancel = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      cancelTouchScroll();
    };

    const touchStart = (event) => {
      if (touchRef.current?.pointerId != null) return;
      if (!event.touches[0]) return;
      beginTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
    };
    const touchMove = (event) => {
      if (!touchRef.current || touchRef.current.pointerId != null || !event.touches[0]) return;
      continueTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
      if (touchRef.current?.scrolling) stopPointerEvent(event);
    };
    const touchEnd = (event) => {
      if (!touchRef.current || touchRef.current.pointerId != null) return;
      if (touchRef.current.scrolling) stopPointerEvent(event);
      finishTouchScroll(event.changedTouches[0]?.clientY);
    };

    if ("PointerEvent" in window) {
      terminalNode.current.addEventListener("pointerdown", pointerStart, true);
      terminalNode.current.addEventListener("pointermove", pointerMove, true);
      terminalNode.current.addEventListener("pointerup", pointerEnd, true);
      terminalNode.current.addEventListener("pointercancel", pointerCancel, true);
    }
    terminalNode.current.addEventListener("touchstart", touchStart, { capture: true, passive: true });
    terminalNode.current.addEventListener("touchmove", touchMove, { capture: true, passive: false });
    terminalNode.current.addEventListener("touchend", touchEnd, { capture: true, passive: false });
    terminalNode.current.addEventListener("touchcancel", cancelTouchScroll, { capture: true, passive: true });
    // La molette fait toujours defiler l'historique du pane. Sans cela, xterm la traduit en
    // fleches des qu'une interface occupe l'ecran, et l'agent croit qu'on navigue au clavier.
    let wheelRemainder = 0;
    const wheelScroll = (event) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? terminal.rows * 16 : 40;
      wheelRemainder += event.deltaY / step;
      const lines = Math.trunc(wheelRemainder);
      if (!lines) return;
      wheelRemainder -= lines;
      socketRef.current.send(JSON.stringify({ type: "scroll", direction: lines < 0 ? "up" : "down", count: Math.min(20, Math.abs(lines) * 3) }));
    };
    terminalNode.current.addEventListener("wheel", wheelScroll, { capture: true, passive: false });
    const openKeyboard = (event) => {
      // A phone may have remembered a previously connected hardware keyboard.
      // A deliberate tap should reopen the software keyboard in automatic mode.
      const touchTap = event.pointerType === "touch" || !window.matchMedia("(any-pointer: fine)").matches;
      const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
      if (isTouchDevice && touchTap && (oskEnabledRef.current || autoTouch)) {
        event.stopPropagation();
        focusTouchKeyboard();
      } else focusKeyboard();
    };
    // Some full-screen CLIs consume the bubbling click before it reaches us.
    terminalNode.current.addEventListener("click", openKeyboard, true);
    // Sans clavier virtuel, aucun champ n'est focalise (sinon le clavier du systeme surgit):
    // on capte les touches au niveau du document et on les envoie telles quelles a l'agent.
    const specialKeys = { Enter: tr("Enter"), Backspace: tr("Backspace"), Tab: tr("Tab"), Escape: tr("Escape"), ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", PageUp: "PageUp", PageDown: "PageDown" };
    const editableTarget = (node) => node instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName) || node.isContentEditable);
    const captureKey = (event) => {
      if (!captureMode || event.metaKey || event.defaultPrevented || editableTarget(event.target)) return;
      // La vue conversation et le texte selectionne gardent les raccourcis du navigateur (Ctrl+C copie).
      if (document.querySelector(".agent-conversation") || !window.getSelection()?.isCollapsed) return;
      if (specialKeys[event.key]) {
        event.preventDefault();
        sendSpecial(specialKeys[event.key]);
        return;
      }
      if (event.ctrlKey && /^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        send(String.fromCharCode(event.key.toLowerCase().charCodeAt(0) - 96));
        return;
      }
      if (event.ctrlKey || event.altKey || event.key.length !== 1) return;
      event.preventDefault();
      send(event.key);
    };
    const inField = (node) => node instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName) || node.isContentEditable);
    const copyShortcut = (event) => {
      const selection = terminalRef.current?.getSelection?.() || "";
      if (!shouldCopyTerminal({ event, targetInField: inField(event.target), browserSelectionCollapsed: window.getSelection()?.isCollapsed !== false, terminalSelection: selection, assistant: session.assistant })) return;
      event.preventDefault();
      event.stopPropagation();
      if (selection) {
        void copyTerminal();
      }
    };
    const nativeCopy = (event) => {
      // Une copie faite dans un champ ou dans le panneau texte appartient au navigateur.
      if (inField(event.target) || !window.getSelection()?.isCollapsed) return;
      const selection = terminalRef.current?.getSelection?.();
      if (!selection || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", selection);
      event.preventDefault();
    };
    // Coller une image: on l'intercepte avant tout, quel que soit le mode de saisie.
    // xterm garde le focus sur sa propre zone de saisie: un collage d'image y arrive aussi,
    // on ne l'ignore que dans les champs de l'application (modales, formulaires).
    const inTerminal = (node) => node instanceof HTMLElement && (node.closest(".terminal-frame, .terminal-controls, .terminal-page") || !node.closest(".ny-modal-layer, .palette-backdrop"));
    const pasteFile = (event) => {
      if (event.target instanceof HTMLElement && event.target.closest(".agent-conversation")) return false;
      if (editableTarget(event.target) && !inTerminal(event.target)) return false;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((it) => it.type && it.type.startsWith("image/"));
      const imageFile = imageItem ? imageItem.getAsFile() : null;
      const file = imageFile
        || Array.from(event.clipboardData?.files || []).find((f) => f.type && f.type.startsWith("image/"))
        || Array.from(event.clipboardData?.files || [])[0]
        || items.filter((it) => it.kind === "file").map((it) => it.getAsFile()).find(Boolean);
      if (!file) return false;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      sendFile(file, { submit: false });
      return true;
    };
    const dropFile = (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      sendFile(file, { submit: false });
    };
    const allowDrop = (event) => event.preventDefault();
    const capturePaste = (event) => {
      if (pasteFile(event)) return;
      if (!captureMode || editableTarget(event.target)) return;
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      send(text);
    };
    window.addEventListener("keydown", copyShortcut, true);
    window.addEventListener("copy", nativeCopy);
    window.addEventListener("keydown", captureKey);
    window.addEventListener("paste", capturePaste, true);
    terminalNode.current.addEventListener("dragover", allowDrop);
    terminalNode.current.addEventListener("drop", dropFile);
    // Les agents demandent le suivi de souris, ce qui detourne tout glisser vers eux.
    // On retire ces sequences: la selection redevient native sur toutes les plateformes.
    const MOUSE_TRACKING = /\u001b\[\?(?:1000|1001|1002|1003|1005|1006|1015|1016)[hl]/g;
    let pendingEscape = "";
    const withoutMouseTracking = (chunk) => {
      const data = pendingEscape + chunk;
      pendingEscape = "";
      const start = data.lastIndexOf("\u001b[?");
      if (start >= 0 && data.length - start < 10 && !/[hl]/.test(data.slice(start + 3))) {
        pendingEscape = data.slice(start);
        return data.slice(0, start).replace(MOUSE_TRACKING, "");
      }
      return data.replace(MOUSE_TRACKING, "");
    };
    const handleMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "input-error") { window.dispatchEvent(new CustomEvent("noyau:submit-failed", { detail: { sessionId: session.id, text: message.text || "", message: message.message || "" } })); return; }
      if (message.type === "scroll-state") { setScrollAway(Boolean(message.away)); return; }
      if (message.type === "unstick-result") { window.dispatchEvent(new CustomEvent("noyau:unstick-result", { detail: { sessionId: session.id, submitId: message.submitId || "", outcome: message.outcome || "busy" } })); return; }
      if (message.type === "submit-unconfirmed") { window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: session.id, text: message.text || "" } })); return; }
      if (message.type === "skill-added" && message.skill) { window.dispatchEvent(new CustomEvent("noyau:skill-added", { detail: { sessionId: session.id, skill: message.skill } })); return; }
      if (message.type === "waking") { terminal.write(`\r\n\x1b[2m  ${tr("Réveil de l'agent en cours, ton message part dès qu'il est prêt…")}\x1b[0m\r\n`); return; }
      if (message.type === "held") {
        setHeld(Number(message.pending) || 0);
        return;
      }
      if (message.type === "ack" && message.client === outbox.client) {
        for (const item of outbox.items) {
          if (item.seq > message.seq) continue;
          try {
            const sent = JSON.parse(item.raw);
            if (sent.type === "submit" && sent.submitId) window.dispatchEvent(new CustomEvent("noyau:submit-written", { detail: { sessionId: session.id, id: sent.submitId } }));
          } catch { /* Ignore invalid queued input. */ }
        }
        outbox.items = outbox.items.filter((item) => item.seq > message.seq);
        setQueued((count) => (count ? outbox.items.length : 0));
        return;
      }
      if (message.type === "output") {
        terminal.write(withoutMouseTracking(message.data), () => {
          if (snapBottomRef.current) {
            terminal.scrollToBottom();
            snapBottomRef.current = false;
          }
        });
      }
    };
    let nativeConnecting = false;
    const connect = async () => {
      if (disposed || socketRef.current?.readyState === WebSocket.OPEN || socketRef.current?.readyState === WebSocket.CONNECTING) return;
      if (nativeConnecting) return;
      nativeConnecting = true;
      clearTimeout(reconnectTimer);
      const terminalSize = new URLSearchParams({ cols: String(terminal.cols), rows: String(terminal.rows) });
      let socketUrl;
      try { socketUrl = await nativeSocketUrl(`/ws/terminal/${session.id}`, String(terminalSize)); }
      catch { nativeConnecting = false; if (!disposed) reconnectTimer = setTimeout(connect, 3000); return; }
      nativeConnecting = false;
      if (disposed) return;
      const ws = openTerminalSocket(socketUrl);
      socket = ws;
      socketRef.current = ws;
      ws.addEventListener("open", () => {
        if (socketRef.current !== ws) return;
        snapBottomRef.current = true;
        setConnected(true);
        resize();
        ws.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
        // Les frappes tapees pendant la coupure repartent dans l'ordre; le serveur ignore les doublons.
        const now = Date.now();
        for (const item of outbox.items) {
          item.sentAt = now;
          ws.send(item.raw);
        }
        if (!captureMode && !coarsePointer && document.activeElement !== keyboardRef.current) terminal.focus();
      });
      ws.addEventListener("message", (event) => {
        if (socketRef.current === ws) handleMessage(event);
      });
      ws.addEventListener("close", () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        setQueued(outbox.items.length);
        if (!disposed) reconnectTimer = setTimeout(connect, outbox.items.length ? 300 : 1000);
      });
      ws.addEventListener("error", () => ws.close());
    };
    // Un reseau mobile peut laisser une socket "ouverte" mais muette: on l'abandonne sans attendre sa fermeture.
    const reconnectNow = () => {
      const stale = socketRef.current;
      socketRef.current = null;
      setConnected(false);
      setQueued(outbox.items.length);
      try { stale?.close(); } catch {}
      connect();
    };
    const watchdog = setInterval(() => {
      const first = outbox.items[0];
      if (first?.sentAt && socketRef.current?.readyState === WebSocket.OPEN && Date.now() - first.sentAt > 6000) reconnectNow();
    }, 2000);
    sendQueuedRef.current = (raw, item) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) {
        setQueued(outbox.items.length);
        if (!socketRef.current || socketRef.current.readyState === WebSocket.CLOSED) {
          clearTimeout(reconnectTimer);
          connect();
        }
        return;
      }
      item.sentAt = Date.now();
      socketRef.current.send(raw);
    };
    const resumeConnection = () => {
      if (document.visibilityState !== "visible" || disposed) return;
      if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(socketRef.current?.readyState)) reconnectNow();
      else connect();
    };
    document.addEventListener("visibilitychange", resumeConnection);
    window.addEventListener("online", resumeConnection);
    connect();
    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearInterval(watchdog);
      sendQueuedRef.current = () => {};
      clearTimeout(scrollFlushTimer);
      stopMomentum();
      cancelScrollRef.current = () => {};
      document.removeEventListener("visibilitychange", resumeConnection);
      window.removeEventListener("online", resumeConnection);
      observer.disconnect();
      clearTimeout(resizeTimer);
      terminalNode.current?.removeEventListener("pointerdown", pointerStart, true);
      terminalNode.current?.removeEventListener("pointermove", pointerMove, true);
      terminalNode.current?.removeEventListener("pointerup", pointerEnd, true);
      terminalNode.current?.removeEventListener("pointercancel", pointerCancel, true);
      terminalNode.current?.removeEventListener("touchstart", touchStart, true);
      terminalNode.current?.removeEventListener("touchmove", touchMove, true);
      terminalNode.current?.removeEventListener("touchend", touchEnd, true);
      terminalNode.current?.removeEventListener("touchcancel", cancelTouchScroll, true);
      terminalNode.current?.removeEventListener("click", openKeyboard, true);
      terminalNode.current?.removeEventListener("wheel", wheelScroll, true);
      window.removeEventListener("keydown", copyShortcut, true);
      window.removeEventListener("copy", nativeCopy);
      window.removeEventListener("keydown", captureKey);
      window.removeEventListener("paste", capturePaste, true);
      terminalNode.current?.removeEventListener("dragover", allowDrop);
      terminalNode.current?.removeEventListener("drop", dropFile);
      inputDisposable.dispose();
      keyDisposable.dispose();
      socket?.close();
      socketRef.current = null;
      terminal.dispose();
      terminalRef.current = null;
    };
  // Activating the software keyboard must not remount xterm: its helper textarea
  // otherwise takes focus back from the mobile input while the user is typing.
  }, [session.id, session.assistant]);

  // Saisie fiable: chaque frappe reste en file jusqu'a l'accuse du serveur, meme si la connexion tombe.
  function transmit(message) {
    const box = outboxRef.current;
    if (!box) return;
    const seq = ++box.seq;
    const item = { seq, raw: JSON.stringify({ ...message, client: box.client, seq }), sentAt: 0 };
    box.items.push(item);
    if (box.items.length > 5000) box.items.shift();
    sendQueuedRef.current(item.raw, item);
  }

  function send(data) {
    onInteract?.();
    transmit({ type: "input", data });
  }

  function sendSpecial(key) {
    onInteract?.();
    transmit({ type: "key", key });
    ctrlRef.current = false;
    altRef.current = false;
    setCtrl(false);
    setAlt(false);
  }

  function focusKeyboard(force = false) {
    // Poste souris-clavier: xterm garde le focus natif, on ne detourne rien.
    if (!force && !oskEnabled) {
      if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) terminalRef.current?.focus();
      return;
    }
    if (force || TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches) {
      const input = keyboardRef.current;
      if (input) input.inputMode = "text";
      try {
        input?.focus({ preventScroll: true });
      } catch {
        input?.focus();
      }
      const end = input?.value.length || 0;
      input?.setSelectionRange(end, end);
      setKeyboardActive(true);
      return;
    }
    terminalRef.current?.focus();
  }

  function toggleModifier(kind) {
    if (kind === "ctrl") {
      setCtrl((value) => {
        ctrlRef.current = !value;
        return !value;
      });
    } else {
      setAlt((value) => {
        altRef.current = !value;
        return !value;
      });
    }
    focusKeyboard();
  }

  function pressSpecial(key) {
    sendSpecial(key);
    focusKeyboard();
  }

  // iOS avale le click des boutons dans la barre scrollable: on valide le tap au pointerup.
  function tapKey(action) {
    return {
      onPointerDown: (event) => {
        if (event.pointerType === "mouse") return;
        tapRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      },
      onPointerUp: (event) => {
        if (event.pointerType === "mouse") return;
        const tap = tapRef.current;
        tapRef.current = null;
        if (!tap || tap.id !== event.pointerId) return;
        if (Math.abs(event.clientX - tap.x) > 12 || Math.abs(event.clientY - tap.y) > 12) return;
        tapGuardRef.current.run(event.currentTarget, action);
      },
      onPointerCancel: () => { tapRef.current = null; },
      onClick: (event) => {
        if (!tapGuardRef.current.allowClick(event.currentTarget)) return;
        tapGuardRef.current.run(event.currentTarget, action);
      },
    };
  }

  // Une image du presse-papiers ne peut pas traverser tmux: on la depose sur le PC
  // et on donne son chemin a l'agent, exactement comme une piece jointe.
  async function sendFile(file, { submit = true } = {}) {
    if (!file) return;
    if (file.size > 500 * 1024 * 1024) {
      noyauAlert(tr("Fichier trop volumineux. La taille maximale autorisée est de 500 Mo."));
      return;
    }
    onInteract?.();
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("sessionId", session.id);
      const uploaded = await api("/api/uploads/file", { method: "POST", body: form });
      const insertedPath = uploaded.path.includes(" ") ? `"${uploaded.path}" ` : `${uploaded.path} `;
      transmit(submit
        ? { type: "submit", data: tr("{0} joint à examiner : {1}", uploaded.image ? tr("Image") : tr("Fichier"), uploaded.path) }
        : { type: "input", data: insertedPath });
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setUploading(false);
    }
  }

  async function attachFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // Chemin insere sans validation: la consigne s'ecrit autour avant d'envoyer.
    await sendFile(file, { submit: false });
    focusKeyboard();
  }

  function sendKeyboardData(data) {
    let output = data;
    if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
    if (altRef.current) output = `\x1b${output}`;
    send(output);
    ctrlRef.current = false;
    altRef.current = false;
    setCtrl(false);
    setAlt(false);
  }

  // Le champ cache garde ce qui est tape et on n'envoie que la difference: le vider a chaque
  // lettre faisait perdre des touches au clavier iOS quand on tape vite.
  function syncKeyboardField(field) {
    if (!field) return;
    const value = Array.from(field.value);
    const previous = Array.from(fieldSentRef.current);
    let common = 0;
    while (common < value.length && common < previous.length && value[common] === previous[common]) common += 1;
    for (let index = common; index < previous.length; index += 1) sendSpecial("Backspace");
    const added = value.slice(common).join("");
    if (added) sendKeyboardData(added);
    fieldSentRef.current = field.value;
    // Vidage rare, entre deux mots: le champ ne grossit pas sans fin.
    if (value.length > 60 && field.value.endsWith(" ")) resetKeyboardField(field);
  }

  function resetKeyboardField(field) {
    if (field) field.value = "";
    fieldSentRef.current = "";
  }

  function nativeInput(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.nativeEvent.inputType === "deleteContentBackward" && !fieldSentRef.current && !event.currentTarget.value) {
      sendSpecial("Backspace");
      return;
    }
    syncKeyboardField(event.currentTarget);
  }

  function nativePaste(event) {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((it) => it.type && it.type.startsWith("image/"));
    const imageFile = imageItem ? imageItem.getAsFile() : null;
    const file = imageFile
      || Array.from(event.clipboardData?.files || []).find((f) => f.type && f.type.startsWith("image/"))
      || Array.from(event.clipboardData?.files || [])[0];
    if (file) {
      event.preventDefault();
      sendFile(file, { submit: false });
      return;
    }
    const data = event.clipboardData?.getData("text");
    if (!data) return;
    event.preventDefault();
    sendKeyboardData(data);
  }

  async function pasteNativeClipboard(imageOnly = false) {
    if (clipboardBusyRef.current) return;
    clipboardBusyRef.current = true;
    try {
      const result = await readNativeClipboard(Clipboard, { imageOnly });
      if (result.kind === "image") await sendFile(new File([result.blob], `capture-${Date.now()}.${result.ext}`, { type: result.type }), { submit: false });
      else sendKeyboardData(result.value);
    } catch (error) { noyauAlert(error.message || tr("Accès au presse-papiers refusé par le téléphone.")); }
    finally { clipboardBusyRef.current = false; }
  }

  async function pasteImageOnly() {
    if (isNative) return pasteNativeClipboard(true);
    try {
      if (!window.isSecureContext || !navigator.clipboard?.read) {
        noyauAlert(tr("Presse-papiers inaccessible. Utilise Ctrl+V / Cmd+V pour coller."));
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1]?.replace("jpeg", "jpg") || "png";
          const nowStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
          const file = new File([blob], `capture-${nowStr}.${ext}`, { type: imageType });
          await sendFile(file, { submit: false });
          return;
        }
      }
      noyauAlert(tr("Aucune image trouvée dans le presse-papiers. Fais une capture d'écran ou copie une image d'abord."));
    } catch {
      noyauAlert(tr("Impossible d'accéder au presse-papiers (vérifie les permissions ou utilise Ctrl+V)."));
    }
  }

  async function pasteClipboard() {
    if (isNative) return pasteNativeClipboard();
    try {
      if (!window.isSecureContext) throw new Error("insecure");

      // 1. Si le presse-papiers contient une image, la coller comme fichier
      if (navigator.clipboard?.read) {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const imageType = item.types.find((t) => t.startsWith("image/"));
            if (imageType) {
              const blob = await item.getType(imageType);
              const ext = imageType.split("/")[1]?.replace("jpeg", "jpg") || "png";
              const nowStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
              const file = new File([blob], `capture-${nowStr}.${ext}`, { type: imageType });
              await sendFile(file, { submit: false });
              return;
            }
          }
        } catch {}
      }

      // 2. Sinon coller le texte
      if (!navigator.clipboard?.readText) throw new Error("insecure");
      const data = await navigator.clipboard.readText();
      if (!data) throw new Error("Presse-papiers vide.");
      sendKeyboardData(data);
    } catch (error) {
      if (error.message === "Presse-papiers vide.") return noyauAlert(error.message);
      // Sans contexte sécurisé, la lecture du presse-papiers est interdite: saisie manuelle.
      const manual = await noyauPrompt(tr("Colle ici le texte à envoyer à l'agent (Cmd+V) :"), { multiline: true, confirmLabel: tr("Envoyer") });
      if (manual) sendKeyboardData(manual);
    }
  }

  // Les agents redessinent leur interface en continu, ce qui efface la selection en cours:
  // on fige le texte dans un panneau ou la selection tient, avec les liens isoles.
  // Reference cliquable dans la sortie de l'agent: on ouvre la tache sans quitter la conversation.
  const openTodoByRef = useCallback(async (reference) => {
    try {
      const result = await api("/api/todos");
      const todo = (result.todos || []).find((item) => todoRef(item.id) === String(reference).toUpperCase());
      if (!todo) {
        noyauAlert(tr("Tâche {0} introuvable.", reference));
        return;
      }
      setTodoDetail(todo);
      await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: [todo.id] }) }).catch(() => {});
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (error) {
      noyauAlert(error.message);
    }
  }, []);

  useEffect(() => { todoLinkRef.current = openTodoByRef; }, [openTodoByRef]);

  // Dictee vocale: le texte entendu arrive tel quel dans la conversation visee, sans etre valide.
  useEffect(() => {
    const dictate = (event) => {
      const detail = typeof event.detail === "string" ? { text: event.detail, sessionId: null } : event.detail;
      if (!detail?.text && !detail?.send) return;
      if (detail.sessionId && detail.sessionId !== session.id) return;
      const text = detail.text ? `${String(detail.text)}${detail.send ? "" : " "}` : "";
      // En vue conversation, la dictée remplit la zone de saisie sans basculer en terminal ni ouvrir le clavier.
      if (conversationModeRef.current) insertConversation(text, { focus: false, submit: Boolean(detail.send) });
      else {
        if (text) sendKeyboardData(text);
        if (detail.send) sendSpecial("Enter");
      }
    };
    window.addEventListener("noyau:dictate", dictate);
    return () => window.removeEventListener("noyau:dictate", dictate);
  }, [session.id]);

  // Taguer une tache: l'agent recoit la reference, le texte, l'etat et les derniers commentaires.
  function tagTodo(todo) {
    const comments = (todo.comments || []).slice(-3)
      .map((comment) => `${formatCommentDate(comment.createdAt)}${comment.author ? ` ${comment.author}` : ""}: ${comment.text.replace(/\s+/g, " ")}`)
      .join(" · ");
    const block = tr("{0} « {1} » [{2}]{3}{4} ", todoRef(todo.id), todo.text, todo.status || "todo", todo.dueDate ? tr(" échéance {0}", todo.dueDate) : "", comments ? ` — derniers commentaires: ${comments}` : "");
    setTodoPicker(false);
    if (conversationMode) insertConversation(block);
    else { sendKeyboardData(block); focusKeyboard(); }
  }

  function openSnapshot() {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const buffer = terminal.buffer.active;
    const rows = [];
    const first = Math.max(0, buffer.length - 600);
    for (let row = first; row < buffer.length; row += 1) rows.push(buffer.getLine(row)?.translateToString(true) || "");
    setSnapshot({
      text: rows.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
      links: extractLinks(rows, terminal.cols),
    });
  }

  async function copyText(value) {
    if (!await writeClipboard(value)) noyauAlert(tr("Copie refusée par le navigateur."));
  }

  async function copyTerminal() {
    try {
      const terminal = terminalRef.current;
      if (!terminal) throw new Error(tr("Terminal indisponible."));
      let content = terminal.getSelection();
      if (!content) {
        const buffer = terminal.buffer.active;
        const start = Math.max(0, buffer.viewportY);
        const lines = [];
        for (let row = start; row < Math.min(buffer.length, start + terminal.rows); row += 1) lines.push(buffer.getLine(row)?.translateToString(true) || "");
        content = lines.join("\n").trimEnd();
      }
      if (!content) throw new Error(tr("Terminal vide."));
      if (!await writeClipboard(content)) throw new Error(tr("Copie refusée par le navigateur."));
    } catch (error) {
      noyauAlert(error.message || tr("Copie presse-papiers refusée."));
    }
  }

  function nativeKeyDown(event) {
    // Entree pendant une composition: le mot en cours part d'abord, sinon il arrive apres le retour.
    if (event.key === "Enter") {
      event.preventDefault();
      syncKeyboardField(event.currentTarget);
      resetKeyboardField(event.currentTarget);
      sendSpecial("Enter");
    } else if (event.key === "Backspace" && !event.nativeEvent.isComposing && !event.currentTarget.value) {
      event.preventDefault();
      sendSpecial("Backspace");
    }
  }

  // Redemarrage: le pane repart avec la meme conversation, la connexion terminal se remet toute seule.
  // Fork: nouvel agent qui part de toute la conversation de celui-ci; l'original n'est pas modifié.
  async function forkConversation() {
    if (forking) return;
    setForking(true);
    try {
      const result = await api("/api/agent-tools/agents/create", { method: "POST", body: JSON.stringify({ fork: session.id, name: `${session.name || assistantMeta[session.assistant]?.label || "Agent"} · fork`.slice(0, 60) }) });
      onMigrated?.(result.agent.sessionId);
    } catch (error) { noyauAlert(error.message); } finally { setForking(false); }
  }

  async function restart() {
    if (restarting || !(await confirmAction(tr("Redémarrer l'agent en reprenant la conversation en cours ?")))) return;
    setRestarting(true);
    try {
      const result = await api(`/api/sessions/${session.id}/restart`, { method: "POST" });
      if (!result?.resumed) noyauAlert(tr("Agent redémarré. Aucune conversation précédente à reprendre."));
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setRestarting(false);
    }
  }

  const [clearingConversation, setClearingConversation] = useState(false);
  async function clearConversation() {
    if (clearingConversation || !(await confirmAction(tr("Vider la conversation de {0} ? Les messages et le terminal repartiront de zéro.", session.name)))) return;
    setClearingConversation(true);
    try {
      await api(`/api/sessions/${session.id}/clear-conversation`, { method: "POST" });
      terminalRef.current?.reset();
      terminalRef.current?.clear();
      window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setClearingConversation(false);
    }
  }

  // Fermer un agent l'archive: on garde son fil pour pouvoir le relancer plus tard.
  async function kill() {
    try {
      if (await closeAgent(session)) onKilled();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  // Permanently deletes the agent without archiving, with an optional "do not ask again" confirmation.
  async function deleteAgentPermanently() {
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
      onKilled();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  const engineClaudeAccounts = visibleClaudeAccounts(quotas.claudeAccounts);
  const currentClaudeOption = currentClaudeAccountOption(quotas.claudeAccounts, session.claudeAccountId);
  const inboxProjectId = attachedProject?.id || session.projectId || null;
  const inboxItems = useProjectInbox(api, inboxProjectId, session.id);
  const memoryState = useMemoryUsage(session, api, memoryOpen);

  // Moteur : une ligne par moteur (ou par compte Claude), quota restant en clair.
  const engineValue = session.assistant === "claude" && engineClaudeAccounts.length > 1 ? `claude:${currentClaudeOption}` : session.assistant;
  // Chaque compte Claude a son propre quota : ne pas recopier celui du compte principal.
  const claudeAccountQuotaDetail = (account) => { const windows = claudeAccountView(account).windows; return windows.length ? tr("{0} % de quota restant", Math.min(...windows.map((w) => w.remainingPercent))) : ""; };
  const engineOptions = ["codex", "claude", "antigravity"].filter((id) => id === session.assistant || (engineOffered(assistants, id) && (!session.restrictions || session.restrictions.engines.includes(id)))).flatMap((id) => {
    const quota = providerQuota(quotas, id);
    const detail = quota ? tr("{0} % de quota restant", quota.percent) : "";
    if (id === "claude" && engineClaudeAccounts.length > 1) return engineClaudeAccounts.map((account, index) => ({ value: `claude:${account.id}`, label: `Claude ${index + 1} · ${account.id === "primary" ? tr("Principal") : account.name}`, detail: [sameClaudeAccountAs(engineClaudeAccounts, account) ? tr("= {0}", sameClaudeAccountAs(engineClaudeAccounts, account)) : "", account.connected || account.id === currentClaudeOption ? claudeAccountQuotaDetail(account) : tr("Non connecté")].filter(Boolean).join(" · "), disabled: !account.connected && account.id !== currentClaudeOption }));
    return [{ value: id, label: assistantMeta[id].label, detail }];
  });
  const quotaAlternatives = session.managed && (session.canEdit !== false || session.canDrive) ? quotaFallbacks({ assistant: session.assistant, assistants, restrictions: session.restrictions, quotas }) : [];
  const engineCurrent = engineOptions.find((option) => option.value === engineValue);
  const hasEngine = ["codex", "claude", "antigravity"].includes(session.assistant);
  const contextPercent = contextLeft(session);
  const contextLevel = session.contextAdvice?.level || "ok";
  const notShell = session.assistant !== "shell";

  // Ordered by how often each action is used: phone shortcuts first, then the agent, then the thread, then risky actions.
  const threadMenuGroups = [
    { id: "quick", label: tr("Raccourcis"), tiles: true, items: [
      sessions.length > 1 && { id: "switch", icon: "swap", label: tr("Changer d’agent"), phoneOnly: true, onSelect: () => window.dispatchEvent(new Event("noyau:choose-agent")) },
      notShell && { id: "view", icon: conversationMode ? "terminal" : "chat", label: conversationMode ? tr("Terminal") : tr("Conversation"), ariaLabel: conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation"), phoneOnly: true, onSelect: () => conversationMode ? showTerminal() : setConversationMode(true) },
      notShell && isRepo && { id: "changes", icon: "code", label: tr("Changements"), ariaLabel: tr("Changements de l'agent"), badge: changeCount || null, badgeTone: "accent", phoneOnly: true, onSelect: () => setChangesOpen({ tab: "changes" }) },
      inboxProjectId && { id: "inbox", icon: "inbox", label: tr("À traiter"), badge: inboxItems.length || null, badgeTone: inboxItems.some((item) => item.kind !== "reply") ? "warning" : "", panel: "inbox", phoneOnly: true },
    ] },
    { id: "agent", label: tr("Agent"), items: [
      hasEngine && { id: "engine", icon: "robot", label: tr("Moteur"), detail: migrating ? tr("Bascule en cours…") : [engineCurrent?.label, engineCurrent?.detail].filter(Boolean).join(" · "), title: tr("Changer de fournisseur en gardant le contexte"), choice: { label: tr("Moteur"), ariaLabel: tr("Fournisseur"), value: engineValue, options: engineOptions, onChange: migrate } },
      notShell && { id: "context", icon: "gauge", label: tr("Contexte"), detail: contextPercent == null ? tr("Inconnu") : tr("{0} % libre", contextPercent), badge: contextLevel === "ok" ? null : tr("À alléger"), badgeTone: "warning", panel: "context", phoneOnly: true },
      notShell && { id: "memory", icon: "memory", label: tr("Mémoire de l’agent"), title: tr("Mémoire commune de cet agent entre moteurs"), badge: memoryState === "full" ? tr("Pleine") : memoryState === "near" ? tr("Bientôt pleine") : null, badgeTone: "warning", onSelect: () => setMemoryOpen(true) },
      notShell && { id: "skills", icon: "sliders", label: tr("Gérer les skills"), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } })) },
      session.managed && session.canEdit !== false && onEdit && { id: "settings", icon: "settings", label: tr("Réglages de l'agent"), onSelect: onEdit },
      session.managed && session.canEdit !== false && { id: "share", icon: "share", label: tr("Partager l'agent"), detail: attachedProject ? tr("avec le projet {0}", attachedProject.name) : session.shared ? tr("partagé") : null, disabled: Boolean(attachedProject && attachedProject.canEdit === false), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:share-agent", { detail: { session } })) },
      { id: "desc", icon: "info", label: tr("Description de l'agent"), onSelect: () => setDescOpen(true) },
    ] },
    { id: "thread", label: tr("Ce fil"), items: [
      notShell && { id: "timeline", icon: "task", label: tr("Sommaire des demandes"), phoneOnly: true, onSelect: () => { setConversationMode(true); window.dispatchEvent(new Event("noyau:open-timeline")); } },
      notShell && { id: "browser", icon: "globe", label: tr("Navigateur intégré"), title: tr("Aperçu navigateur multi-écrans et sélecteur d'éléments"), onSelect: () => setBrowserOpen(true) },
      onOpenMap && { id: "room", icon: "people", label: tr("Échanges entre agents"), onSelect: () => onOpenMap(attachedProject?.id || projects[0]?.id || null, "room") },
      onOpenMap && attachedProject && { id: "map", icon: "map", label: tr("Carte du projet"), onSelect: () => onOpenMap(attachedProject.id) },
      { id: "remote", icon: "external", label: tr("Travailler dessus"), detail: tr("Éditeur, SSH ou clone"), onSelect: () => setRemoteOpen(true) },
    ] },
    { id: "manage", label: tr("Conversation"), items: [
      ["claude", "codex"].includes(session.assistant) && { id: "fork", icon: "copy", label: forking ? tr("Duplication…") : tr("Dupliquer la conversation"), detail: tr("Nouvel agent avec tout l’historique"), disabled: forking, onSelect: forkConversation },
      session.managed && { id: "restart", icon: "refresh", label: restarting ? tr("Redémarrage…") : tr("Redémarrer l’agent"), disabled: restarting, onSelect: restart },
      notShell && { id: "clear", icon: "trash", label: clearingConversation ? tr("Suppression…") : tr("Vider la conversation"), tone: "danger", disabled: clearingConversation, onSelect: clearConversation },
      session.managed && !session.core && session.canEdit !== false && { id: "archive", icon: "archive", label: tr("Archiver l’agent"), detail: tr("Ferme l’agent, garde son fil"), tone: "danger", onSelect: kill },
      session.managed && !session.core && session.canEdit !== false && { id: "delete", icon: "trash", label: tr("Supprimer l’agent"), detail: tr("Suppression définitive, sans archive"), tone: "danger", onSelect: deleteAgentPermanently },
    ] },
  ];
  const threadMenuPanels = {
    inbox: { title: tr("À traiter"), render: ({ close }) => <div className="ny-tmenu-inbox"><ProjectInboxList items={inboxItems} projectName={attachedProject?.name} onOpenAgent={onSwitchAgent} onDone={close} role="list" /></div> },
    context: { title: tr("Contexte"), render: ({ close }) => <>
      <p className="ny-tmenu-note">{contextPercent == null ? tr("Taille du contexte inconnue pour cet agent.") : tr("{0} % du contexte encore libre.", contextPercent)}</p>
      {contextPercent != null && <div className={`ny-tmenu-meter ${contextLevel}`} aria-hidden="true"><i style={{ width: `${contextPercent}%` }} /></div>}
      <ContextPanel session={session} onRefresh={onRefresh} onDone={close} className="ny-tmenu-context" />
    </> },
  };

  async function migrate(selection) {
    const [provider, selectedAccount] = selection.split(":");
    const target = provider;
    const accountId = selectedAccount && selectedAccount !== "primary" ? selectedAccount : null;
    if (!target) return;
    if (target === session.assistant) {
      if (target !== "claude" || !selectedAccount || selectedAccount === currentClaudeOption) return;
      if (!(await confirmAction(tr("L'agent reprendra dans une nouvelle session Claude avec son contexte transmis. Continuer ?")))) return;
      setMigrating(true);
      try { await api(`/api/sessions/${session.id}/claude-account`, { method: "POST", body: JSON.stringify({ accountId }) }); onRefresh(); }
      catch (error) { noyauAlert(error.message); }
      finally { setMigrating(false); }
      return;
    }
    if (!(await confirmAction(tr("Basculer « {0} » vers {1} ? Le contexte de la conversation est transmis au nouvel agent.", session.name, assistantMeta[target]?.label || target), { title: tr("Changer de fournisseur"), confirmLabel: tr("Basculer") }))) return;
    setMigrating(true);
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "switch", from: session.assistant, to: target, sessionId: session.id } }));
      const result = await api(`/api/sessions/${session.id}/migrate`, { method: "POST", body: JSON.stringify({ target, ...(target === "claude" ? { claudeAccountId: accountId } : {}) }) });
      if (result?.mode === "transcript" && result.session?.id) {
        migrationRef.current = false;
        setMigrating(false);
        if (!result.history) noyauAlert(tr("Aucun historique lisible: le nouvel agent repart de l'état du dépôt."));
        onMigrated(result.session.id);
        return;
      }
      migrationRef.current = true;
      onRefresh();
    } catch (error) {
      setMigrating(false);
      noyauAlert(error.message);
    }
  }

  return (
    <div className={`terminal-page ${showAgentSwitcher ? "has-agent-switcher" : ""} ${conversationMode ? "conversation-mode" : ""}`}>
      <div className="terminal-toolbar">
        <button className="icon-button terminal-back" onClick={onBack} aria-label={tr("Retour")}>‹</button>
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />
        <div className="terminal-identity">
          <strong>
            <i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} />
            <span>{session.name}</span>
            <AutonomousBadge autonomous={session.autonomous} withLabel/>
          </strong>
          {descOpen && (
            <>
              <div className="agent-desc-backdrop" onClick={() => setDescOpen(false)} />
              <div className="agent-desc-popover terminal-desc-popover" onClick={(e) => e.stopPropagation()}>
                <div className="agent-desc-popover-head">
                  <strong>{session.name}</strong>
                  <button type="button" onClick={() => setDescOpen(false)} aria-label={tr("Fermer")}>×</button>
                </div>
                <p>{session.description || tr("Aucune description renseignée pour cet agent.")}</p>
              </div>
            </>
          )}
          <small>{tr(session.agentStatus?.label || "Disponible")}<span className={connected ? "ny-sub-connection" : "ny-sub-connection offline"}> · {connected ? tr("Connecté") : tr("Déconnecté")}</span><span className="ny-sub-cwd"> · {session.cwd}</span><span className="ny-sub-project"> · {attachedProject?.name || tr("Sans projet")}</span></small>
          {session.assistant !== "shell" && isRepo && <PrChips api={api} sessionId={session.id}/>}
        </div>
        {sessions.length > 1 && <button type="button" className="ny-thread-files ny-thread-switch" aria-label={tr("Changer d’agent")} title={tr("Changer d’agent")} onClick={() => window.dispatchEvent(new Event("noyau:choose-agent"))}><AppIcon name="search" size={20}/></button>}
        {attachedProject && <button type="button" className="ny-thread-files" data-tour="files" aria-label={tr("Fichiers du projet")} title={tr("Fichiers du projet")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={20}/></button>}
        {session.assistant !== "shell" && <button type="button" className="ny-thread-files ny-thread-chat" aria-label={conversationMode ? tr("Afficher le terminal") : tr("Revenir à la conversation")} title={conversationMode ? tr("Afficher le terminal") : tr("Revenir à la conversation")} onClick={() => conversationMode ? showTerminal() : setConversationMode(true)}><AppIcon name={conversationMode ? "terminal" : "chat"} size={19}/></button>}
        <button type="button" className="ny-thread-more" data-tour="thread-more" aria-label={tr("Actions du fil")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={20}/></button>
        <div className="terminal-actions">
          {session.assistant !== "shell" && isRepo && <button type="button" className="ny-thead-btn agent-project-files-button" aria-label={tr("Changements de l'agent")} title={tr("Relire le diff de l'agent, commenter, fusionner ou ouvrir une PR")} onClick={() => setChangesOpen({ tab: "changes" })}><AppIcon name="code" size={18}/>{changeCount > 0 && <b className="changes-count">{changeCount}</b>}</button>}
          {attachedProject && <button type="button" className="ny-thead-btn agent-project-files-button" data-tour="files" aria-label={tr("Fichiers du projet")} title={tr("Fichiers du projet")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={18}/></button>}
          {session.assistant !== "shell" && <button type="button" className="ny-thead-btn agent-chat-toggle" data-tour="view-toggle" aria-label={conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation")} title={conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation")} onClick={() => conversationMode ? showTerminal() : setConversationMode(true)}><AppIcon name={conversationMode ? "terminal" : "chat"} size={18}/></button>}
          <ProjectInbox api={api} projectId={attachedProject?.id || session.projectId || null} projectName={attachedProject?.name} currentId={session.id} onOpenAgent={onSwitchAgent} />
          <MemoryWarning session={session} api={api} memoryOpen={memoryOpen} onOpen={() => setMemoryOpen(true)} />
          {held > 0 && <span className="terminal-held-pill" title={tr("Message d'un autre agent en attente : il partira dès que tu auras envoyé ton prompt")}> {held}</span>}
          {!connected && <span className="terminal-link-pill" title={tr("Connexion perdue: la saisie est gardée et partira à la reconnexion")}>{queued ? tr("{0} en attente", queued) : "⟳"}</span>}
          <ContextControl session={session} onRefresh={onRefresh} />
          <button type="button" className="ny-thead-btn ny-tmenu-trigger" data-tour="thread-more" aria-label={tr("Actions de l’agent")} title={tr("Plus d’actions")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => phoneActions ? setPhoneActions(false) : setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={18}/></button>
        </div>
        <ThreadMenu open={phoneActions} anchor={menuAnchor} onClose={() => setPhoneActions(false)} label={tr("Actions du fil")} title={session.name} subtitle={[tr(session.agentStatus?.label || "Disponible"), assistantMeta[session.assistant]?.label, attachedProject?.name].filter(Boolean).join(" · ")} groups={threadMenuGroups} panels={threadMenuPanels} />
      </div>
      {showAgentSwitcher && <TerminalAgentSwitcher session={session} sessions={sessions} onOpen={onSwitchAgent} />}
      <div className="agent-workspace">
        <EngineUpdateBar session={session} api={api} onDone={onRefresh}/>
        <div className="terminal-frame" ref={terminalNode} />
        {scrollAway && !conversationMode && <button type="button" className="terminal-bottom-button" aria-label={tr("Revenir en bas")} title={tr("Revenir en bas")} onPointerDown={(event) => { event.preventDefault(); scrollToBottom(); }} onClick={(event) => { if (event.detail === 0) scrollToBottom(); }}><AppIcon name="chevron-down" size={18}/><span>{tr("Revenir en bas")}</span></button>}
        {conversationMode && <ViewBoundary viewKey={`${session.id}:conv`} onTerminal={showTerminal}><AgentConversation session={session} connected={connected} api={api} onOpenTodoRef={openTodoByRef} onOpenChanges={() => setChangesOpen({ tab: "changes" })} quotaAlternatives={quotaAlternatives} onQuotaMigrate={migrate} gitRepo={session.assistant !== "shell" && isRepo} onSubmit={(text, submitId) => { onInteract?.(); transmit({ type: "submit", data: text, submitId }); }} onForceSubmit={(text) => { onInteract?.(); transmit({ type: "force-submit", data: typeof text === "string" ? text : "" }); }} onAutoUnstick={(text, submitId) => { transmit({ type: "unstick-auto", data: typeof text === "string" ? text : "", submitId }); }} onStop={() => sendSpecial("Escape")} onRestart={restart} onClear={clearConversation} onTerminal={showTerminal} agents={sessions} renderAgentIcon={(agent) => { const match = sessions.find((item) => item.id === (agent.sessionId || agent.id) || item.agentId === agent.id) || agent; return <AgentIcon assistant={match.assistant} logoUrl={match.logoUrl || projects.find((project) => project.id === match.projectId)?.logoUrl} small />; }} restarting={restarting} onTagTodo={() => setTodoPicker(true)} onCreateNote={() => setCreateFileModal(true)} insertRequest={conversationInsert} onInsertConsumed={insertConsumed} draftStore={draftStore} held={held} queued={queued} dictating={Boolean(voice?.listening && voice?.dictation === session.id)} onDictation={async () => { const enabled = !(voice?.listening && voice?.dictation === session.id); try { if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; } if (!voiceCapture.active) await voiceCapture.start(); const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) }); onVoice?.(state); if (enabled && !state.listening) noyauAlert(state.error || tr("Micro indisponible.")); } catch (error) { noyauAlert(error.message); } }} /></ViewBoundary>}
      </div>
      {changesOpen && <React.Suspense fallback={null}><GitPanel session={session} api={api} initialPath={changesOpen.path} initialTab={changesOpen.tab} initialPr={changesOpen.pr} initialShip={Boolean(changesOpen.ship)} request={changesOpen.request} onClose={() => setChangesOpen(false)} onInsert={insertConversation} onSend={(text) => { onInteract?.(); transmit({ type: "submit", data: text }); }}/></React.Suspense>}
      {browserOpen && <BrowserPreviewPanel session={session} api={api} onClose={() => setBrowserOpen(false)} onInsert={(text) => { insertConversation(text); }}/>}
      {projectFilesOpen && attachedProject && <Modal onClose={() => setProjectFilesOpen(false)} size="lg" phone="full" className="agent-project-files-modal" title={`${tr("Fichiers du projet")} · ${attachedProject.name}`}><ProjectFilesSection project={attachedProject} agents={sessions.filter((agent) => agent.projectId === attachedProject.id)} onOpenAgent={(id) => { setProjectFilesOpen(false); onSwitchAgent(id); }} startOpen /></Modal>}
      {snapshot !== null && (
        <Modal onClose={() => setSnapshot(null)} size="lg" phone="full" className="terminal-snapshot" title={tr("Texte de l’écran")}
          actions={[
            { key: "close", label: tr("Fermer"), onClick: () => setSnapshot(null) },
            { key: "select", label: tr("Tout sélectionner"), onClick: () => { snapshotRef.current?.focus(); snapshotRef.current?.select(); } },
            { key: "copy", label: tr("Tout copier"), variant: "primary", onClick: () => copyText(snapshot.text) },
          ]}>
            {snapshot.links?.length > 0 && (
              <div className="snapshot-links">
                {snapshot.links.map((link) => (
                  <div className="snapshot-link" key={link}>
                    <span title={link}>{link}</span>
                    <button
                      className={`ghost ${copiedLink === link ? "copied" : ""}`}
                      onClick={() => {
                        copyText(link);
                        setCopiedLink(link);
                        setTimeout(() => setCopiedLink(null), 2000);
                      }}
                    >
                      {copiedLink === link ? tr("Copié !") : tr("Copier")}
                    </button>
                    <a className="ghost" href={link} target="_blank" rel="noreferrer">{tr("Ouvrir")}</a>
                  </div>
                ))}
              </div>
            )}
            <textarea className="snapshot-text" ref={snapshotRef} value={snapshot.text} readOnly spellCheck="false" />
        </Modal>
      )}
      {todoPicker && <TodoTagPicker onPick={tagTodo} onClose={() => setTodoPicker(false)} projectId={session.projectId || null} projectName={session.project?.name || null} />}
      {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} onTag={tagTodo} />}
      {remoteOpen && <RemoteAccessDialog api={api} kind="session" id={session.id} onClose={() => setRemoteOpen(false)} onShip={() => setChangesOpen({ tab: "changes", ship: true, request: Date.now() })} />}
      {createFileModal && <CreateFileModal session={session} api={api} onClose={() => setCreateFileModal(false)} onSend={handleInsertRawFiles} />}
      {memoryOpen && <AgentMemory session={session} api={api} onClose={() => setMemoryOpen(false)} />}
      <div className={`terminal-controls ${keyboardActive ? "keyboard-active" : ""}`} hidden={conversationMode}>
        <input
          ref={keyboardRef}
          className="terminal-keyboard-capture"
          type="text"
          onInput={nativeInput}
          onPaste={nativePaste}
          onKeyDown={nativeKeyDown}
          onCompositionEnd={(event) => syncKeyboardField(event.currentTarget)}
          onFocus={() => { setKeyboardActive(true); viewportRefreshRef.current(true); }}
          onBlur={() => { setKeyboardActive(false); viewportRefreshRef.current(true); }}
          aria-label={tr("Clavier terminal")}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck="false"
          inputMode="text"
          enterKeyHint="enter"
          autoFocus={new URLSearchParams(location.search).get("reply") === "1"}
        />
        <div className="key-row" role="toolbar" aria-label={tr("Touches du terminal")}>
          <button
            type="button"
            className="vscode-key"
            {...tapKey(openVsCode)}
            aria-label={tr("Travailler dessus : éditeur, SSH ou clone")}
            title={tr("Travailler dessus : VS Code, SSH ou clone · Shift+clic pour les options")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
              <path d="M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"/>
            </svg>
          </button>
          <button
            className={`dictate-key ${voice?.dictation === session.id ? "selected" : ""}`}
            {...tapKey(async () => {
              const enabled = voice?.dictation !== session.id;
              if (enabled) onInteract?.();
              try {
                // Stopping dictation cuts the mic entirely: the stop square must never leave it listening.
                if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; }
                // La dictee doit ecouter le micro de ce navigateur, meme a distance.
                let micError = null;
                if (enabled && !voiceCapture.active) await voiceCapture.start().catch((error) => { micError = error; });
                const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) });
                onVoice?.(state);
                if (enabled && !state.listening) noyauAlert(state.error || micError?.message || tr("Micro indisponible."));
                else if (micError) noyauAlert(tr("Micro de ce navigateur refusé ({0}): Noyau écoute le micro du PC hôte.", micError.message));
                if (!enabled && !state.listening) voiceCapture.stop();
              } catch (error) {
                noyauAlert(error.message);
              }
            })}
            aria-pressed={voice?.dictation === session.id}
            aria-label={tr("Dicter au lieu de taper")}
            title={voice?.dictation === session.id ? tr("Dictée active: ce que tu dis s'écrit ici") : tr("Dicter : parler au lieu d'écrire, sans dire « Noyau »")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>
          </button>
          <button className="keyboard-key" {...tapKey(() => { setOskEnabled(true); focusKeyboard(true); })} aria-label={tr("Afficher le clavier")} title={tr("Afficher le clavier")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M9.5 13.5h6.5" /></svg>
          </button>
          <label className={`upload-key ${uploading ? "disabled" : ""}`} aria-label={tr("Joindre photo ou fichier")} title={tr("Téléverser un fichier depuis l'appareil")}>
            <input type="file" onChange={attachFile} disabled={uploading} />
            <span>{uploading ? "…" : "＋"}</span>
          </label>
          <button
            type="button"
            className="create-file-key"
            {...tapKey(() => setCreateFileModal(true))}
            aria-label={tr("Créer fichier texte direct")}
            title={tr("Créer un ou plusieurs fichiers texte (tokens API, snippets, config) et insérer les chemins")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="12" y1="18" x2="12" y2="12" />
              <line x1="9" y1="15" x2="15" y2="15" />
            </svg>
          </button>
          <button
            type="button"
            className={`paste-image-key ${uploading ? "disabled" : ""}`}
            {...tapKey(pasteImageOnly)}
            aria-label={tr("Coller image du presse-papiers")}
            title={tr("Coller directement une image ou capture d'écran du presse-papiers")}
            disabled={uploading}
          >
            {uploading ? "…" : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            )}
          </button>
          <span className="key-sep" aria-hidden="true" />
          {session.managed && <button className="restart-key" {...tapKey(restart)} aria-label={tr("Redémarrer l'agent")} title={tr("Redémarrer l'agent")}>
            {restarting ? "…" : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6" /></svg>}
          </button>}
          <button className="todo-key" {...tapKey(() => setTodoPicker(true))} aria-label={tr("Taguer une tâche")} title={tr("Taguer une tâche: envoie sa référence, son texte et ses derniers commentaires")}>✱</button>
          <button className="text-key" {...tapKey(openSnapshot)} aria-label={tr("Texte de l'écran")} title={tr("Texte de l'écran")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h8l4 4v12H6z" /><path d="M14 4v4h4M9 13h6M9 16.5h4" /></svg>
          </button>
          <button className="copy-key" {...tapKey(copyTerminal)} aria-label={tr("Copier l'écran")} title={tr("Copier l'écran")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15" /></svg>
          </button>
          <button className="paste-key" {...tapKey(pasteClipboard)} aria-label={tr("Coller")} title={tr("Coller")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="16" rx="2" /><path d="M9 5V3.8A.8.8 0 0 1 9.8 3h4.4a.8.8 0 0 1 .8.8V5M9 12h6M9 16h4" /></svg>
          </button>
          <span className="key-sep" aria-hidden="true" />
          <button {...tapKey(() => pressSpecial(tr("Escape")))} title={tr("Échap")}>{tr("Esc")}</button>
          <button className={ctrl ? "selected" : ""} {...tapKey(() => toggleModifier("ctrl"))} aria-pressed={ctrl} title={tr("Ctrl : s'applique à la prochaine touche")}>{tr("Ctrl")}</button>
          <button className={alt ? "selected" : ""} {...tapKey(() => toggleModifier("alt"))} aria-pressed={alt} title={tr("Alt : s'applique à la prochaine touche")}>{tr("Alt")}</button>
          <button {...tapKey(() => pressSpecial(tr("Tab")))}>{tr("Tab")}</button>
          <button {...tapKey(() => pressSpecial("ArrowLeft"))} aria-label={tr("Flèche gauche")} title={tr("Flèche gauche")}>←</button>
          <button {...tapKey(() => pressSpecial("ArrowUp"))} aria-label={tr("Flèche haut")} title={tr("Flèche haut")}>↑</button>
          <button {...tapKey(() => pressSpecial("ArrowDown"))} aria-label={tr("Flèche bas")} title={tr("Flèche bas")}>↓</button>
          <button {...tapKey(() => pressSpecial("ArrowRight"))} aria-label={tr("Flèche droite")} title={tr("Flèche droite")}>→</button>
          <button className="enter-key" {...tapKey(() => pressSpecial(tr("Enter")))}>{tr("Entrée")}</button>
        </div>
      </div>
    </div>
  );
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

function sharingSummary(sharing) {
  const level = (access) => (access === "read" ? tr("lecture") : tr("modification"));
  if (sharing?.mode === "everyone") return tr("Tous les utilisateurs · {0}", level(sharing.access || "write"));
  if (sharing?.mode === "users" && sharing.users?.length) return tr(sharing.users.length > 1 ? "{0} personnes" : "{0} personne", sharing.users.length);
  return tr("Privé : vous seul.");
}

function ProjectModal({ project, onClose, onSaved, onOpenGitSettings }) {
  const [source, setSource] = useState("folder");
  const [name, setName] = useState(project?.name || "");
  const [rootPath, setRootPath] = useState(project?.rootPath || "");
  const [workspaceRoot, setWorkspaceRoot] = useState(null);
  const [shared, setShared] = useState(Boolean(project?.shared));
  const [sharing, setSharing] = useState(project?.sharing || null);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [todoTracking, setTodoTracking] = useState(project?.todoTracking !== false);
  const [defaultPermissionMode, setDefaultPermissionMode] = useState(validPermissionMode(project?.defaultPermissionMode));
  const [logoPath, setLogoPath] = useState(project?.logoPath || null);
  const [showPicker, setShowPicker] = useState(false);
  const [images, setImages] = useState([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => { api("/api/config").then((config) => setWorkspaceRoot(config.workspaceRoot || null)).catch(() => {}); }, []);
  const automaticFolder = projectFolder({ name }, workspaceRoot).path;

  const fetchImages = useCallback(async (offset = 0, reset = false, search = "") => {
    if (!project?.id) return;
    setImagesLoading(true);
    try {
      const q = new URLSearchParams({ offset: String(offset), limit: "30" });
      if (search) q.set("search", search);
      const res = await api(`/api/projects/${project.id}/images?${q}`);
      setImages((prev) => (reset ? res.images : [...prev, ...res.images]));
      setHasMore(Boolean(res.hasMore));
    } catch {
      // Ignorer erreur de listage images
    } finally {
      setImagesLoading(false);
    }
  }, [project?.id]);

  useEffect(() => {
    if (showPicker && project?.id && images.length === 0 && !imagesLoading) {
      fetchImages(0, true, searchQuery);
    }
  }, [showPicker, project?.id, images.length, imagesLoading, fetchImages, searchQuery]);

  function handleLogoSearch(event) {
    const val = event.target.value;
    setSearchQuery(val);
    fetchImages(0, true, val);
  }

  function handleGridScroll(event) {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 60 && hasMore && !imagesLoading) {
      fetchImages(images.length, false, searchQuery);
    }
  }

  const repoMode = !project && source === "repo";
  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const result = await api(project ? `/api/projects/${project.id}` : "/api/projects", {
        method: project ? "PATCH" : "POST",
        body: JSON.stringify({ name, rootPath: rootPath.trim() || null, ...(project ? {} : { shared }), todoTracking, logoPath, defaultPermissionMode }),
      });
      onSaved(result.project);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  const dirty = useDirty({ name: name.trim(), rootPath: rootPath.trim(), shared, sharing, todoTracking, defaultPermissionMode, logoPath });
  return (
    <>
    <Modal onClose={onClose} size="md" phone="full" className="project-modal ny-create-modal" titleId="project-modal-title"
      title={project ? tr("Modifier le projet") : tr("Créer un projet")}
      as={repoMode ? "section" : "form"} onSubmit={repoMode ? undefined : submit} dirty={!repoMode && !loading && dirty}
      actions={repoMode ? null : [
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "save", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Enregistrement…") : project ? tr("Enregistrer") : tr("Créer le projet") },
      ]}>
        {!project && (
          <div className="project-source" role="radiogroup" aria-label={tr("Source du projet")}>
            {[["folder", "folder", tr("Dossier"), tr("Nouveau ou déjà sur cette machine")], ["repo", "branch", tr("Depuis un dépôt"), tr("Cloner depuis GitHub ou GitLab")]].map(([value, icon, label, hint]) => (
              <button key={value} type="button" role="radio" aria-checked={source === value} className={source === value ? "active" : ""} onClick={() => setSource(value)}>
                <span className="project-source-icon"><AppIcon name={icon} size={18}/></span>
                <span className="project-source-text"><strong>{label}</strong><small>{hint}</small></span>
              </button>
            ))}
          </div>
        )}
        {repoMode ? (
          <div className="project-repo-pane">
            <React.Suspense fallback={<NoyauLoading size={34} label={tr("Chargement…")}/>}>
              <RepoPicker api={api} onCloned={onSaved} onCancel={onClose} onOpenSettings={onOpenGitSettings} />
            </React.Suspense>
          </div>
        ) : (
          <>
          <label htmlFor="project-name">{tr("Nom")}</label>
          <input id="project-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Noyau" autoFocus />
          <label htmlFor="project-folder">{tr("Dossier du projet")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
          <input id="project-folder" value={rootPath} onChange={(event) => setRootPath(event.target.value)} placeholder={automaticFolder} autoComplete="off" spellCheck="false" />
          <p className="form-hint project-folder-hint">{rootPath.trim()
            ? tr("Un nom simple est placé dans ton dossier projets et créé s'il n'existe pas.")
            : tr("Vide : Noyau crée {0} au premier agent. Pour un code existant, indique son chemin.", automaticFolder)}</p>

          {project && (
            <div className="project-logo-picker-section">
              <label>{tr("Logo du projet")}</label>
              <div className="project-logo-preview-row">
                <div className="project-logo-preview-box">
                  {logoPath ? (
                    <ProjectImage
                      src={`/api/projects/${project.id}/image-file?path=${encodeURIComponent(logoPath)}`}
                      alt={tr("Logo sélectionné")}
                    />
                  ) : (
                    <ProjectImage
                      src={project.logoUrl}
                      alt={tr("Logo projet")}
                      onError={(e) => { e.currentTarget.style.display = "none"; }}
                    />
                  )}
                </div>
                <div className="project-logo-details">
                  <strong>{logoPath ? tr("Logo personnalisé sélectionné") : tr("Logo automatique")}</strong>
                  <small>{logoPath ? logoPath.split("/").pop() : tr("Détecté dans les dossiers ou agents du projet")}</small>
                </div>
                <div className="project-logo-actions">
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => setShowPicker((prev) => !prev)}
                  >
                    {showPicker ? tr("Fermer") : tr("Changer…")}
                  </button>
                  {logoPath && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => setLogoPath(null)}
                      title={tr("Revenir au logo détecté automatiquement")}
                    >
                      {tr("Auto")}
                    </button>
                  )}
                </div>
              </div>

              {showPicker && (
                <div className="project-logo-browser">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={handleLogoSearch}
                    placeholder={tr("Filtrer les images du projet…")}
                    className="project-logo-search-input"
                  />
                  <div className="project-logo-grid" onScroll={handleGridScroll}>
                    {images.map((img) => {
                      const isSelected = logoPath === img.path;
                      return (
                        <button
                          key={img.path}
                          type="button"
                          className={`project-logo-thumb-btn ${isSelected ? "selected" : ""}`}
                          onClick={() => setLogoPath(img.path)}
                          title={`${img.relativePath} (${img.name})`}
                        >
                          <ProjectImage
                            src={`/api/projects/${project.id}/image-file?path=${encodeURIComponent(img.path)}`}
                            alt={img.name}
                            loading="lazy"
                          />
                          <span className="project-logo-thumb-label">{img.name}</span>
                          {isSelected && <span className="project-logo-thumb-check">✓</span>}
                        </button>
                      );
                    })}
                    {imagesLoading && (
                      <div className="project-logo-loading-more">{tr("Chargement des images…")}</div>
                    )}
                    {!imagesLoading && images.length === 0 && (
                      <div className="project-logo-empty-hint">{tr("Aucune image trouvée dans le projet.")}</div>
                    )}
                  </div>
                  {hasMore && !imagesLoading && (
                    <p className="form-hint" style={{ marginTop: "6px", marginBottom: "0" }}>
                      {tr("Défilez vers le bas pour charger davantage d'images.")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="project-options">
          {project?.id && project.canEdit !== false ? (
            <div className="checkbox-option project-share-row"><AppIcon name={sharing?.mode && sharing.mode !== "private" ? "people" : "lock"} size={16}/><span><strong>{tr("Partage")}</strong><small>{sharingSummary(sharing)}</small></span><button type="button" className="ghost" onClick={() => setSharingOpen(true)}>{tr("Gérer")}</button></div>
          ) : (
            <label className="checkbox-option"><span><strong>{tr("Partager le projet")}</strong><small>{tr("Les autres profils de cette machine verront le projet, avec ses agents, ses tâches et ses modules.")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={shared} onChange={(event) => setShared(event.target.checked)} /></label>
          )}
          <label className="checkbox-option"><span><strong>{tr("Suivre les demandes dans Tâches")}</strong><small>{tr("Quand tu demandes une évolution ou signales un bug à un agent du projet, une tâche est créée ou complétée.")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={todoTracking} onChange={(event) => setTodoTracking(event.target.checked)} /></label>
          </div>
          <details className="new-agent-options" open={Boolean(defaultPermissionMode)}><summary>{tr("Autorisations des nouveaux agents")}</summary>
            <PermissionModeField value={defaultPermissionMode || "full"} onChange={setDefaultPermissionMode} name="project-permission-mode" legend="Mode proposé par défaut"/>
          </details>
          {project?.id && (
            <details className="project-setup-wrap">
              <summary>{tr("Worktrees, scripts et dépôts (noyau.json)")}</summary>
              <ProjectSetupPanel projectId={project.id} api={api} canEdit={project.canEdit !== false} />
            </details>
          )}
          {error && <p className="form-error">{error}</p>}
          </>
        )}
    </Modal>
      {sharingOpen && (
        <React.Suspense fallback={null}>
          <ShareDialog api={api} title={project.name} kindLabel={tr("Projet entier : agents, tâches, fichiers et modules")} sharing={sharing} ownerId={activeProfileId()}
            onSave={async (next) => { const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: next }) }); setSharing(result.project?.sharing || next); setShared(Boolean(result.project?.shared)); }}
            onClose={() => setSharingOpen(false)} />
        </React.Suspense>
      )}
    </>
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
  const [view, setView] = useState(() => ["projects", "map", "groceries", "calendar", "todos", "notes", "finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking", "settings", "admin", "setup", "skills", "shared", "playbooks"].includes(new URLSearchParams(location.search).get("view")) || isPluginView(new URLSearchParams(location.search).get("view")) ? new URLSearchParams(location.search).get("view") : (!new URLSearchParams(location.search).has("session") && isNative && ["projects", "map", "groceries", "calendar", "todos", "finances", "finance-transactions", "finance-agent", "finance-modules", "finance-banking", "settings", "dashboard"].includes(initialNativeNavigation?.view) ? initialNativeNavigation.view : "dashboard"));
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
    api("/api/calendar/events").then((value) => save("calendar", calendarSnapshot(value))).catch(() => {});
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
    if (offlineMode && !["offline-home", "groceries", "calendar", "todos", "notes", "settings"].includes(view)) setView("offline-home");
    else if (!offlineMode && view === "offline-home") setView("dashboard");
  }, [offlineMode, view]);
  const [, setOfflineQueueTick] = useState(0);
  useEffect(() => offline.engine.subscribe(() => setOfflineQueueTick((value) => value + 1)), []);

  const offlineHomeProps = () => {
    const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; // jour local, pas UTC
    let groceries = null;
    try { groceries = JSON.parse(localStorage.getItem(groceriesStorageKey(`${nativeServer() || "unpaired"}:${profileId}`)) || "null"); } catch { /* rien d'enregistré */ }
    const summaries = { notes: offline.notesList("").notes.filter((note) => !note.trashedAt).length, todos: todosSummary(offline.todosView(), today), calendar: calendarSummary(cachedView("calendar"), today), groceries: groceriesSummary(groceries, today) };
    return {
      modules: { todos: enabledModules.todos !== false, calendar: enabledModules.calendar !== false, groceries: enabledModules.groceries !== false, notes: enabledModules.notes !== false },
      summaries, notes: cachedView("notes-recent"), pending: pendingChanges(offline.engine.pending(), groceries?.pending),
      lastSync: latestSync([cachedAt("todos"), cachedAt("calendar"), cachedAt("notes-recent"), summaries.groceries?.lastSyncAt]),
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
      {TOUCH_MODE && !offlineMode && <TouchSystemBar sessions={orderedSessions} onHome={() => { setActiveId(null); setView("dashboard"); }} onNew={() => setModal(true)} />}
      {!offlineMode && <Sidebar sessions={orderedSessions} projects={projects} activeId={activeId} view={view} onOpen={openAgentSession} onView={(next) => { setActiveId(null); if (next === "projects") setSelectedProjectId(null); setView(next); setMenu(false); }} onOpenMap={openProjectMap} onNew={() => setModal(true)} onLogout={logout} folded={sidebarFolded && !active && !TOUCH_MODE} onToggleFold={!active && !TOUCH_MODE ? toggleSidebarFold : undefined} open={menu} onClose={() => setMenu(false)} profiles={profiles} profileId={profileId} todoUnread={todoUnread} shareCount={view === "shared" ? Math.max(shareCount, 1) : shareCount} sortMode={agentSortMode} onCycleSort={cycleAgentSort} lastInteractedMap={lastInteractedMap} />}
      {menu && !offlineMode && <button className="menu-backdrop" onClick={() => setMenu(false)} aria-label={tr("Fermer menu")} />}
      <main className="content">
        {offlineMode && (view === "offline-home"
          ? <OfflineHome {...offlineHomeProps()} />
          : <OfflineBar title={{ todos: tr("Tâches"), notes: tr("Notes"), calendar: tr("Calendrier"), groceries: tr("Courses"), settings: tr("Réglages") }[view] || ""} reconnect={reconnect} onHome={() => setView("offline-home")} onRetry={tryReconnect} />)}
        {power?.sleeping && (
          <aside className="power-sleeping-banner" role="alert">
            <span> <strong>{tr("Mode basse consommation actif")}</strong> ({power.pausedContainers?.length || 0}{" "}{tr("conteneurs Docker gelés pour rafraîchir le PC)")}</span>
            <button onClick={togglePower} className="power-wake-btn">{tr("Sortir de veille")}</button>
          </aside>
        )}
        <ViewBoundary viewKey={`${view}:${activeId || ""}`}>
        {!active ? (
          <>
            {(view === "dashboard" || (view === "offline-home" && !offlineMode)) && (setupCompleted !== null ? <><Header title={tr("Accueil")} subtitle={tr("Vue générale")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><Dashboard primaryProfile={Boolean(profiles.find((item) => item.id === profileId)?.primary)} assistants={assistants} widgets={homeWidgets} usageRequest={usageRequest} onUsageHandled={usageHandled} sessions={orderedSessions} projects={projects} profileName={profiles.find((profile) => profile.id === profileId)?.name} onProject={(id) => { setSelectedProjectId(id); setView("projects"); }} onView={setView} quotas={quotas} onSessionsChanged={refresh} onRefreshQuotas={refreshQuotas} onOpen={openAgentSession} onNew={() => setModal(true)} onCreate={(kind) => createFrom(kind)} onEdit={setEditingId} onFavorite={toggleFavorite} onArchive={archiveAgent} voice={voice} onVoice={toggleVoice} muted={muted} onMuted={toggleMuted} onProjects={() => setView("projects")} onFinances={() => setView("finances")} power={power} onTogglePower={togglePower} powerBusy={powerBusy} sortMode={agentSortMode} onSetSortMode={changeAgentSortMode} profileId={profileId} lastInteractedMap={lastInteractedMap} /></> : <><Header title={tr("Accueil")} subtitle={tr("Vue générale")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind)} /><LazyViewLoading /></>)}
            {view === "projects" && <><Header title={selectedProjectId ? projects.find((item) => item.id === selectedProjectId)?.name || tr("Projet") : tr("Projets")} subtitle={tr("Agents et modules")} onMenu={() => setMenu(true)} onCreate={(kind) => createFrom(kind, selectedProjectId)} /><ProjectsView onNewAgent={(projectId) => { setNewAgentProject(projectId || null); setModal(true); }} projects={projects} selectedProjectId={selectedProjectId} onShowAllProjects={() => setSelectedProjectId(null)} onSelectProject={setSelectedProjectId} sessions={orderedSessions} modules={modules} moduleProposals={moduleProposals} onModuleEnvironment={setModuleEnvironment} onModuleRemove={removeModule} onOpenAgent={openAgentSession} onNew={() => setProjectModalId("new")} onEdit={setProjectModalId} onDelete={deleteProject} onInstallModule={installModule} onModuleToggle={toggleModule} onModuleAction={runModuleAction} onModuleSchedule={saveModuleSchedule} onModuleBuild={buildModule} onModuleBuildRefresh={refreshModuleBuilds} onOpenTodos={() => setView("todos")} onOpenMap={openProjectMap} onReorder={reorderProjects} onRefresh={refresh} profileId={profileId} /></>}
            {view === "map" && <><Header title={tr("Carte")} subtitle={tr("{0} · qui tourne, qui parle à qui", projects.find((project) => project.id === mapProjectId)?.name || tr("Projet"))} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><AgentMapView sessions={orderedSessions} initialMode={mapMode} initialScope={mapScope} focus={mapFocus} projects={projects} projectId={mapProjectId} onProjectChange={setMapProjectId} api={api} onOpenAgent={openAgentSession} /></React.Suspense></>}
            {view === "shared" && <><Header title={tr("Partages")} subtitle={tr("Avec moi et par moi")} onMenu={() => setMenu(true)} /><React.Suspense fallback={null}><SharedView api={api} profileId={profileId} onOpenNotes={() => setView("notes")} onOpenCalendar={() => setView("calendar")} onCountChange={setShareCount}
              onOpenProject={(id) => { setSelectedProjectId(id); setView("projects"); }}
              onOpenTodoFolder={(id) => { try { localStorage.setItem(profileCacheKey("todo-folder"), id); } catch {} setView("todos"); }}
              renderFiles={(project) => <ProjectFilesSection project={project} agents={[]} onOpenAgent={openAgentSession} startOpen />} /></React.Suspense></>}
            {view === "notes" && <><Header title={tr("Notes")} subtitle={tr("Carnets et notes partagées")} onMenu={() => setMenu(true)} /><React.Suspense fallback={<LazyViewLoading />}><NotesView api={api} sessions={orderedSessions} projects={projects} onOpenSession={openAgentSession} profileId={profileId} /></React.Suspense></>}
            {view === "calendar" && <>{!offlineMode && <Header title={tr("Calendrier")} subtitle={tr("Agenda et échéances")} onMenu={() => setMenu(true)} />}<CalendarView projects={projects} onView={setView} /></>}
            {isPluginView(view) && <><Header {...pluginViewTitle(view, pluginContributions.plugins)} onMenu={() => setMenu(true)} /><PluginView view={view} api={api} /></>}
            {view === "groceries" && <>{!offlineMode && <Header title={tr("Courses")} subtitle={tr("À cuisiner, à aimer, à économiser")} onMenu={() => setMenu(true)} />}<React.Suspense fallback={<LazyViewLoading />}><GroceriesView profileId={profileId || activeProfileId() || "local"} /></React.Suspense></>}
            {view === "todos" && <>{!offlineMode && <Header title={tr("Tâches")} subtitle={tr("Fichier Markdown")} onMenu={() => setMenu(true)} />}<TodosView projects={projects} onView={setView} onProjectsChanged={refresh} onOpenAgent={async (id) => { await refresh(); openAgentSession(id); }} /></>}
            {view === "finances" && <><Header title={tr("Budget")} subtitle={tr("Dépenses et épargne")} onMenu={() => setMenu(true)} /><FinanceView onView={setView} /></>}
            {view === "finance-transactions" && <><Header title={tr("Budget · Opérations")} subtitle={tr("Saisie et historique")} onMenu={() => setMenu(true)} /><FinanceTransactionsView onView={setView} /></>}
            {view === "finance-agent" && <><Header title={tr("Budget · Agent")} subtitle={tr("Charges et prévisions")} onMenu={() => setMenu(true)} /><FinanceAgentView onView={setView} /></>}
            {view === "finance-modules" && <><Header title={tr("Budget · Modules")} subtitle={tr("Actifs et règles")} onMenu={() => setMenu(true)} /><FinanceModulesView onView={setView} /></>}
            {view === "finance-banking" && <><Header title={tr("Budget · Banques")} subtitle={tr("Connexions et synchronisation")} onMenu={() => setMenu(true)} /><FinanceBankingView onView={setView} /></>}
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
const renderApp = () => createRoot(document.getElementById("root")).render(<><RootBoundary><BiometricBoundary><App /></BiometricBoundary></RootBoundary><BootCurtain /></>);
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
