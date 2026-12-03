// SPDX-License-Identifier: AGPL-3.0-only
import "./settings-view.css";
import React, { useState, useEffect } from "react";
import { friendlyError } from "../admin/friendly-error.js";
import { tr, trCount, currentLanguage, setLanguage, LOCALE } from "../i18n.js";
import { NativePushRow } from "./native-push-row.jsx";
import { AvatarFace, AvatarEditor } from "../user-avatar.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { BiometricSettings } from "../native-biometric.jsx";
import { isNative, openRetailer } from "../native-mobile.js";
import { demoRequested } from "../demo/demo-flags.js";
import { MySessions } from "../my-sessions.jsx";
import { PluginDeviceAccess } from "../plugin-device-access.jsx";
import { ExportAccount, DeleteAccount } from "../delete-account.jsx";
import { nativeDemoActive } from "../native-store.js";
import { Modal } from "../ui/modal.jsx";
import { useAllowedWidgets, setAllowedWidgets } from "../app-modules.js";
import { requestWeatherLocation } from "../weather-location.js";
import { AppIcon } from "../app-icon.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { useOnboarding, OnboardingChecklist, openHelp } from "../guide/help-center.jsx";
import { startTour } from "../guide/tour.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { primaryAssigneeId } from "../assignees.jsx";
import { announceSettingsSaved, SettingsLayout, SettingsSection, openAdminSection, SettingsIcon } from "../shell/settings-sections.jsx";
import { isInboxHidden, setInboxHidden } from "../command-palette.jsx";
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import AppearanceSettings from "../appearance-settings.jsx";
import { AlertSoundSettings } from "../alert-sound-settings.jsx";
import { SubscriptionsSettings } from "../subscriptions-settings.jsx";
import { EngineProvidersSettings } from "../engine-providers.jsx";
import { ClaudeAccountsSettings } from "../engine-controls.jsx";
import { MemberClaudeAccount } from "../claude-sign-in.jsx";
import { CodexAccountsSettings } from "../codex-accounts.jsx";
import { EngineAccountsSettings } from "../engine-accounts.jsx";
import { NativeSessionsImport } from "../native-sessions.jsx";
import { ThreadSettingsPanel } from "../threads/thread-settings.jsx";
import { STORE_APP } from "../native-app-store.js";
import { NOYAU_HOME_APP, NoyauHomeSettings } from "../noyau-home-finder.jsx";
import { openNoyauHome } from "../noyau-home-offer.js";
import { MobileApplicationSettings } from "../mobile-setup.jsx";
import { NativeAppSettings } from "../native-app-prompts.jsx";
import { PluginCatalog } from "../plugin-views.jsx";
import { StorageMaintenanceSettings } from "../storage-maintenance.jsx";
import { CONFIRM_KEY, LANGUAGE_OPTIONS, OSK_KEY, PHYSICAL_KEY, THEMES, api, applyTheme, getPasswordFeedback, oskMode, wantsOnScreenKeyboard } from "../main.jsx";

const AiWorkersSettings = React.lazy(() => import("../ai-workers-settings.jsx"));

const ApiAccessSettings = React.lazy(() => import("../api-access-settings.jsx"));

const GatewaySettings = React.lazy(() => import("../gateway-settings.jsx"));

const ConnectPhone = React.lazy(() => import("../connect-phone.jsx"));

const RunnersSettings = React.lazy(() => import("../runners-settings.jsx"));

const GitAccountsSettings = React.lazy(() => import("../git-accounts.jsx"));

const AutomationsSettings = React.lazy(() => import("../automations-settings.jsx"));

// theme : thème choisi par le profil ; appearance (src/appearance.js) peut afficher le clair quand l'appareil l'est.
const THEME_CHOICES = Object.entries(THEMES).map(([id, item]) => ({ id, label: item.label }));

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

export function SettingsView({ projects = [], sessions = [], permission, notificationInfo, nativePush = null, onNotifications, onRefresh, onView, profiles, profileId, onProfilesChanged, voice, onVoice, muted, onMuted, onUsage, onAccountDeleted }) {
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
        {nativePush ? <NativePushRow push={nativePush} info={notificationInfo} permission={permission} label={notificationLabel} onNotifications={onNotifications} />
          : <article><span className="setting-symbol">◉</span><div><strong>{tr("Notifications agents")}</strong><small>{notificationInfo || (permission === "local" ? tr("Alertes locales quand l'app fonctionne ; alertes en arrière-plan indisponibles sans configuration serveur.") : tr("Fin réponse, attente validation, migration terminée."))}</small></div><button className={`ghost ${permission === "active" ? "active" : ""}`} onClick={onNotifications}>{notificationLabel}</button></article>}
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
