// SPDX-License-Identifier: AGPL-3.0-only
import "./settings-view.css";
import React, { useState, useEffect } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { usePhone } from "../use-phone.js";
import { friendlyError } from "../admin/friendly-error.js";
import { chooseDictationLanguage, chosenDictationLanguage } from "../dictation-language.js";
import { tr, trCount, currentLanguage, setLanguage, LOCALE, trKey } from "../i18n.js";
import { NativePushRow } from "./native-push-row.jsx";
import { AvatarFace, AvatarEditor } from "../user-avatar.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { BiometricSettings } from "../native-biometric.jsx";
import { isNative, openRetailer } from "../native-mobile.js";
import { demoRequested } from "../demo/demo-flags.js";
import { MySessions } from "../my-sessions.jsx";
import { PluginDeviceAccess } from "../plugins/device-access.jsx";
import { ExportAccount, DeleteAccount } from "../delete-account.jsx";
import { nativeDemoActive } from "../native-store.js";
import { Modal } from "../ui/modal.jsx";
import { useAllowedWidgets, setAllowedWidgets } from "../app-modules.js";
import { requestWeatherLocation } from "../weather-location.js";
import { AppIcon } from "../app-icon.jsx";
import { ComputerControlSettings } from "../screen-control/computer-control-settings.jsx";
import { MacPermissionsSettings } from "../mac-permissions/mac-permissions-settings.jsx";
import { useComputer } from "../screen-control/setup-store.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { MemoryLevelSetting } from "./memory-level-setting.jsx";
import { SettingRowPending } from "./setting-row-pending.jsx";
import { VoiceAssistantSetting, VoiceLogSetting, VoiceSpeakSetting } from "./voice-log-setting.jsx";
import { openHelp } from "../guide/help-center.jsx";
import { useOnboarding, OnboardingChecklist } from "../guide/help-panel.jsx";
import { startTour } from "../guide/tour.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { primaryAssigneeId } from "../assignees.jsx";
import { announceSettingsSaved, SettingsLayout, SettingsSection, openAdminSection, SettingsIcon } from "../shell/settings-sections.jsx";
import { PhoneConnectCard, PhoneProfileCard, PhoneSettingsFooter } from "../mobile/settings-phone-cards.jsx";
import { learnVersion, runningVersion } from "../app-version.js";
import AppearanceSettings from "../appearance-settings.jsx";
import { AlertSoundSettings } from "../alert-sound-settings.jsx";
import { SubscriptionsSettings } from "../subscriptions-settings.jsx";
import { SubscriptionSharesSettings } from "../subscription-shares.jsx";
import { EngineProvidersSettings } from "../engine-providers.jsx";
import { ClaudeAccountsSettings } from "../engine-controls.jsx";
import { MemberClaudeAccount } from "../claude-sign-in.jsx";
import { CodexAccountsSettings } from "../codex-accounts.jsx";
import { EngineAccountsSettings } from "../engine-accounts.jsx";
import { InfoTip } from "../info-tip.jsx";
import { AccountsSection } from "../account-group.jsx";
import { NativeSessionsImport } from "../native-sessions.jsx";
import { ThreadSettingsPanel } from "../threads/thread-settings.jsx";
import { STORE_APP } from "../native-app-store.js";
import { NOYAU_HOME_APP, NoyauHomeSettings } from "../noyau-home-finder.jsx";
import { openNoyauHome } from "../noyau-home-offer.js";
import { MobileApplicationSettings } from "../mobile-setup.jsx";
import { NativeAppSettings } from "../native-app-prompts.jsx";
import { PluginCatalog } from "../plugins/member-catalog.jsx";
import { StorageMaintenanceSettings } from "../storage-maintenance.jsx";
import { api } from "../app/api.js";
import { getPasswordFeedback } from "../app/password-feedback.js";
import { CONFIRM_KEY, LANGUAGE_OPTIONS, OSK_KEY, PHYSICAL_KEY, oskMode, wantsOnScreenKeyboard } from "../app/preferences.js";
import { THEMES, applyTheme } from "../app/theme.js";

const AiWorkersSettings = lazyPart(() => import("../ai-workers-settings.jsx"));

const ApiAccessSettings = lazyPart(() => import("../api-access-settings.jsx"));
const ChromeExtensionSettings = lazyPart(() => import("../chrome-extension-settings.jsx"));
const TelegramSettings = lazyPart(() => import("../telegram-settings.jsx"));

const GatewaySettings = lazyPart(() => import("../gateway-settings.jsx"));

import { PHONE_PAIRED_EVENT } from "../phone-approval.jsx";
const ConnectPhone = lazyPart(() => import("../connect-phone.jsx"));

const RunnersSettings = lazyPart(() => import("../runners-settings.jsx"));

