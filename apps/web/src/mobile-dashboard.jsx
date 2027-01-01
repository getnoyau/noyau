// SPDX-License-Identifier: AGPL-3.0-only
import { LimitResetChip } from "./limit-reset-chip.jsx";
import { ScreenPillSlot } from "./screen-control/pill-slot.jsx";
import React, { useEffect, useState } from "react";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { AppIcon } from "./app-icon.jsx";
import { quotaTone } from "./quota-tone.js";
import { quotaResetShort, quotaWindowLabel } from "./mobile/quota-format.js";
import { LOCALE, currentLanguage, tr, trCount, trKey } from "./i18n.js";
import { SyncStatus } from "./offline/sync-status.jsx";
import { NotificationBell } from "./notification-center.jsx";
import { UsageRings } from "./usage-rings.jsx";
import { PlanBadge } from "./plan-badge.jsx";
import { NyMark, SpaceGlyph } from "./mobile/space-screen.jsx";
import { HomeComposer } from "./mobile/home-composer.jsx";
import { homeCounts, homeSplit, homeState } from "./mobile/home-logic.js";
import { HomeProjects } from "./mobile/home-projects.jsx";
import "./mobile/home.css";

const STATE_LABEL = { waiting: trKey("native.waiting"), limited: trKey("api.limitReached"), error: trKey("toast.error") };
const UNITS = () => ({ now: tr("common.now"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") });
const focusComposer = () => setTimeout(() => document.querySelector('form[data-tour="composer"] textarea')?.focus(), 450);

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  return now;
}

// An agent that waits for an answer: the card opens it, the button answers right away.
function AskingCard({ session, project, agentIcon, projectIcon, onOpen }) {
  const state = homeState(session);
  return <article className="ny-home-card waiting" data-state={state}>
    <button type="button" className="ny-home-card-main" onClick={() => onOpen(session.id)}>
      <span className="ny-home-card-icon">{agentIcon ? agentIcon(session) : projectIcon?.(project)}</span>
      <strong className="ny-home-card-title">{session.name}</strong>
      <span className="ny-home-card-meta"><i className="ny-home-dot" aria-hidden="true" /><span>{[tr(STATE_LABEL[state] || trKey("native.waiting")), project?.name].filter(Boolean).join(" · ")}</span></span>
    </button>
    <span className="ny-home-card-actions"><button type="button" className="ny-home-card-reply" onClick={() => { onOpen(session.id); focusComposer(); }}>{tr("common.reply")}</button></span>
  </article>;
}

// A used-up quota can stop twenty agents at once: a few cards, the rest on request, so the projects stay on the screen.
const ASKING_SHOWN = 4;
function AskingAgents({ sessions, projects, agentIcon, projectIcon, onOpen }) {
  const [isOpen, setIsOpen] = useState(false);
  const hidden = sessions.length - ASKING_SHOWN;
  return <section className="ny-home-section" aria-label={tr("shell.forYou")}>
    <div className="mobile-home-agents ny-home-agents">
      {(isOpen ? sessions : sessions.slice(0, ASKING_SHOWN)).map((session) => <AskingCard key={session.id} session={session} project={projects.find((item) => item.id === session.projectId)} agentIcon={agentIcon} projectIcon={projectIcon} onOpen={onOpen} />)}
      {hidden > 0 && <button type="button" className="ny-home-others" aria-expanded={isOpen} onClick={() => setIsOpen((value) => !value)}>{isOpen ? tr("nav.showLess") : trCount(hidden, "shell.otherOne", "shell.others")}</button>}
    </div>
  </section>;
}

export function MobileDashboard({ onConnectEngine, onView, sessions, projects, greeting, profileName, onOpenAgent, onNew, onCreate, projectIcon, agentIcon, hardware, weather, power, powerBusy, onTogglePower, quotas, onRefreshQuotas, onQuotaStats, onUsage, voice, onVoice, resources = null, archives, api, engines, onLaunched, widgets = { weather: true, sensors: true, resources: true } }) {
  const [showArchives, setShowArchives] = useState(false);
  const [composing, setComposing] = useState(false);
  const now = useMinute();
  const lang = currentLanguage();
  const { working } = homeCounts(sessions);
  const { asking, others } = homeSplit(sessions);
  // The resources card gives the temperature itself.
  const showTemperature = widgets.sensors && !resources;
  const live = showTemperature || widgets.weather;
  const first = profileName ? String(profileName).trim().split(/\s+/)[0] : "";
  return <div className={`mobile-dashboard ny-home${composing ? " is-composing" : ""}`}>
    <header className="ny-home-top">
      <button type="button" className="ny-round-button" aria-label={tr("common.menu")} onClick={() => window.dispatchEvent(new CustomEvent("noyau:mobile-menu"))}><SpaceGlyph name="menu" /></button>
      <span className="ny-home-brand" aria-hidden="true"><NyMark />Noyau</span>
      <div className="ny-home-top-end">{api && <UsageRings api={api} />}{api && <NotificationBell api={api} />}<button type="button" data-tour="search" className="ny-round-button mobile-home-search" aria-label={tr("common.search")} title={tr("common.searchControlNoyauAiCtrl")} onClick={() => window.dispatchEvent(new Event("noyau:palette"))}><AppIcon name="search" size={20} /></button></div>
    </header>
    <ScreenPillSlot />
    <div className="ny-home-intro">
      <section className="ny-home-hello">
        <h1 title={profileName || undefined}>{greeting}{first ? `, ${first}` : ""}</h1>
        <p className="ny-home-status">
          {working > 0 && <span className="working"><i aria-hidden="true" />{tr(working > 1 ? "mobile.agentsWorking" : "mobile.agentWorking", working)}</span>}
          {!working && <span>{tr("mobile.noAgentWorkRightNow")}</span>}
        </p>
      </section>
      <SyncStatus compact />
    </div>
    {asking.length > 0 && <AskingAgents sessions={asking} projects={projects} agentIcon={agentIcon} projectIcon={projectIcon} onOpen={onOpenAgent} />}
    <section className="ny-home-section">
      <div className="ny-home-section-head"><h2>{tr("common.agents")}</h2><span className="ny-home-section-actions">{onView && <button type="button" onClick={() => onView("missions")}>{tr("missions.title")}</button>}{sessions.length > 0 && <button type="button" onClick={() => window.dispatchEvent(new Event("noyau:mobile-threads"))}>{tr("common.seeAll")}</button>}</span></div>
      {others.length > 0 && <HomeProjects sessions={others} projects={projects} projectIcon={projectIcon} now={now} units={UNITS()} onOpen={onOpenAgent} />}
      {!others.length && !asking.length && <p className="ny-home-empty">{tr("mobile.typeRequestBelowAgentTakes")}</p>}
    </section>
    <section className="mobile-home-section" data-tour="quotas"><div className="mobile-home-section-head"><div><span>{tr("mobile.usage")}</span><h2>{tr("mobile.aiQuotas")}</h2></div><div className="mobile-home-quota-actions"><button type="button" className="mobile-home-quota-info" onClick={onQuotaStats} aria-label={tr("common.seeDetailedStats")} title={tr("common.seeDetailedStats")}>i</button>{onUsage && <button type="button" className="mobile-home-quota-info" onClick={onUsage} aria-label={tr("common.usageCosts")} title={tr("common.usageCosts")}>$</button>}<button type="button" onClick={onRefreshQuotas}>{tr("common.refresh")}</button></div></div>{!quotas.length && <div className="quota-board-none"><span>{tr("common.noEngineConnectedYet")}</span>{onConnectEngine && <button type="button" onClick={onConnectEngine}>{tr("common.connectEngine")}</button>}</div>}<div className="mobile-home-quotas">{quotas.map((quota) => <article key={quota.name} className={[onQuotaStats && "is-clickable", quota.isOld && "is-old", quota.isReading && "is-reading"].filter(Boolean).join(" ") || undefined} tabIndex={onQuotaStats ? 0 : undefined} title={onQuotaStats ? tr("common.usageDetails", quota.name) : undefined} onClick={onQuotaStats} onKeyDown={onQuotaStats ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onQuotaStats(); } } : undefined}><div className="quota-account-heading">{hasEngineLogo(quota.provider) && <EngineLogo id={quota.provider} size={14} className="quota-board-logo"/>}<strong title={quota.name}>{quota.name}</strong><PlanBadge plan={quota.plan} provider={quota.provider}/></div>{quota.windows.length ? quota.windows.map((window, index) => <div key={index}><span>{quotaWindowLabel(window.label, lang) || tr("mobile.quota")}</span><b className={quotaTone(window.remainingPercent)}>{Number.isFinite(window.remainingPercent) ? `${window.remainingPercent}%` : "—"}</b><small>{quotaResetShort(window.resetsAt, { locale: LOCALE, t: tr })}</small></div>) : <small title={tr("common.readingAppearsOnceAgentEngine")}>{tr("common.noReadingYet")}</small>}{quota.notice && <small>{quota.notice}</small>}<LimitResetChip resets={quota.limitResets} provider={quota.provider} onUsed={quota.onResetUsed}/>{quota.reconnect && (quota.onReconnect || onConnectEngine) && <button type="button" className="mobile-home-quota-reconnect" onClick={(event) => { event.stopPropagation(); (quota.onReconnect || onConnectEngine)(); }} onKeyDown={(event) => event.stopPropagation()}>{tr("common.reconnect")}</button>}</article>)}</div></section>
    {resources}
    <section className="mobile-home-section"><div className="mobile-home-section-head"><div><span>{live ? tr("mobile.realTime") : tr("mobile.pc")}</span><h2>{live ? tr("common.system") : tr("common.machine")}</h2></div></div>{live && <div className="mobile-home-system">{showTemperature && <div><small>{tr("mobile.cpuTemperature")}</small><strong>{hardware?.cpuTemp != null ? `${hardware.cpuTemp} °C` : "—"}</strong><span>{hardware ? (hardware.alertLabel ? tr(hardware.alertLabel) : tr("mobile.currentReading")) : tr("mobile.informationUnavailable")}</span></div>}{widgets.weather && <div><small>{tr("common.weather")}</small><strong>{weather?.temperature != null ? `${Math.round(weather.temperature)} °C` : "—"}</strong><span>{weather?.temperature != null ? tr("mobile.nearby") : tr("mobile.informationUnavailable")}</span></div>}</div>}{widgets.sensors && hardware && (hardware.skinTemp != null || hardware.fanRpm != null) && <p className="mobile-home-hardware">{hardware.skinTemp != null ? tr("mobile.caseC", hardware.skinTemp) : ""}{hardware.skinTemp != null && hardware.fanRpm != null ? " · " : ""}{hardware.fanRpm != null ? tr("mobile.fanRpm", hardware.fanRpm) : ""}</p>}<div className="mobile-home-system-actions">{onTogglePower && power?.featureEnabled !== false && <button type="button" disabled={powerBusy || (!power?.sleeping && !power?.canSleep)} onClick={onTogglePower}>{powerBusy ? tr("common.working") : power?.sleeping ? tr("common.wakeUp") : tr("common.ecoSleep")}</button>}<button type="button" disabled={voice?.installed === false} onClick={() => onVoice(!voice?.listening)}>{voice?.listening ? tr("common.muteMic") : tr("common.enableMic")}</button></div></section>
    {archives && <details className="mobile-home-extra" onToggle={(event) => setShowArchives(event.currentTarget.open)}><summary>{tr("mobile.agentArchives")}{" "}<span>›</span></summary>{showArchives && archives()}</details>}
    <HomeComposer api={api} engines={engines} quotas={quotas} projects={projects} projectIcon={projectIcon} onLaunched={onLaunched} onOpenChange={setComposing} />
  </div>;
}
