// SPDX-License-Identifier: AGPL-3.0-only
import { openRemoteControl } from "../remote-control/open.js";
import { refreshPluginUpdates, refreshUpdateAvailability, setPluginUpdateCount, setUpdateAvailability, useUpdateAvailability } from "../admin/update-store.js";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import { AppIcon } from "../app-icon.jsx";
import { AvatarFace } from "../user-avatar.jsx";
import { useEffect, useRef, useState } from "react";
import { ShellSidebar } from "../shell/sidebar.jsx";
import { useSidebarStatus } from "../shell/use-sidebar-status.jsx";
import { TopBar } from "../shell/top-bar.jsx";
import { PageHead } from "../shell/page-head.jsx";
import { openSettingsSection, openAdminSection } from "../shell/settings-sections.jsx";
import { NewMenuButton } from "../new-menu.jsx";
import { Mark } from "../noyau-mark.jsx";
import { NotificationBell } from "../notification-center.jsx";
import { UsageRings } from "../usage-rings.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { useDismiss } from "../use-dismiss.js";
import { isNative, nativeNetworkStatus } from "../native-mobile.js";
import { networkLabel } from "../native-connection.js";
import { SyncStatus } from "../offline/sync-status.jsx";
import { tr, LOCALE } from "../i18n.js";
import { PhoneViewBar } from "../mobile/view-bar.jsx";
import { usePhone } from "../use-phone.js";
import { TOUCH_MODE } from "./preferences.js";
import { assistantMeta } from "./engines.js";
import { profileCacheKey, isAdminProfile } from "./profile.js";
import { api } from "./api.js";
import { AgentIcon, ProjectIcon } from "./project-icons.jsx";
import { AgentArchives } from "./dashboard-cards.jsx";
import { AGENT_SORT_TOOLTIPS, renderTeamGroups } from "./agent-list.jsx";