const GitAccountsSettings = lazyPart(() => import("../git-accounts.jsx"));
const McpServersSettings = lazyPart(() => import("../mcp-servers-settings.jsx").then((m) => ({ default: m.McpServersSettings })));
const GoogleConnectionsSettings = lazyPart(() => import("../google-connections-settings.jsx").then((m) => ({ default: m.GoogleConnectionsSettings })));
const ThreadRowAndKeybindingsSettings = lazyPart(() => import("../t3-workspace-settings.jsx").then((m) => ({ default: m.ThreadRowAndKeybindingsSettings })));
const LinearSettings = lazyPart(() => import("../t3-workspace-settings.jsx").then((m) => ({ default: m.LinearSettings })));
const LinkedEnvironmentsAndSimulatorsSettings = lazyPart(() => import("../t3-workspace-settings.jsx").then((m) => ({ default: m.LinkedEnvironmentsAndSimulatorsSettings })));

const AutomationsSettings = lazyPart(() => import("../automations-settings.jsx"));
const ToolImportPanel = lazyPart(() => import("../tool-import-panel.jsx"));
const SystemsPanel = lazyPart(() => import("../systems-panel.jsx"));

// theme: theme chosen by the profile; appearance (apps/web/src/appearance.js) may show light when the device is.
const THEME_CHOICES = Object.entries(THEMES).map(([id, item]) => ({ id, label: item.label }));

