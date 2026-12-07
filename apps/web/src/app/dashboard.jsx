// SPDX-License-Identifier: AGPL-3.0-only
import { QuotaBoard, useCodexAccountRows } from "../quota-board.jsx";
import { SignInModal } from "../sign-in-modal.jsx";
import { freshClaudeLimitResets, claudeAccountView, visibleClaudeAccounts, sameClaudeAccountAs } from "../claude-account-view.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { openSettingsSection } from "../shell/settings-sections.jsx";
import { MobileDashboard } from "../mobile-dashboard.jsx";
import { HOME_ENGINES } from "../mobile/home-logic.js";
import { QuotaStatsDialog } from "../quota-stats.jsx";
import { UsageDialog } from "../usage.jsx";
import { AppIcon } from "../app-icon.jsx";
import { EngineLogo } from "../engine-logo.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { silentWeatherPosition } from "../weather-location.js";
import { isNative } from "../native-mobile.js";
import { demoRequested } from "../demo/demo-flags.js";
import { tr, trPlural, LOCALE, trCount } from "../i18n.js";
import { lazyList } from "../lazy-mount.jsx";
import { useBackLayer } from "../mobile/use-back-layer.js";
import { engineOffered } from "./engines.js";
import { cachedView, storeView } from "./view-cache.js";
import { profileCacheKey } from "./profile.js";
import { api } from "./api.js";
import { AgentIcon, ProjectIcon } from "./project-icons.jsx";
import { DashboardAgentCard, AgentArchives } from "./dashboard-cards.jsx";
import { formatReset, resetShort, resetCountdown } from "./quotas.js";
import { AGENT_SORT_TOOLTIPS } from "./agent-list.jsx";
import { ResourcesPanel } from "./resources-panel.jsx";

function weatherLabel(code) {
  if (code === 0) return tr("app.clearWeather");
  if ([1, 2].includes(code)) return tr("app.partlyCloudy");
  if (code === 3) return tr("app.overcast");
  if ([45, 48].includes(code)) return tr("app.fog");
  if (code >= 51 && code <= 57) return tr("app.drizzle");
  if (code >= 61 && code <= 67) return tr("app.rain");
  if (code >= 71 && code <= 77) return tr("app.snow");
  if (code >= 80 && code <= 82) return tr("app.showers");
  if (code >= 85 && code <= 86) return tr("app.snow");
  if (code >= 95) return tr("app.thunderstorm");
  return tr("common.variable");
}