// "New version" badge: read for an admin only, never for a member.
export function UpdateAvailabilityWatch({ admin, profileId }) {
  useEffect(() => {
    if (!admin) { setUpdateAvailability(null); setPluginUpdateCount(0); return undefined; }
    const refresh = () => { void refreshUpdateAvailability(api); void refreshPluginUpdates(api); };
    refresh();
    const timer = setInterval(refresh, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [admin, profileId]);
  return null;
}

function AdminMenuEntry({ onClick }) {
  const update = useUpdateAvailability();
  const hasUpdate = update.available || update.plugins > 0;
  return <button type="button" className={hasUpdate ? "has-update-pin" : undefined} onClick={onClick} aria-label={update.available ? tr("common.administrationNoyauAvailable", update.version) : hasUpdate ? tr("common.administrationPluginUpdates") : undefined}>
    {tr("common.administration")}{hasUpdate && <i className="ny-update-pin" aria-hidden="true" />}
  </button>;
}

// Devices (connect a phone, signed-in devices) live in My account: scroll to them once the section has rendered.
function revealAccountDevices() {
  let tries = 0;
  const tick = () => {
    const node = document.querySelector('#reglages-compte [data-testid="connect-phone"], #reglages-compte .nymy-head, .ny-m-settings-page[data-section="compte"] .nymy-head');
    if (node) node.scrollIntoView({ block: "start" }); else if (++tries < 30) setTimeout(tick, 100);
  };
  setTimeout(tick, 50);
}

function AccountMenu({ profile, onView, onLogout, isCalm = false }) {
  const update = useUpdateAvailability();
  // Calm sidebar: no Administration button at the bottom, so the account button carries its mark.
  const updateLabel = !isCalm || !isAdminProfile(profile) ? "" : update.available ? tr("common.administrationNoyauAvailable", update.version) : update.plugins > 0 ? tr("common.administrationPluginUpdates") : "";
  const [open, setOpen] = useState(false);
  const label = profile?.name || tr("common.myAccount");
  const ref = useRef(null);
  useDismiss(open, () => setOpen(false), ref);
  const go = (view, section) => { setOpen(false); if (section) (view === "admin" ? openAdminSection : openSettingsSection)(section); onView(view); };
  return (
    <div className="profile-switcher" ref={ref}>
      {open && (
        <>
          <button className="profile-menu-backdrop" onClick={() => setOpen(false)} aria-label={tr("app.closeAccountMenu")} />
          <nav className="profile-menu" aria-label={tr("common.myAccount")}>
            <div className="profile-menu-who"><span><AvatarFace url={profile?.avatarUrl} name={label} size={64} /></span><strong>{label}<small>{isAdminProfile(profile) ? tr("common.administrator") : tr("common.user")}</small></strong></div>
            <button type="button" onClick={() => go("settings", "compte")}>{tr("common.myAccount")}</button>
            <button type="button" onClick={() => { go("settings", "compte"); revealAccountDevices(); }}>{tr("shell.devices")}</button>
            <button type="button" onClick={() => go("settings", "general")}>{tr("common.settings")}</button>
            {isAdminProfile(profile) && <AdminMenuEntry onClick={() => go("admin")} />}
            {isCalm && profile?.primary && <button type="button" onClick={() => { setOpen(false); openRemoteControl(); }}>{tr("remoteControl.title")}</button>}
            <button type="button" className="profile-logout" onClick={() => { setOpen(false); onLogout(); }}>{tr("common.signOut")}</button>
          </nav>
        </>
      )}
      <button className="profile-chip" onClick={() => setOpen((value) => !value)} aria-label={[tr("app.sAccount", label), updateLabel].filter(Boolean).join(", ")} title={updateLabel || undefined} aria-expanded={open}>
        <span><AvatarFace url={profile?.avatarUrl} name={label} size={64} /></span>
        <strong>{label}</strong>
        {updateLabel && <b className="ny-unread-dot" aria-hidden="true" />}
        <i aria-hidden="true"><AppIcon name={open ? "chevron-up" : "chevron-down"} size={16} /></i>
      </button>
    </div>
  );
}

export function Sidebar({ missionQuestions = 0, playbookLeft = 0, sessions, projects = [], activeId, view, onOpen, onView, onOpenMap, onNew, onLogout, open, onClose, profiles, profileId, todoUnread = 0, shareCount = 0, sortMode = "recent", onCycleSort, lastInteractedMap = {}, folded = false, onToggleFold }) {
  const isCalm = !usePhone() && !TOUCH_MODE;
  const { askedId, status, askCard, gauge } = useSidebarStatus(api, sessions, activeId, (id) => { onOpen(id); onClose?.(); });
  return <ShellSidebar missionQuestions={missionQuestions} askedId={askedId} playbookLeft={playbookLeft} folded={folded} onToggleFold={onToggleFold} sessions={sessions} projects={projects} activeId={activeId} view={view} onOpen={onOpen} onView={onView} onOpenMap={onOpenMap} onNew={onNew} open={open} onClose={onClose} storageKey={profileCacheKey("agents-collapsed-projects")} todoUnread={todoUnread} shareCount={shareCount} profileCount={Array.isArray(profiles) ? profiles.length : 1} sortMode={sortMode} onCycleSort={onCycleSort} sortLabel={AGENT_SORT_TOOLTIPS[sortMode] || tr("common.sortAgents")} lastInteractedMap={lastInteractedMap}
    brand={<Mark />} isAdmin={isAdminProfile(profiles.find((item) => item.id === profileId))} isOwner={Boolean(profiles.find((item) => item.id === profileId)?.primary)} profileSlot={<AccountMenu profile={profiles.find((item) => item.id === profileId)} onView={(next) => { onView(next); onClose?.(); }} onLogout={onLogout} isCalm={isCalm} />} isCalm={isCalm} favoritesKey={profileCacheKey("sidebar-favorites")} askCard={askCard} renderArchives={isCalm ? (close) => <AgentArchives flat onOpen={(id) => { close(); onOpen(id); onClose?.(); }} /> : null} statusSlot={isCalm ? gauge : status} footerSlot={isCalm ? null : <AgentArchives onOpen={(id) => { onOpen(id); onClose(); }} compact />}
    renderAgentIcon={(session) => <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />} renderProjectIcon={(project) => <ProjectIcon project={project} small />} renderTeamGroups={renderTeamGroups} agentLabel={(session) => assistantMeta[session.assistant]?.label || session.assistant || ""} />;
}

// pageHead: a main page; the title moves from the top bar to the page header under it (one title per page).
// ownTitle: the view shows its own title (Settings, Administration); the top bar does not repeat it.
export function Header({ title, subtitle, onMenu, actionLabel = tr("common.newAgent"), onAction, onCreate, onBack, backLabel, phoneBar = true, pageHead = false, phoneDescription = true, ownTitle = false }) {
  const [network, setNetwork] = useState(null);
  useEffect(() => { if (!isNative) return; let disposed = false; const update = () => nativeNetworkStatus().then((value) => { if (!disposed) setNetwork(value); }).catch(() => {}); update(); window.addEventListener("noyau:network-return", update); return () => { disposed = true; window.removeEventListener("noyau:network-return", update); }; }, []);
  return <>{phoneBar && <PhoneViewBar title={title} onBack={onBack} backLabel={backLabel} />}<TopBar title={pageHead || ownTitle ? null : title} subtitle={ownTitle ? null : subtitle} note={isNative && network ? `${tr(networkLabel(network))} ${tr("app.vpnCantVerified")}` : null} onMenu={onMenu} actionLabel={actionLabel} onAction={onAction} actionSlot={onCreate ? <NewMenuButton onSelect={onCreate} /> : null} onBack={onBack} backLabel={backLabel} inboxSlot={<><SyncStatus /><UsageRings api={api} /><NotificationBell api={api} /></>} />{pageHead && <PageHead title={title} description={subtitle} desktopOnly={!phoneBar} phoneDescription={phoneDescription} />}{phoneBar && <ScreenPillSlot />}</>;
}

// Native fullscreen: available on the PC (Firefox, Chrome), missing on iOS where the API does not exist.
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
      noyauAlert(tr("app.fullscreenDenied", error.message));
    }
  };
  return (
    <button className={`fullscreen-toggle ${className}`} onClick={toggle} title={full ? tr("app.exitFullscreenF11") : tr("app.enterFullscreenF11")} aria-label={full ? tr("common.exitFullscreen") : tr("app.enterFullscreen")}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {full
          ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
          : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
      </svg>
    </button>
  );
}

export function TouchSystemBar({ sessions, onHome, onNew }) {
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
      <button className="touch-system-home" onClick={onHome}><Mark /><span><strong>{tr("app.noyau")}</strong><small>{tr("app.deskOs")}</small></span></button>
      <div className="touch-system-stats">
        <span><i className="available" /><b>{sessions.length}</b> {tr("common.agents2")}</span>
        <span><i className="working" /><b>{working}</b> {tr("cockpit.working")}</span>
        <span><i className="waiting" /><b>{waiting}</b> {tr("app.waiting")}</span>
        <span><i className={online ? "available" : "offline"} />{online ? tr("app.localPc") : tr("common.offline")}</span>
      </div>
      <button className="touch-system-new" onClick={onNew}>{tr("app.agent")}</button>
      <FullscreenToggle className="touch-system-fullscreen" />
      <button className="touch-system-sleep" onClick={sleepDisplay} disabled={sleeping} title={tr("app.turnScreenOffUntilNext")}>{tr("app.screen")}</button>
      <time dateTime={now.toISOString()}><strong>{time}</strong><small>{date}</small></time>
    </header>
  );
}