// Settings > My account: what each person sets for themselves. Other accounts are managed in Administration > Accounts.
function MyAccountSettings({ profile, profileId, isAdmin, onChanged, onOpenAdmin, onAccountDeleted }) {
  const [name, setName] = useState(profile?.name || "");
  const [theme, setTheme] = useState(profile?.theme || "noyau");
  const [todoFile, setTodoFile] = useState(profile?.todoFile || "");
  const [todoMountUri, setTodoMountUri] = useState(profile?.todoMountUri || "");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [clearing, setClearing] = useState(false);
  const [devicesVersion, setDevicesVersion] = useState(0);
  // A phone allowed from the popup appears in the list of devices at once.
  useEffect(() => {
    const refresh = () => setDevicesVersion((value) => value + 1);
    window.addEventListener(PHONE_PAIRED_EVENT, refresh);
    return () => window.removeEventListener(PHONE_PAIRED_EVENT, refresh);
  }, []);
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
    setMsg(tr("settings.accountSaved"));
  });
  const clearPassword = () => {
    if (!clearing || !currentPassword) { setClearing(true); setError(""); setMsg(tr("settings.enterCurrentPasswordThenClear")); return; }
    return clearPasswordNow();
  };
  const clearPasswordNow = () => run(async () => {
    await api(`/api/profiles/${encodeURIComponent(profileId)}/password`, { method: "POST", body: JSON.stringify({ password: "", currentPassword }) });
    setPassword(""); setCurrentPassword(""); setClearing(false);
    setMsg(tr("settings.passwordRemovedMachinesRecoveryKey"));
  });
  if (!profile) return null;
  const dirty = name.trim() !== (profile.name || "") || theme !== (profile.theme || "noyau") || todoFile !== (profile.todoFile || "") || todoMountUri !== (profile.todoMountUri || "") || Boolean(password.trim());
  return <>
    <article className="my-account-row">
      <span className="setting-symbol" aria-hidden="true"><AvatarFace url={profile.avatarUrl} name={profile.name} size={128} /></span>
      <div><strong>{profile.name}</strong><small>{isAdmin ? tr("settings.administratorInstallation") : tr("common.user")}{profile.hasPassword ? ` · ${tr("settings.passwordSet")}` : ""}</small></div>
      {isAdmin && onOpenAdmin && <button type="button" className="ghost" onClick={onOpenAdmin}>{tr("settings.manageAccounts")}</button>}
    </article>
    <AvatarEditor api={api} profile={profile} onChanged={onChanged} />
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-name">{tr("settings.displayName")}</label></strong><small>{tr("settings.visibleOtherAccountsShares")}</small></div>
      <input id="account-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="nickname" /></article>
    <article className="setting-select-row my-account-field"><div><strong>{tr("common.theme")}</strong><small>{tr("settings.baseColoursFineTuneThem")}</small></div>
      <MenuSelect className="setting-select" value={theme} onChange={setTheme} label={tr("common.theme")} options={Object.entries(THEMES).map(([id, item]) => ({ value: id, label: tr(item.label) }))} /></article>
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-password">{tr("common.password")}</label></strong><small>{profile.hasPassword ? tr("settings.setLeaveEmptyKeep") : tr("settings.noPasswordRecoveryKeyOpens")}</small>
      {pwdFeedback && <span className="profile-pwd-strength"><span className={`profile-pwd-meter ${pwdFeedback.level}`}><span></span><span></span><span></span></span><span className={`profile-pwd-strength-label ${pwdFeedback.level}`}>{pwdFeedback.label}</span></span>}</div>
      <span className="profile-password-row">
        <input id="account-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={profile.hasPassword ? tr("common.newPassword") : tr("settings.8CharactersMinimum")} autoComplete="new-password" />
        {profile.hasPassword && profile.primary && <button type="button" className="ghost danger" onClick={clearPassword} disabled={busy} title={tr("settings.keepOnlyMachinesRecoveryKey")}>{tr("common.clear")}</button>}
      </span></article>
    {profile.hasPassword && (password.trim() || clearing) && <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-current-password">{tr("settings.currentPassword")}</label></strong><small>{tr("settings.requiredChangeRemovePassword")} {tr("settings.passwordChangeEndsAccess")}</small></div>
      <input id="account-current-password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" /></article>}
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-todo">{tr("settings.tasksFile")}</label></strong><small>{tr("settings.markdownFileObsidianExampleRead")}</small></div>
      <input id="account-todo" value={todoFile} onChange={(event) => setTodoFile(event.target.value)} placeholder="/chemin/taches.md" spellCheck={false} /></article>
    <article className="setting-field-row my-account-field"><div><strong><label htmlFor="account-mount">{tr("settings.filesNetworkShare")}</label></strong><small>{tr("settings.optionalSharedFolderSmbHolds")}</small></div>
      <input id="account-mount" value={todoMountUri} onChange={(event) => setTodoMountUri(event.target.value)} placeholder="smb://serveur/partage" spellCheck={false} /></article>
    {(dirty || error || msg || busy) && <article className={`my-account-actions ${dirty ? "dirty" : ""}`}>
      {error ? <p className="form-error" role="alert">{error}</p> : msg ? <p className="form-success" role="status">{msg}</p> : <span />}
      <button type="button" className="primary" onClick={save} disabled={busy || !dirty || !name.trim()}>{busy ? tr("common.saving") : tr("common.save")}</button>
    </article>}
    <BiometricSettings profileId={profileId} api={api} />
    {!isNative && !demoRequested() && <React.Suspense fallback={null}><ConnectPhone api={api} /></React.Suspense>}
    <MySessions key={devicesVersion} api={api} />
    <PluginDeviceAccess api={api} />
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
      setError(tr("common.passwordRequired"));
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
      setError(err.message || tr("settings.errorWhileDeleting"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} size="sm" as="form" onSubmit={submit} className="clear-history-modal" icon="trash" tone="danger" title={tr("settings.purgeHistories")} dismissible={!busy}
      actions={[
        { key: "cancel", label: tr("common.cancel"), onClick: onClose, disabled: busy },
        { key: "ok", type: "submit", variant: "danger", busy, disabled: busy || !password, label: busy ? tr("settings.purging") : tr("settings.purgeHistories") },
      ]}>
          <p>
            {tr("settings.clearsTmuxScrollbackResetsConversations")}{" "}<strong>{profile?.name || tr("app.active")}</strong>{" "}{tr("settings.wellSharedAgentsHandoversAutomatic")}
          </p>
          <label htmlFor="clear-history-pwd">{tr("settings.confirmationPassword")}{profile?.name || tr("common.profile")})</label>
          <input
            id="clear-history-pwd"
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder={tr("settings.enterPassword")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
          {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

// Settings · Home: each profile picks its widgets; an admin can hide some for everyone.
const HOME_WIDGET_ROWS = [
  ["weather", "weather", trKey("common.weather"), trKey("misc.temperatureSkyNearOpenMeteo")],
  ["sensors", "thermometer", trKey("api.pcSensors"), trKey("misc.processorChassisTemperatureFanSpeed")],
  ["resources", "gauge", trKey("app.resources"), trKey("misc.processorMemoryStorageGraphicsCard")],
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
      <div><strong>{tr(title)}</strong><small>{permitted(id) ? tr(hint) : tr("settings.hiddenEveryProfileAdministrator")}</small></div>
      <SettingSwitch checked={permitted(id) && mine[id] === true} disabled={!permitted(id)} onChange={(on) => saveMine(id, on)} label={tr("settings.show", tr(title))} />
    </article>)}
    {isAdmin && <article className="setting-select-row module-settings home-widgets-admin">
      <span className="setting-symbol"><AppIcon name="people"/></span>
      <div><strong>{tr("settings.everyProfile")}</strong><small>{tr("settings.uncheckedWidgetDisappearsEveryonesHome")}</small>
        <div className="module-toggles">{HOME_WIDGET_ROWS.map(([id, , title]) => <label key={id} className={permitted(id) ? "on" : ""}><input type="checkbox" checked={permitted(id)} onChange={(event) => saveAllowed(id, event.target.checked)}/>{tr(title)}</label>)}</div>
      </div>
    </article>}
    {error && <p className="form-error home-widgets-error" role="alert">{error}</p>}
  </>;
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
  if (!value) return <SettingRowPending icon="minimize" title={tr("settings.forcedCompactionNoyau")} error={loadError} />;
  const locked = value.admin === false;
  return <article className="setting-compact"><span className="setting-symbol"><AppIcon name="minimize"/></span>
    <div><strong>{tr("settings.forcedCompactionNoyau")}</strong>
      <small>{value.enabled ? tr("settings.compactsIdleAgentSoonContext") : tr("settings.offEachEngineCompactsOwn")}</small>
      {value.enabled && <label className="setting-threshold"><span>{tr("settings.threshold")}</span>
        <input type="number" inputMode="numeric" min="50" max="2000" step="10" value={draft} disabled={locked} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} aria-label={tr("settings.thresholdThousandsTokens")}/>
        <span>{tr("settings.kTokens")}</span></label>}
      {locked && <small>{tr("settings.setAdministrator")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={value.enabled} disabled={locked} onChange={(enabled) => save({ enabled })} label={tr("settings.forcedCompactionNoyau")} />
  </article>;
}

// Advanced option, off by default: asks agents for short replies.
function TerseRepliesSettings() {
  const [value, setValue] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/terse-replies").then(setValue).catch((failure) => setLoadError(failure.message)); }, []);
  const save = async (enabled) => { setError(""); try { const next = await api("/api/config/terse-replies", { method: "PUT", body: JSON.stringify({ enabled }) }); setValue((current) => ({ ...current, ...next })); } catch (failure) { setError(failure.message); } };
  if (!value) return <SettingRowPending icon="chat" title={tr("settings.shortAgentReplies")} error={loadError} />;
  const locked = value.admin === false;
  return <article><span className="setting-symbol"><AppIcon name="chat"/></span>
    <div><strong>{tr("settings.shortAgentReplies")}</strong><small>{tr("settings.asksClaudeCodexAgentsBrief")}</small>
      {locked && <small>{tr("settings.setAdministrator")}</small>}
      {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={value.enabled} disabled={locked} onChange={save} label={tr("settings.shortAgentReplies")} />
  </article>;
}

// The Noyau base agent: permanent (no archive, stays on its project) unless an admin turns it off.
function CoreAgentSettings() {
  const [value, setValue] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => { api("/api/config/core-agent").then(setValue).catch((failure) => setLoadError(failure.message)); }, []);
  const save = async (enabled) => { setError(""); try { const next = await api("/api/config/core-agent", { method: "PUT", body: JSON.stringify({ enabled }) }); setValue((current) => ({ ...current, ...next })); } catch (failure) { setError(failure.message); } };
  if (!value) return <SettingRowPending icon="pin" title={tr("settings.permanentNoyauAgent")} error={loadError} />;
  const name = value.agent?.name || tr("common.noyau");
  return <article><span className="setting-symbol"><AppIcon name="pin"/></span><div><strong>{tr("settings.permanentNoyauAgent")}</strong>
    <small>{value.enabled ? (value.agent ? tr("settings.alwaysThereNeverArchivedMoved", name) : tr("settings.firstAgentOpenedNoyausFolder")) : tr("settings.offNoyauAgentCanArchived")}</small>
    {!value.admin && <small>{tr("settings.setAdministrator")}</small>}
    {error && <small className="error-text" role="alert">{error}</small>}</div>
    <SettingSwitch checked={Boolean(value.enabled)} disabled={!value.admin} onChange={save} label={tr("settings.permanentNoyauAgent")} />
  </article>;
}

// Theme choice: saved to the profile on click, like the rest of Settings.
// Settings · Help and onboarding: live checklist and help mode entry points.
function GuideSettings({ onView, projects, sessions }) {
  const state = useOnboarding(api, { projects, sessions });
  const action = (id) => window.dispatchEvent(new CustomEvent("noyau:guide-action", { detail: id }));
  const [skipped, setSkipped] = useState([]);
  useEffect(() => { api("/api/config").then((config) => setSkipped(Array.isArray(config?.setupSkipped) ? config.setupSkipped : [])).catch(() => {}); }, []);
  // Resumes the assistant at the first step left for later.
  const resume = () => { if (skipped.length) window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: skipped[0] } })); else onView("setup"); };
  return <>
    <div className="ny-settings-onboard"><OnboardingChecklist state={state} onAction={action} /></div>
    {/* The checklist already offers the tour until it is done; afterwards this row relaunches it. */}
    {state.items.some((item) => item.id === "tour" && item.done) && <article><span className="setting-symbol">▶</span><div><strong>{tr("common.guidedTour")}</strong><small>{tr("settings.mainScreens9BubblesDesktop")}</small></div><button type="button" className="ghost" onClick={() => startTour("welcome")}>{tr("settings.replayTour")}</button></article>}
    <article><span className="setting-symbol">?</span><div><strong>{tr("common.helpCentre")}</strong><small>{tr("settings.shortCardPerFeatureShow")}</small></div><button type="button" className="ghost" onClick={openHelp}>{tr("settings.openHelp")}</button></article>
    <article><span className="setting-symbol">➜</span><div><strong>{tr("common.setupAssistant")}</strong><small>{skipped.length ? trCount(skipped.length, "settings.stepLeftLaterPickUp", "settings.stepsLeftLaterPickUp") : tr("settings.usageEngineAccountsAccessProject")}</small></div><button type="button" className="ghost" onClick={resume}>{skipped.length ? tr("settings.resumeSetupAssistant") : tr("settings.openAssistant")}</button></article>
  </>;
}