export function Dashboard({ primaryProfile = false, sessions, projects, onProject, onView, profileName, quotas, onSessionsChanged, onOpen, onNew, onCreate, onEdit, onFavorite, onArchive, onProjects, onRefreshQuotas, voice, onVoice, muted, onMuted, power, onTogglePower, powerBusy, sortMode = "recent", onSetSortMode, profileId, usageRequest = 0, onUsageHandled, widgets = {}, assistants = null, onLaunched }) {
  const [refreshingQuotas, setRefreshingQuotas] = useState(false);
  const [quotaStatsOpen, setQuotaStatsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(() => new URLSearchParams(window.location.search).has("usage"));
  useEffect(() => { if (!usageRequest) return; setUsageOpen(true); onUsageHandled?.(); }, [usageRequest, onUsageHandled]);
  // Phone back (gesture, Android button) closes the usage window first: opened from Espace, Espace shows again.
  useBackLayer(usageOpen, () => setUsageOpen(false));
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
  const claudeRows = claudeAccounts.map((account, index) => ({ ...account, ...claudeAccountView(account), sameAs: sameClaudeAccountAs(claudeAccounts, account), label: `Claude ${index + 1} · ${account.id === "primary" ? tr("common.primary") : account.name}` }));
  // A single Claude account: the main account's plan, otherwise the one from the quota reading (member profiles).
  const claudePlan = (claudeRows[0]?.connected ? claudeRows[0].plan : null) || quotas.claude?.plan || null;
  const singleLimitResets = claudeRows.length ? claudeRows[0].limitResets : freshClaudeLimitResets(quotas.claude);
  const claudeNotice = (kind) => ({ checking: tr("app.checkingAccount"), disconnected: tr("common.signPending"), identityUnknown: tr("app.identityCouldNotVerified"), router: tr("app.apiProviderQuotaNotTracked"), duplicate: tr("common.reconnectionRequired"), unavailable: tr("app.quotaUnavailableOutdated"), resetPending: tr("app.resetNeedsVerification"), tokenExpired: tr("common.tokenExpired") })[kind] || "";
  const claudeWindows = claudeRows.length ? (claudeRows[0]?.windows || []) : [
    quotas.claude?.fiveHour && { label: "5 h", ...quotas.claude.fiveHour },
    quotas.claude?.sevenDay && { label: "7 j", ...quotas.claude.sevenDay },
  ].filter(Boolean);

  // Codex accounts: main profile route; a member got a 403 every minute.
  const codexAccountRows = useCodexAccountRows(api, primaryProfile);
  // Only the owner of the instance's Codex account can spend its free resets.
  const codexResets = primaryProfile ? quotas.codex?.limitResets || null : null;
  const afterReset = () => onRefreshQuotas?.().catch(() => {});
  // Engine missing on this machine: no empty quota row. Unknown list (startup): show everything.
  const installedEngine = (provider) => !assistants || assistants[provider] !== false;
  const [reconnecting, setReconnecting] = useState(null);
  const RECONNECT_NOTICES = new Set(["tokenExpired", "duplicate", "disconnected"]);
  const quotaRows = [
    { key: "codex", provider: "codex", name: codexAccountRows.length ? tr("app.codexMain") : tr("common.codex"), plan: quotas.codex?.plan, limitResets: codexResets, onResetUsed: afterReset, windows: codexWindows },
    ...codexAccountRows.filter((account) => account.connected !== false).map((account) => ({ key: `codex-${account.id}`, provider: "codex", name: `Codex · ${account.name}`, plan: account.plan, windows: account.quota || [], empty: account.quota ? "" : tr("app.reading") })),
    ...(multiClaude
      ? claudeRows.map((account) => ({ key: `claude-${account.id}`, provider: "claude", name: account.label, plan: account.plan, limitResets: account.limitResets, windows: account.windows || [], notice: account.notice ? claudeNotice(account.notice) : "", action: RECONNECT_NOTICES.has(account.notice) ? { label: tr("common.reconnect"), onClick: () => setReconnecting(account) } : null }))
      : [{ key: "claude", provider: "claude", name: tr("common.claude"), plan: claudePlan, limitResets: singleLimitResets, windows: claudeWindows, empty: quotas.claude?.status === "loggedOut" ? tr("app.signedOutReconnectClaude") : tr("common.unknownReset") }]),
    { key: "antigravity", provider: "antigravity", name: tr("common.antigravity"), plan: quotas.antigravity?.plan, windows: antigravityWindows },
  ].filter((row) => installedEngine(row.provider)).map((row) => ({ ...row, empty: row.empty || tr("common.noReadingYet"), emptyHint: tr("common.readingAppearsOnceAgentEngine") }));
  const quotaList = [{name:tr("common.codex"),provider:"codex",plan:quotas.codex?.plan,limitResets:codexResets,onResetUsed:afterReset,windows:codexWindows},{name:tr("common.antigravity"),provider:"antigravity",plan:quotas.antigravity?.plan,windows:antigravityWindows},...(multiClaude ? claudeRows.map((account) => ({ name: account.label, provider: "claude", plan: account.plan, limitResets: account.limitResets, windows: account.windows, notice: claudeNotice(account.notice), reconnect: RECONNECT_NOTICES.has(account.notice), onReconnect: () => setReconnecting(account), account })) : [{name:tr("common.claude"),provider:"claude",plan:claudePlan,limitResets:singleLimitResets,windows:claudeWindows}])].filter((quota) => installedEngine(quota.provider));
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
        const projectObj = projects.find((p) => p.id === pId) || session.project || { id: pId, name: session.project?.name || tr("common.project") };
        group = {
          projectId: pId,
          project: projectObj,
          name: projectObj.name || session.project?.name || tr("common.project"),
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
        name: tr("common.noProject"),
        sessions: noProjectSessions,
        hasWorking: noProjectSessions.some((s) => s.agentStatus?.state === "working"),
      });
    }
    return list;
  }, [sessions, projects, sortMode]);
  useEffect(() => {
    // Weather off: no position requested, no call to Open-Meteo.
    if (!widgets.weather) return undefined;
    let disposed = false;
    const apply = (next) => {
      if (disposed || !next || !Number.isFinite(Number(next.temperature))) return;
      setWeather(next);
      try { localStorage.setItem("noyau-weather", JSON.stringify(next)); } catch { /* cache optional */ }
    };
    // iOS refuses geolocation outside trusted HTTPS: still request the weather,
    // the server answers with the last known position.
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
  const greeting = now.getHours() < 12 ? tr("app.goodMorning") : now.getHours() < 18 ? tr("app.goodAfternoon") : tr("app.goodEvening");
  const DesktopHeading = isNarrowDashboard ? "h2" : "h1";
  return (
    <div className="page dashboard">
      {quotaStatsOpen && <QuotaStatsDialog api={api} onClose={() => setQuotaStatsOpen(false)}/>}
      {usageOpen && <UsageDialog api={api} quotas={quotaList} onClose={() => setUsageOpen(false)} onByAgent={() => { setUsageOpen(false); setQuotaStatsOpen(true); }}/>}
      {reconnecting && <SignInModal api={api} engine="claude" account={reconnecting.id === "primary" ? "main" : reconnecting.id} name={reconnecting.label} onClose={() => setReconnecting(null)} onConnected={() => { void api("/api/quotas/refresh", { method: "POST" }).catch(() => {}).finally(() => { onRefreshQuotas?.().catch(() => {}); window.dispatchEvent(new Event("noyau:claude-accounts-changed")); }); }} />}
      {isNarrowDashboard && <MobileDashboard api={api} onConnectEngine={connectEngine} onQuotaStats={() => setQuotaStatsOpen(true)} onUsage={() => setUsageOpen(true)} sessions={sessions} projects={projects} greeting={greeting} profileName={profileName} onOpenAgent={onOpen} onOpenProject={onProject} onView={onView} onNew={onNew} onCreate={onCreate} agentIcon={(session) => <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />} projectIcon={(project) => <ProjectIcon project={project} small />} hardware={widgets.sensors ? hardware : null} weather={widgets.weather ? weather : null} widgets={widgets} power={power} powerBusy={powerBusy} onTogglePower={onTogglePower} voice={voice} onVoice={onVoice} quotas={quotaList} onRefreshQuotas={() => onRefreshQuotas().catch((error) => noyauAlert(error.message))} engines={HOME_ENGINES.filter((id) => engineOffered(assistants, id))} onLaunched={onLaunched} resources={() => <>{widgets.resources && <ResourcesPanel onOpen={onOpen} onSessionsChanged={onSessionsChanged}/>}<AgentArchives onOpen={onOpen}/></>} />}
      <div className="dashboard-desktop-details">
      <section className="hero-row">
        <div>
          <p className="eyebrow">{weekday}{" "}{tr("app.commandCenter")}</p>
          <div className="hero-title">
            <DesktopHeading>{greeting}</DesktopHeading>
            {isNative && (widgets.weather || widgets.sensors) && <div className="native-dashboard-sensors">{widgets.weather && <span className={`weather-inline ${weather?.isDay ? "day" : "night"}`}><i /><b>{weather ? `${Math.round(weather.temperature)}°` : "—"}</b><span>{weather ? weatherLabel(weather.code) : tr("common.weather")}</span></span>}{widgets.sensors && <span className={`hardware-inline ${hardware?.state || "normal"}`}><i className="hardware-pulse-dot" /><b>{hardware?.cpuTemp != null ? `${hardware.cpuTemp}°` : "—"}</b><span>{tr("app.cpu")}</span></span>}</div>}
            {!isNative && widgets.weather && weather && <span className={`weather-inline ${weather.isDay ? "day" : "night"}`} title={`Ressenti ${Math.round(weather.apparentTemperature)}°C`}><i /><b>{Math.round(weather.temperature)}°</b><span>{weatherLabel(weather.code)}</span><small>{tr("app.openMeteo")}</small></span>}
            {!isNative && widgets.sensors && hardware?.cpuTemp != null && (
              <span
                className={`hardware-inline ${hardware.state || "normal"}`}
                title={tr("app.cpuCCaseCFan", tr(hardware.alertLabel || "PC monitoring"), hardware.cpuTemp || "—", hardware.skinTemp || "—", hardware.fanRpm ? `${hardware.fanRpm} RPM` : tr("app.idleInactive"))}
              >
                <i className="hardware-pulse-dot" />
                <b>{hardware.cpuTemp !== null && hardware.cpuTemp !== undefined ? `${hardware.cpuTemp}°` : "—"}</b>
                <span>{tr("app.cpu")}</span>
                {hardware.skinTemp !== null && hardware.skinTemp !== undefined && (
                  <>
                    <small className="hw-sep">·</small>
                    <b>{hardware.skinTemp}°</b>
                    <span>{tr("app.shell")}</span>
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
          <div className="system-state__row" title={tr("app.localConnectionEncryptableOverVpn")}><i /><span><strong>{tr("app.allSystemsNormal")}</strong><small>{tr("app.reachableDevices")}</small></span></div>
          <div className="system-controls">
            {onTogglePower && (
              <button
                type="button"
                className={`system-power__toggle ${power?.sleeping ? "sleeping" : ""}`}
                onClick={onTogglePower}
                disabled={powerBusy}
                aria-pressed={Boolean(power?.sleeping)}
                title={power?.sleeping ? tr("app.lowPowerModeDockerContainers") : tr("app.enterLowPowerSleepPause")}
              >
                <span className="system-power__icon" aria-hidden="true"><AppIcon name={power?.sleeping ? "sun" : "moon"}/></span>
                <span>
                  <strong>{powerBusy ? tr("common.working") : power?.sleeping ? tr("common.wakeUp") : tr("common.ecoSleep")}</strong>
                  <small>
                    {power?.sleeping
                      ? trCount(power?.pausedContainers?.length || 0, "app.containerFrozen", "app.containersFrozen")
                      : tr("app.dockerPaused0Cpu")}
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
                title={voice?.installed === false ? tr("app.voiceEnginesMissingScriptsVoice") : voice?.listening ? tr("common.muteMic") : tr("common.enableMic")}
              >
                <span className="system-voice__dot" aria-hidden="true" />
                <span>
                  <strong>{voice?.listening ? tr("app.mic") : tr("app.micOff")}</strong>
                  <small>
                    {voice?.error ? voice.error
                      : voice?.installed === false ? tr("app.voiceNotInstalled")
                      : voice?.lastHeard ? `« ${voice.lastHeard.text} »`
                      : voice?.listening ? tr("app.sayNoyau") : tr("app.voiceControl")}
                  </small>
                </span>
              </button>
              <button
                className={`system-voice__mute ${muted ? "muted" : ""}`}
                onClick={() => onMuted(!muted)}
                title={muted ? tr("app.unmuteSounds") : tr("app.muteSounds")}
                aria-label={muted ? tr("app.unmuteSounds") : tr("app.muteSounds")}
              ><AppIcon name="volume" size={17}/>{muted && <span className="sr-only">{tr("app.soundsMuted")}</span>}</button>
            </div>
          </div>
        </div>
      </section>

      <section className="metrics">
        <article className="active-agents-metric"><span className="metric-symbol green">◎</span><div className="active-agents-content"><small>{tr("app.activeAgents")}</small><div className="active-agents-data"><div className="active-total-block"><strong className="active-total">{sessions.length}</strong><em>{tr("common.online")}</em></div><div className="agent-breakdown"><span><b>{codexCount}</b><em><EngineLogo id="codex" size={13}/>{tr("common.codex")}</em></span><span><b>{claudeCount}</b><em><EngineLogo id="claude" size={13}/>{tr("common.claude")}</em></span>{antigravityCount > 0 && <span><b>{antigravityCount}</b><em><EngineLogo id="antigravity" size={13}/>{tr("common.antigravity")}</em></span>}<span><b>{shellCount}</b><em>{tr("common.terminal")}</em></span></div></div><p className="active-agents-footer"><span>{linkedProjects} {trPlural(linkedProjects, "app.project", "app.projects")}{" "}{trPlural(linkedProjects, "app.linked", "app.linkedPlural")}</span><span>{favoriteCount} {trPlural(favoriteCount, "app.favorite", "app.favorites")}</span></p></div></article>
        <article className="quota-metric" data-tour="quotas"><span className="metric-symbol blue">↗</span><div><small className="quota-title">{tr("app.aiQuotas")}<button className={refreshingQuotas ? "quota-refresh updating" : "quota-refresh"} onClick={async () => { setRefreshingQuotas(true); setQuotaRefreshState(tr("common.refreshing")); try { const result = await onRefreshQuotas(); const failed = Object.entries(result?.refreshed || {}).filter(([, state]) => !state.ok).map(([provider]) => provider); setQuotaRefreshState(failed.length ? tr("app.failed", failed.join(", ")) : tr("app.refreshed", new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit" }))); } catch (error) { setQuotaRefreshState(error.message || tr("app.refreshFailed")); } finally { setRefreshingQuotas(false); } }} disabled={refreshingQuotas} aria-label={tr("app.refreshQuotas")} title={tr("app.refreshQuotas")}><span aria-hidden="true">↻</span></button><button type="button" className="quota-refresh quota-info" onClick={() => setQuotaStatsOpen(true)} aria-label={tr("common.seeDetailedStats")} title={tr("common.seeDetailedStats")}><span aria-hidden="true">i</span></button><button type="button" className="quota-refresh quota-info" onClick={() => setUsageOpen(true)} aria-label={tr("common.usageCosts")} title={tr("common.usageCosts")}><span aria-hidden="true">$</span></button><em className="quota-refresh-state">{quotaRefreshState}</em></small>{quotaRows.length ? <QuotaBoard rows={quotaRows} onOpen={() => setQuotaStatsOpen(true)} reset={(item, row) => ({ label: row.provider === "claude" && multiClaude && item.remainingPercent === 0 && Date.parse(item.resetsAt || "") <= Date.now() ? tr("common.checkReset") : resetShort(item.resetsAt), title: `${formatReset(item.resetsAt)} · ${resetCountdown(item.resetsAt)}` })} /> : <div className="quota-board-none"><span>{tr("common.noEngineConnectedYet")}</span><button type="button" onClick={connectEngine}>{tr("common.connectEngine")}</button></div>}</div></article>
      </section>

      {widgets.resources && <ResourcesPanel onOpen={onOpen} onSessionsChanged={onSessionsChanged} />}

      <section className="panel agents-panel">
        <div className="panel-head">
          <div>
            <h3>{tr("common.activeAgents")}</h3>
            <p title={tr("app.tmuxSessionsPc")}>{tr("app.agentsMachine")}</p>
          </div>
          <div className="panel-head-actions">
            <button type="button" className="ghost agents-missions-link" onClick={() => onView("missions")}><AppIcon name="robot" size={14} />{tr("missions.title")}</button>
            {onSetSortMode && (
              <div className="agent-sort-switcher" role="group" aria-label={tr("app.agentSortMode")}>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "recent" ? "active" : ""}`}
                  onClick={() => onSetSortMode("recent")}
                  title={AGENT_SORT_TOOLTIPS.recent || tr("app.mostRecentlyUsed")}
                >
                  {tr("common.recent")}
                </button>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "alpha" ? "active" : ""}`}
                  onClick={() => onSetSortMode("alpha")}
                  title={AGENT_SORT_TOOLTIPS.alpha || tr("app.alphabeticalZ")}
                >
                  A-Z
                </button>
                <button
                  type="button"
                  className={`agent-sort-btn ${sortMode === "project" ? "active" : ""}`}
                  onClick={() => onSetSortMode("project")}
                  title={AGENT_SORT_TOOLTIPS.project || tr("app.projectAccordions")}
                >
                  {tr("app.perProject")}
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
                      <span className="agent-group-badge working" title={tr("app.agentCurrentlyWorking")}>
                        <i className="agent-state-dot working" />{" "}{tr("common.progress")}
                      </span>
                    )}
                    <small className="agent-group-count">
                      {group.sessions.length} {trPlural(group.sessions.length, "common.agent2", "common.agents2")}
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
              <strong>{tr("common.newAgent")}</strong>
              <small>{tr("app.codexClaudeTerminal")}</small>
            </button>
          )}
        </div>
        <AgentArchives onOpen={onOpen} />
      </section>

      <section className="panel project-preview">
        <div className="panel-head"><div><h3>{tr("common.projects")}</h3><p>{tr("app.agentsGroupedWork")}</p></div><button className="ghost" onClick={onProjects}>{tr("common.manage")}</button></div>
        <div className="project-preview-grid">
          {projects.slice(0, 4).map((project) => {
            const count = sessions.filter((session) => session.projectId === project.id).length;
            return <button key={project.id} onClick={onProjects}><ProjectIcon project={project} small /><span><strong>{project.name}</strong><small>{count} {trPlural(count, "common.agent2", "common.agents2")} {trPlural(count, "app.active", "app.activePlural")}</small></span><b>›</b></button>;
          })}
          {!projects.length && <button className="empty-project" onClick={onProjects}><span>＋</span><strong>{tr("common.createFirstProject")}</strong></button>}
        </div>
      </section>

      </div>
    </div>
  );
}