export function SettingsView({ projects = [], sessions = [], permission, notificationInfo, nativePush = null, onNotifications, onRefresh, onView, profiles, profileId, onProfilesChanged, voice, onVoice, muted, onMuted, onUsage, onAccountDeleted }) {
  const [refreshing, setRefreshing] = useState(false);
  const [versionInfo, setVersionInfo] = useState(null);
  const [osk, setOsk] = useState(oskMode);
  const [dictationLanguage, setDictationLanguage] = useState(chosenDictationLanguage);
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
      noyauAlert(tr("settings.errorUpdatingSettings", error.message));
    }
  }

  async function chooseAutoArchive(value) {
    try {
      await api(`/api/profiles/${encodeURIComponent(profileId || activeProfile?.id || primaryAssigneeId())}`, { method: "PATCH", body: JSON.stringify({ agentAutoArchive: value }) });
      if (onProfilesChanged) await onProfilesChanged();
      announceSettingsSaved();
    } catch (error) {
      noyauAlert(tr("settings.errorUpdatingSettings", error.message));
    }
  }

  async function togglePrivateNotifications(on) {
    try {
      await api(`/api/profiles/${encodeURIComponent(profileId || activeProfile?.id || primaryAssigneeId())}`, { method: "PATCH", body: JSON.stringify({ privateNotifications: on }) });
      if (onProfilesChanged) await onProfilesChanged();
      announceSettingsSaved();
    } catch (error) {
      noyauAlert(tr("settings.errorUpdatingSettings", error.message));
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
  const notificationLabel = { active: tr("common.testNotification"), local: tr("settings.localAlerts"), insecure: tr("settings.httpsRequired"), denied: tr("settings.alertsBlocked") }[permission] || tr("common.enableAlerts");
  useEffect(() => {
    fetch("/version.json", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((info) => { learnVersion(info); setVersionInfo(info); }).catch(() => {});
  }, []);
  async function refreshApp() {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  }
  const phone = usePhone();
  const toAdmin = (section) => { openAdminSection(section); onView?.("admin"); };
  const themeValue = { noyau: tr("settings.dark"), light: tr("settings.light"), "moving-castle": tr("common.castle") }[activeProfile?.theme || "noyau"] || "";
  const isComputerMissing = Boolean(useComputer()?.need);
  const notificationValue = { active: tr("settings.onFemininePlural"), denied: tr("settings.blockedPlural") }[permission] || "";
  const aboutRows = <>
    <article><span className="setting-symbol update-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6" /></svg></span><div><strong>{tr("settings.interfaceUpdate")}</strong><small>{versionInfo ? tr("settings.interfaceServerBuild", runningVersion() || tr("common.unknown"), versionInfo.version, versionInfo.build) : tr("settings.interfaceServerUnavailable", runningVersion() || tr("common.unknown"))}</small></div><button className="ghost" onClick={refreshApp} disabled={refreshing}>{refreshing ? tr("common.refreshing") : tr("settings.reloadLatestVersion")}</button></article>
    <article><span className="setting-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5" /></svg></span><div><strong>{tr("common.poweredNoyau")}</strong><small>{tr("settings.freeSoftwareUnderAgpl3")}</small></div><a className="ghost" href={versionInfo?.sourceUrl || "https://github.com/getnoyau/noyau"} target="_blank" rel="noopener noreferrer">{tr("settings.viewCode")}</a></article>
  </>;
  return (
    <div className="page settings-page">
      <SettingsLayout compactPhone defaultSection="general" phoneHeader={{ onClose: () => window.dispatchEvent(new CustomEvent("noyau:view-back")), info: "apropos" }}
        phoneTop={(open) => <>
          <PhoneProfileCard profile={activeProfile} profiles={profiles} isAdmin={isAdmin} onAccount={() => open("compte")} onAccounts={() => toAdmin("comptes")} />
          {isAdmin && <PhoneConnectCard api={api} onOpen={() => toAdmin("connect")} />}
        </>}
        phoneFooter={<PhoneSettingsFooter sourceUrl={versionInfo?.sourceUrl} />}>
      <SettingsSection id="compte" group={tr("common.account")} phoneUnlisted={Boolean(activeProfile)} title={tr("common.myAccount")} description={tr("settings.nameThemePasswordPasskeysSigned")}>
        <MyAccountSettings profile={activeProfile} profileId={profileId} isAdmin={isAdmin} onAccountDeleted={onAccountDeleted} onChanged={onProfilesChanged} onOpenAdmin={() => { openAdminSection("comptes"); onView("admin"); }} />
      </SettingsSection>
      <SettingsSection id="general" group={tr("settings.general")} title={tr("settings.general")} description={tr("settings.languageConfirmationsInterfaceUpdates")}>
        <article className="setting-select-row"><span className="setting-symbol">文</span><div><strong>{tr("common.language")}</strong><small>{tr("settings.interfaceDeviceReloadsApp")}</small></div><MenuSelect className="setting-select" value={currentLanguage()} onChange={setLanguage} label={tr("common.language")} options={LANGUAGE_OPTIONS}/></article>
        <article className="setting-select-row"><span className="setting-symbol">✓</span><div><strong>{tr("settings.confirmations")}</strong><small>{confirmMode === "off" ? tr("settings.immediateRestartProviderSwitch") : tr("settings.askedBeforeRestartProviderSwitch")}{" "}{tr("settings.deletionsAlwaysConfirmed")}</small></div><MenuSelect className="setting-select" value={confirmMode} onChange={chooseConfirm} label={tr("settings.confirmations")} options={[{ value: "on", label: tr("common.ask") }, { value: "off", label: tr("settings.noConfirmation") }]}/></article>
        {!phone && aboutRows}
      </SettingsSection>
      <SettingsSection id="aide" group={tr("settings.general")} title={tr("common.helpGettingStarted")} description={tr("settings.guidedTourFeatureCardsSetup")}>
        <GuideSettings onView={onView} projects={projects} sessions={sessions} />
      </SettingsSection>
      {isAdmin && <SettingsSection id="import" group={tr("settings.general")} title={tr("systems.sectionTitle")} description={tr("systems.sectionDescription")} plain><React.Suspense fallback={null}><ToolImportPanel api={api} onOpenView={onView} /><SystemsPanel api={api} onOpenView={onView} /></React.Suspense></SettingsSection>}
      <SettingsSection id="accueil" group={tr("settings.general")} title={tr("common.home")} description={tr("settings.widgetsShownHomePageComputer")}>
        <HomeWidgetsSettings profile={activeProfile} isAdmin={isAdmin} onProfilesChanged={onProfilesChanged} onSaved={announceSettingsSaved} />
      </SettingsSection>
      <SettingsSection id="apparence" group={tr("settings.general")} title={tr("settings.appearance")} value={themeValue} description={tr("settings.themeColourDensityFontProfile")}>
        <AppearanceSettings profile={activeProfile} profiles={profiles} themes={THEME_CHOICES} paint={applyTheme} api={api} onChanged={onProfilesChanged} onSaved={announceSettingsSaved} />
      </SettingsSection>
      <SettingsSection id="notifications" group={tr("settings.general")} title={tr("common.notifications")} value={notificationValue} description={tr("settings.whenHowNoyauNotifies")}>
        {nativePush ? <NativePushRow push={nativePush} info={notificationInfo} permission={permission} label={notificationLabel} onNotifications={onNotifications} />
          : <article><span className="setting-symbol">◉</span><div><strong>{tr("common.agentNotifications")}</strong><small>{notificationInfo || (permission === "local" ? tr("settings.localAlertsWhileAppOpen") : tr("settings.replyFinishedAwaitingApprovalMigration"))}</small></div><button className={`ghost ${permission === "active" ? "active" : ""}`} onClick={onNotifications}>{notificationLabel}</button></article>}
        <article><span className="setting-symbol"><AppIcon name="lock"/></span><div><strong>{tr("settings.notificationsWithoutContent")}</strong><small>{activeProfile?.privateNotifications ? tr("settings.appleGoogleNoyauRelayOnly") : tr("settings.replysTitleExcerptShownNotification")}</small></div><SettingSwitch checked={Boolean(activeProfile?.privateNotifications)} onChange={togglePrivateNotifications} label={tr("settings.notificationsWithoutContent")} /></article>
        <article><span className="setting-symbol"><AppIcon name="settings"/></span><div><strong>{tr("settings.notificationSounds")}</strong><small>{muted ? tr("settings.muted") : tr("settings.oneSoundWhenAgentWaiting")}</small></div><SettingSwitch checked={!muted} onChange={(on) => { onMuted(!on); announceSettingsSaved(); }} label={tr("settings.notificationSounds")} /></article>
        {!muted && <AlertSoundSettings onSaved={announceSettingsSaved}/>}
        {[["codex", tr("common.codex")], ["claude", tr("common.claude")], ["antigravity", tr("common.antigravity")]].map(([key, name]) => (
          <article key={key}><span className="setting-symbol"></span><div><strong>{tr("settings.quotaReset", name)}</strong><small>{tr("settings.pushNotificationSoonQuotaResets", name)}</small></div><SettingSwitch checked={Boolean(quotaNotify[key])} onChange={() => toggleQuotaReset(key)} label={tr("settings.resetAlert", name)} /></article>
        ))}
      </SettingsSection>
      <SettingsSection id="moteurs" group={tr("common.agents")} title={tr("settings.accountsEngines")} description={tr("settings.agentsSubscriptionsAccountsEngines")}>
        <SubscriptionsSettings api={api}/>{!isAdmin && <MemberClaudeAccount api={api}/>}
        <AccountsSection>
          <strong>{tr("accounts.title")}<InfoTip>{tr("engine.namesJustLabelsTwoProfiles")}</InfoTip></strong>
          <p>{tr("accounts.description")}</p>
          <ClaudeAccountsSettings api={api}/><CodexAccountsSettings api={api}/><EngineAccountsSettings api={api}/>
        </AccountsSection>
        <EngineProvidersSettings api={api}/><SubscriptionSharesSettings api={api}/><NativeSessionsImport api={api}/>
      </SettingsSection>
      <SettingsSection id="agents" badge={isComputerMissing ? tr("computerSetup.marker") : ""} isAlert={isComputerMissing} group={tr("common.agents")} title={tr("settings.agentBehaviour")} description={tr("settings.contextReplyStyleHistory")}>
        <CoreAgentSettings/><ContextCompactSettings/><MemoryLevelSetting api={api}/><TerseRepliesSettings/><ComputerControlSettings api={api}/><MacPermissionsSettings api={api}/>
        <article className="setting-select-row"><span className="setting-symbol"><AppIcon name="archive"/></span><div><strong>{tr("settings.autoArchive")}</strong><small>{tr("settings.autoArchiveHint")}</small></div><MenuSelect className="setting-select" value={activeProfile?.agentAutoArchive || "auto"} onChange={chooseAutoArchive} label={tr("settings.autoArchive")} options={[{ value: "auto", label: tr("common.automatic") }, { value: "1", label: tr("common.after1Day") }, { value: "3", label: tr("common.afterDays", 3) }, { value: "7", label: tr("common.afterDays", 7) }, { value: "off", label: tr("common.off") }]}/></article>
        <article>
          <span className="setting-symbol"><AppIcon name="trash"/></span>
          <div>
            <strong>{tr("settings.agentCliHistory")}</strong>
            <small>{tr("settings.clearsTerminalHistoryEmptiesConversations", activeProfile?.name || tr("settings.activeProfile"))}</small>
            {clearStatus && <small className="setting-ok">{clearStatus}</small>}
          </div>
          <button className="ghost danger-action" onClick={() => setClearModalOpen(true)}>
            {tr("settings.clearHistory")}
          </button>
        </article>
      </SettingsSection>
      {activeProfile?.primary && <SettingsSection id="skills" group={tr("common.agents")} title={tr("common.skills")} description={tr("settings.agentSkillsGlobalPerEngine")} onOpen={() => onView("skills")} />}
      <SettingsSection id="fils" group={tr("common.agents")} title={tr("common.threads")} description={tr("settings.autoSettleSnoozesWorkingSection")}><ThreadSettingsPanel api={api} /><React.Suspense fallback={null}><ThreadRowAndKeybindingsSettings /></React.Suspense></SettingsSection>
      <SettingsSection id="workers" group={tr("common.agents")} title={tr("common.aiWorkers")} description={tr("settings.remoteMachinesRunImageText")} plain><React.Suspense fallback={null}><AiWorkersSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="automations" group={tr("common.agents")} title={tr("common.automations")} description={tr("settings.scheduledTasksHandedAgents")} plain><React.Suspense fallback={null}><AutomationsSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="api" group={tr("common.access")} title={tr("common.apiMcpAccess")} description={tr("settings.keysDriveNoyauOtherTools")} plain><React.Suspense fallback={null}><ApiAccessSettings api={api} /><McpServersSettings /></React.Suspense></SettingsSection>
      <SettingsSection id="chrome" group={tr("common.access")} title={tr("chromeExtension.section")} description={tr("chromeExtension.description")} plain><React.Suspense fallback={null}><ChromeExtensionSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="connections" group={tr("common.access")} title={tr("settings.connections")} description={tr("settings.connectionsDescription")}><React.Suspense fallback={null}><GoogleConnectionsSettings api={api} isAdmin={isAdmin} onOpenAdmin={() => toAdmin("google")} /></React.Suspense></SettingsSection>
      <SettingsSection id="telegram" group={tr("common.access")} title="Telegram" description={tr("telegram.sectionDescription")} plain><React.Suspense fallback={null}><TelegramSettings api={api} /></React.Suspense></SettingsSection>
      <SettingsSection id="passerelle" group={tr("common.access")} title={tr("common.modelGateway")} description={tr("settings.openaiCompatibleApiConnectOpencode")} plain><React.Suspense fallback={null}><GatewaySettings api={api} isAdmin={false} /></React.Suspense></SettingsSection>
      <SettingsSection id="runners" group={tr("common.access")} title={tr("common.runners")} description={tr("settings.machinesLendBlenderUnityLocal")} plain><React.Suspense fallback={null}><RunnersSettings api={api} /><LinkedEnvironmentsAndSimulatorsSettings /></React.Suspense></SettingsSection>
      <SettingsSection id="depots" group={tr("common.access")} title={tr("common.gitRepositories")} description={tr("settings.githubGitlabAccountsClonePush")} plain><React.Suspense fallback={null}><GitAccountsSettings api={api} /><LinearSettings /></React.Suspense></SettingsSection>
      {STORE_APP && NOYAU_HOME_APP && <SettingsSection id="noyau-home" group={tr("common.access")} title="Noyau Connect" description={tr("settings.computerReachableAnywhereWithoutVpn")}>
        <NoyauHomeSettings open={openNoyauHome} openLink={openRetailer} />
      </SettingsSection>}
      <SettingsSection id="appareil" group={tr("common.access")} title={tr("settings.device")} description={tr("settings.settingsSpecificBrowserPhone")}>
        <article className="setting-select-row"><span className="setting-symbol">⌨</span><div><strong>{tr("settings.screenKeyboard")}</strong><small>{tr("settings.settingSpecificDevice")}{" "}{osk === "auto" ? (wantsOnScreenKeyboard() ? tr("settings.opensTapHere") : tr("settings.disabledHerePhysicalKeyboardPc")) : osk === "always" ? tr("settings.alwaysOpensTap") : tr("settings.neverOpened")}</small></div><MenuSelect className="setting-select" value={osk} onChange={chooseOsk} label={tr("settings.screenKeyboard")} options={[{ value: "auto", label: tr("common.automatic") }, { value: "always", label: tr("settings.always") }, { value: "never", label: tr("common.never") }]}/></article>
        <MobileApplicationSettings api={api} />
        {STORE_APP && <NativeAppSettings />}
        <article><span className="setting-symbol">⌁</span><div><strong>{tr("settings.privateConnection")}</strong><small>{window.isSecureContext ? tr("settings.httpsActiveNotificationsSupported") : tr("settings.opensHttpsVersionViaVpn")}</small></div><b className={window.isSecureContext ? "setting-ok" : "setting-warn"}>{window.isSecureContext ? tr("common.active") : tr("settings.required")}</b></article>
      </SettingsSection>
      {isAdmin && <SettingsSection id="administration" group={tr("common.access")} title={tr("common.administration")} description={tr("settings.accountsEnginesModulesOutsideAccess")}>
        <article><span className="setting-symbol"><SettingsIcon id="administration" /></span><div><strong>{tr("settings.administrationPanel")}</strong><small>{tr("settings.separatePageAdministratorsOnly")}</small></div><button type="button" className="ghost" onClick={() => onView("admin")}>{tr("common.open")}</button></article>
      </SettingsSection>}
      {!isAdmin && <SettingsSection id="plugins" group={tr("common.access")} title={tr("common.plugins")} description={tr("settings.pluginsInstalledInstanceRequestOnes")} plain><PluginCatalog api={api} /></SettingsSection>}
      <SettingsSection id="machine" group={tr("common.system")} title={tr("common.machine")} description={tr("settings.sleepPowerUseMicrophonePc")}>
        {power?.featureEnabled !== false && <article className="setting-select-row">
          <span className="setting-symbol"><AppIcon name="settings"/></span>
          <div>
            <strong>{tr("settings.lowPowerSleepMode")}</strong>
            <small>
              {power?.sleeping
                ? trCount(power.pausedContainers.length, "settings.asleepSinceDockerContainerFrozen", "settings.asleepSinceDockerContainersFrozen", new Date(power.sleepingSince).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))
                : power?.canSleep
                  ? tr("settings.normalNoAgentWorkingReady", power?.runningContainersCount || 0)
                  : trCount(power?.workingAgents?.length || 0, "settings.activeAgentWorking", "settings.activeAgentsWorking")}
            </small>
          </div>
          <button
            className={`ghost ${power?.sleeping ? "active" : ""}`}
            onClick={toggleSleep}
            disabled={powerBusy || (!power?.sleeping && !power?.canSleep)}
          >
            {powerBusy ? tr("common.working") : power?.sleeping ? tr("common.wakeUp") : tr("settings.sleepNow")}
          </button>
        </article>}
        {power?.featureEnabled !== false && <article><span className="setting-symbol"><AppIcon name="calendar"/></span><div><strong>{tr("settings.automaticNightSleep")}</strong><small>{tr("settings.pausesDockerContainersWhenNo", power?.schedule?.start || "00:00", power?.schedule?.end || "07:30")}</small></div><SettingSwitch checked={Boolean(power?.schedule?.enabled)} onChange={(on) => updatePowerSchedule({ enabled: on })} label={tr("settings.automaticNightSleep")} /></article>}
        <article><span className="setting-symbol"><AppIcon name="settings"/></span><div><strong>{tr("settings.micMode")}</strong><small>{voice?.installed === false ? tr("settings.voiceEnginesMissingRunScripts") : voice?.error ? voice.error : voice?.listening ? tr("settings.listeningSayNoyauOpenAgent") : tr("settings.offNothingCaptured")}</small></div><SettingSwitch checked={Boolean(voice?.listening)} onChange={(on) => onVoice(on)} disabled={voice?.installed === false} label={tr("settings.micMode")} /></article>
        {voice?.languages?.length > 1 && <article className="setting-select-row"><span className="setting-symbol"><AppIcon name="microphone"/></span><div><strong>{tr("settings.dictationLanguage")}</strong><small>{tr("settings.dictationLanguageHint")}</small></div><MenuSelect className="setting-select" value={dictationLanguage} onChange={(id) => { chooseDictationLanguage(id); setDictationLanguage(id); }} label={tr("settings.dictationLanguage")} options={[{ value: "", label: tr("settings.dictationLanguageAutomatic") }, ...LANGUAGE_OPTIONS.filter((option) => voice.languages.includes(option.value))]}/></article>}
        {isAdmin && <VoiceAssistantSetting api={api} />}
        <VoiceSpeakSetting />
        {isAdmin && <VoiceLogSetting api={api} />}
      </SettingsSection>
      <SettingsSection id="stockage" group={tr("common.system")} title={tr("common.storage")} description={isAdmin ? tr("settings.spaceUsedConversationsLogsTemporary") : tr("settings.spaceUsedArchivedConversationsAttachments")}>
        <StorageMaintenanceSettings api={api} isAdmin={isAdmin} />
      </SettingsSection>
      <SettingsSection id="apropos" phoneOnly title={tr("common.about")} value={runningVersion()} description={tr("settings.noyauVersionInterfaceUpdateSource")}>
        {aboutRows}
      </SettingsSection>
      </SettingsLayout>
      {clearModalOpen && (
        <ClearHistoryModal
          profile={activeProfile}
          onClose={() => setClearModalOpen(false)}
          onCleared={(res) => {
            setClearStatus(res.message || tr("settings.historiesCleared"));
            if (onRefresh) onRefresh();
          }}
        />
      )}
    </div>
  );
}
