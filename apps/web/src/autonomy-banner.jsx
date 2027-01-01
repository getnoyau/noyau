// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, LOCALE } from "./i18n.js";
import { ManagerPanel } from "./manager/manager-panel.jsx";
import { autonomyStatus } from "./manager/manager-model.js";
import { HeadLine } from "./mobile/head-line.jsx";
import { ForecastLine, LEVEL_LABELS, MEASURE_REASONS, cadenceLabel, modelLabel } from "./mission-form.jsx";

const LEVELS = ["eco", "normal", "max"];
const PROVIDERS = [["claude", "Claude"], ["codex", "Codex"]];
const CHECKS = [[0, () => tr("common.disabled")], [60, () => tr("autonomy.everyHourAllHours")], [360, () => tr("autonomy.every6H")], [1440, () => tr("autonomy.onceDay")]];

const formatTokens = (value) => {
  const tokens = Number(value) || 0;
  if (tokens >= 1e9) return `${(tokens / 1e9).toFixed(1)} G`;
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1)} M`;
  if (tokens >= 1e3) return `${Math.round(tokens / 1e3)} k`;
  return String(tokens);
};
const formatTime = (at) => new Date(at).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function stateOf(autonomy) {
  if (autonomy.keepAliveExhausted) return { tone: "bad", label: tr("autonomy.restartGivenUp") };
  if (autonomy.paused) return { tone: "off", label: tr("common.paused") };
  if (autonomy.held?.reason === "quota") return { tone: "warn", label: tr("autonomy.limitReachedIncidentHold") };
  if (autonomy.held?.reason === "hourly") return { tone: "warn", label: tr("autonomy.wakeCapReachedIncidentHold") };
  if (autonomy.held?.reason === "busy") return { tone: "warn", label: tr("autonomy.agentBusyIncidentHold") };
  if (autonomy.activeIncidents) return { tone: "bad", label: tr(autonomy.activeIncidents > 1 ? "{0} open incidents" : "{0} open incident", autonomy.activeIncidents) };
  if (!autonomy.watching.projects && !autonomy.watching.units) return { tone: "warn", label: tr("autonomy.nothingWatch") };
  return { tone: "ok", label: tr("autonomy.watching") };
}

const REASONS = {
  "no-quota": () => tr("common.weeklyQuotaNotRead"),
  "stale-quota": () => tr("common.quotaReadingTooOld"),
  "window-young": () => tr("common.weekBarelyStarted"),
  "low-usage": () => tr("common.tooLittleUsageWeek"),
  "no-tokens": () => tr("common.noTokensMeasuredWeek"),
};

function EstimateLine({ estimate, assistant }) {
  if (!estimate || estimate.status === "pending") return <span className="autonomy-estimate muted">{tr("common.calculatingEstimate")}</span>;
  const measured = estimate.measured || {};
  const hours = Math.floor(measured.hours || 0);
  const detail = tr("autonomy.tokensMeasuredOverHReplies", formatTokens(measured.tokens), hours, measured.messages || 0);
  if (estimate.status === "insufficient") {
    const need = estimate.reason === "observation" ? tr("autonomy.hObservedOut", hours, estimate.policy?.minObservedHours) : tr("autonomy.repliesOut", measured.messages || 0, estimate.policy?.minMessages);
    return <span className="autonomy-estimate muted" title={detail}>{tr("common.estimateInsufficientData", need)}</span>;
  }
  const explanation = [
    detail,
    tr("autonomy.projectionObservedRate7Days", estimate.margin, formatTokens(estimate.projectedTokens)),
    tr("autonomy.yieldComputedWeeksRealUsage"),
    tr("autonomy.marginCautiousChoiceNotMeasurement"),
  ].join("\n");
  return <span className="autonomy-estimate" title={explanation}>
    <span className="autonomy-estimate-label">{tr("autonomy.weeklyEstimate")}</span>
    {PROVIDERS.map(([id, name]) => {
      const value = estimate.providers?.[id];
      const reason = value?.reason ? REASONS[value.reason]?.() || value.reason : null;
      return <span key={id} className={`autonomy-estimate-chip${id === assistant ? " current" : ""}${value?.percent > 100 ? " over" : ""}`} title={reason || undefined}>
        {name} {value?.percent === null || value?.percent === undefined ? tr("autonomy.insufficientData") : `~${value.percent} %`}
      </span>;
    })}
  </span>;
}

function missionState(autonomy) {
  const { mission } = autonomy;
  if (autonomy.keepAliveExhausted) return { tone: "bad", label: tr("autonomy.restartGivenUp") };
  if (autonomy.paused) return { tone: "off", label: tr("common.paused") };
  if (mission.budgetState?.status === "capped") return { tone: "bad", label: tr("common.capReached") };
  if (mission.running) return { tone: "ok", label: tr("autonomy.cycleRunning", mission.cycleCount) };
  // Right after a startup the reading arrives within a few minutes: this is not a failure.
  if (mission.budgetState?.status === "unmeasurable") return mission.budgetState.reason === "pending" ? { tone: "off", label: tr("autonomy.measuringBudget") } : { tone: "warn", label: tr("autonomy.cannotMeasureNoCycle") };
  const held = mission.held?.reason;
  if (held === "founder") return { tone: "warn", label: tr("autonomy.cycleWaitingMessage") };
  if (held === "busy") return { tone: "warn", label: tr("autonomy.agentBusyCycleWaiting") };
  if (held === "quota") return { tone: "warn", label: tr("autonomy.limitReachedCycleWaiting") };
  if (held === "hourly") return { tone: "warn", label: tr("autonomy.wakeUpCapReachedCycle") };
  if (mission.requested || Date.parse(mission.nextCycleAt) <= Date.now()) return { tone: "ok", label: tr("autonomy.cycleStartingSoon") };
  return { tone: "ok", label: tr("autonomy.missionActive") };
}

const whenLabel = (at) => {
  const date = new Date(at);
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const time = date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return tr("autonomy.today", time);
  if (days === 1) return tr("autonomy.tomorrow", time);
  return formatTime(at);
};

const missionTitle = (text) => String(text || "").split(/(?<=[.!?])\s/)[0].trim();

function BudgetMeter({ name, budget, current }) {
  if (budget.status !== "ok") return <div className="mbar-meter unknown"><span>{name}</span><small>{budget.reason === "pending" ? tr("autonomy.measuring") : tr("autonomy.cannotMeasure", MEASURE_REASONS[budget.reason]?.() || budget.reason)}</small></div>;
  const number = (value) => Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
  const ratio = budget.cap > 0 ? Math.min(100, (budget.percent / budget.cap) * 100) : 100;
  return <div className={`mbar-meter${current ? " current" : ""}${ratio >= 100 ? " over" : ratio >= 75 ? " near" : ""}`} title={tr("autonomy.measuredUseAgentSinceStart")}>
    <span>{name}</span>
    <i aria-hidden="true"><b style={{ width: `${Math.max(ratio, budget.percent > 0 ? 3 : 0)}%` }}/></i>
    <small>{tr("autonomy.of", number(budget.percent), number(budget.cap))}</small>
  </div>;
}

function MissionDetails({ autonomy, session, levelControl }) {
  const { mission } = autonomy;
  const last = mission.cycles[0];
  return <div className="mbar-panel">
    <section className="mbar-card wide">
      <h4>{tr("common.mission")}</h4>
      <p className="mbar-mission">{mission.text}</p>
    </section>
    <section className="mbar-card">
      <h4>{tr("autonomy.weeksBudget")}</h4>
      {PROVIDERS.filter(([id]) => mission.budgets[id]).map(([id, name]) => <BudgetMeter key={id} name={name} budget={mission.budgets[id]} current={id === autonomy.assistant}/>)}
      <ForecastLine estimate={mission.forecast}/>
    </section>
    <section className="mbar-card">
      <h4>{tr("autonomy.lastCycle")}</h4>
      {last ? <>
        <p className="mbar-summary">{last.summary || tr("autonomy.noSummary")}</p>
        <small className="mbar-meta">{whenLabel(last.finishedAt)} · {tr("common.tokens2", formatTokens(last.tokens))}{last.percent !== null ? ` · ${last.percent} %` : ""}</small>
        {mission.cycles.length > 1 && <details className="autonomy-cycles"><summary>{tr("autonomy.usagePerCycle")}</summary><ul>{mission.cycles.map((cycle) => <li key={cycle.n}>#{cycle.n} · {formatTime(cycle.startedAt)} · {tr("common.tokens2", formatTokens(cycle.tokens))}{cycle.percent !== null ? ` · ${cycle.percent} %` : ""}</li>)}</ul></details>}
      </> : <p className="mbar-empty">{mission.running ? tr("autonomy.firstCycleRunning") : tr("autonomy.firstCycleHasNotRun")}</p>}
    </section>
    <section className="mbar-card wide">
      <h4>{tr("autonomy.intelligence")}</h4>
      {levelControl}
    </section>
    <p className="mbar-note"><AppIcon name="info" size={13}/><span>{session.yolo === false ? tr("autonomy.withoutFullPermissionsMissionStops") : tr("autonomy.externalActionsWaitGo")}</span></p>
  </div>;
}

function WatchPanel({ autonomy, api, onPatch, disabled, sessionProjectId }) {
  const [projects, setProjects] = useState(null);
  const [unit, setUnit] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("/api/projects").then((result) => { if (active) setProjects(result.projects || []); }).catch(() => { if (active) setProjects([]); });
    return () => { active = false; };
  }, [api]);
  const watch = autonomy.watch || { projectIds: [], units: [] };
  const save = (next) => onPatch({ watch: { ...watch, ...next } }).catch((reason) => setError(reason.message));
  const others = (projects || []).filter((project) => project.id !== sessionProjectId);
  function addUnit(event) {
    event.preventDefault();
    const name = unit.trim();
    if (!name) return;
    if (!/^[\w@.\\-]+\.(service|timer)$/.test(name)) { setError(tr("autonomy.expectedNameExampleServiceExample")); return; }
    setError("");
    setUnit("");
    save({ units: [...new Set([...watch.units, name])] });
  }
  return <div className="autonomy-watch">
    <p>{sessionProjectId ? tr("autonomy.projectsModulesServicesTimersCrons") : tr("autonomy.outsideProjectOnlyWhatAttached")}</p>
    {others.length > 0 && <div className="autonomy-watch-projects" role="group" aria-label={tr("autonomy.watchedProjects")}>
      {others.map((project) => {
        const on = watch.projectIds.includes(project.id);
        return <label key={project.id} className={on ? "on" : ""}><input type="checkbox" checked={on} disabled={disabled} onChange={() => save({ projectIds: on ? watch.projectIds.filter((id) => id !== project.id) : [...watch.projectIds, project.id] })}/>{project.name}</label>;
      })}
    </div>}
    <form className="autonomy-watch-unit" onSubmit={addUnit}>
      <input value={unit} onChange={(event) => setUnit(event.target.value)} placeholder={tr("autonomy.systemdUnitEGBackup")} aria-label={tr("autonomy.systemdUnitWatch")} disabled={disabled} spellCheck="false" autoCapitalize="off"/>
      <button type="submit" disabled={disabled || !unit.trim()} title={tr("autonomy.attachUnit")} aria-label={tr("autonomy.attachUnit")}><AppIcon name="plus" size={14}/></button>
    </form>
    {watch.units.length > 0 && <ul className="autonomy-watch-units">
      {watch.units.map((name) => <li key={name}><code>{name}</code><button type="button" disabled={disabled} onClick={() => save({ units: watch.units.filter((item) => item !== name) })} title={tr("common.remove2", name)} aria-label={tr("common.remove2", name)}><AppIcon name="close" size={12}/></button></li>)}
    </ul>}
    {error && <p className="autonomy-error" role="alert">{error}</p>}
    <label className="autonomy-check-select">
      <span>{tr("autonomy.periodicCheckUsesTokensNo")}</span>
      <select value={autonomy.checkMinutes} disabled={disabled} onChange={(event) => onPatch({ checkMinutes: Number(event.target.value) }).catch((reason) => setError(reason.message))}>
        {!CHECKS.some(([value]) => value === autonomy.checkMinutes) && <option value={autonomy.checkMinutes}>{tr("autonomy.everyMin", autonomy.checkMinutes)}</option>}
        {CHECKS.map(([value, label]) => <option value={value} key={value}>{label()}</option>)}
      </select>
    </label>
  </div>;
}

// headSlot: on a phone, the place under the agent's name; the band then becomes one line there and a sheet. Without it (undefined), the band.
export function AutonomyBanner({ headSlot, ...props }) {
  const { session, autonomy, onShowMessage } = props;
  if (headSlot === undefined) return <AutonomyBand {...props} />;
  const { mission, lastError } = autonomy;
  const isManager = mission?.kind === "review";
  const state = isManager ? autonomyStatus(autonomy) : mission ? missionState(autonomy) : stateOf(autonomy);
  const title = isManager ? (session.project?.name ? tr("manager.roleOf", session.project.name) : tr("manager.role")) : tr("common.autonomousAgent");
  return <HeadLine slot={headSlot} tone={lastError ? "bad" : state.tone} label={lastError || state.label} title={title} onSwitchAgent={props.onSwitchAgent}>
    {(close) => <AutonomyBand {...props} isSheet onShowMessage={(id) => { close(); onShowMessage(id); }} />}
  </HeadLine>;
}

function AutonomyBand({ session, autonomy, api, onChange, messages, onShowMessage, isSheet = false }) {
  const [open, setOpen] = useState(isSheet);
  const [level, setLevel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cycleBusy, setCycleBusy] = useState(false);
  const shownLevel = level ?? autonomy.level;
  const disabled = session.canEdit === false;
  const hasMission = Boolean(autonomy.mission);
  const state = hasMission ? missionState(autonomy) : stateOf(autonomy);
  const levels = autonomy.allowedLevels?.length ? autonomy.allowedLevels : LEVELS;

  async function patch(body) {
    const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/autonomy`, { method: "PATCH", body: JSON.stringify(body) });
    onChange(result.autonomy);
    return result;
  }
  async function commitLevel(next) {
    setLevel(null);
    if (next === autonomy.level) return;
    setError("");
    try { await patch({ level: next }); } catch (reason) { setError(reason.message); }
  }
  async function runCycle() {
    setCycleBusy(true);
    setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/autonomy/cycle`, { method: "POST" });
      onChange(result.autonomy);
    } catch (reason) { setError(reason.message); } finally { setCycleBusy(false); }
  }
  async function togglePause() {
    setBusy(true);
    setError("");
    try { await patch({ paused: !autonomy.paused }); } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  const last = autonomy.lastIncident;
  const levelControl = <>
      <label className="autonomy-level" title={tr("autonomy.agentsModelEffortChangingRestarts")}>
        <span className="autonomy-level-name">{tr("autonomy.intelligence")}</span>
        <input type="range" min="0" max={levels.length - 1} step="1" value={Math.max(0, levels.indexOf(shownLevel))} disabled={disabled || levels.length < 2}
          aria-valuetext={LEVEL_LABELS[shownLevel]()}
          aria-label={tr("autonomy.intelligenceLevel")}
          onChange={(event) => setLevel(levels[Number(event.target.value)])}
          onPointerUp={(event) => commitLevel(levels[Number(event.currentTarget.value)])}
          onKeyUp={(event) => commitLevel(levels[Number(event.currentTarget.value)])}/>
        <b>{LEVEL_LABELS[shownLevel]()}</b><small>{modelLabel(autonomy.assistant, shownLevel)}</small>
      </label>
      {autonomy.levelPending && !level && <span className="autonomy-pending">{tr("autonomy.appliedWhenTurnEnds")}</span>}
  </>;
  if (autonomy.mission?.kind === "review") {
    return <ManagerPanel isSheet={isSheet} session={session} autonomy={autonomy} messages={messages} error={error} isBusy={busy || cycleBusy} isDisabled={disabled} onReview={runCycle} onTogglePause={togglePause} onShowMessage={onShowMessage}
      onPatch={(change) => { setError(""); return patch(change).catch((reason) => setError(reason.message)); }}>
      {autonomy.mission.watchIncidents && <WatchPanel autonomy={autonomy} api={api} onPatch={patch} disabled={disabled} sessionProjectId={session.projectId || null}/>}
    </ManagerPanel>;
  }
  if (hasMission) {
    const { mission } = autonomy;
    const plainActive = state.label === tr("autonomy.missionActive");
    const isDue = Date.parse(mission.nextCycleAt) <= Date.now();
    const next = mission.running ? null : isDue ? cadenceLabel(mission.cadenceHours) : tr("autonomy.nextCycle", whenLabel(mission.nextCycleAt), cadenceLabel(mission.cadenceHours));
    const cycleBlocked = disabled || cycleBusy || mission.running || mission.requested || autonomy.paused || mission.budgetState?.status === "capped";
    const budget = mission.budgets[autonomy.assistant];
    return <section className={`autonomy-banner mbar tone-${state.tone}${mission.running ? " running" : ""}`} aria-label={tr("common.autonomousAgent")}>
      <div className="mbar-head">
        <button type="button" className="mbar-main" aria-expanded={open} onClick={() => setOpen((value) => !value)} title={open ? tr("autonomy.hideDetails") : tr("autonomy.showMissionDetails")}>
          <i className="mbar-dot" aria-hidden="true"/>
          <span className="mbar-copy">
            <strong>{missionTitle(mission.text)}</strong>
            <small role="status">{plainActive ? next : [state.label, next].filter(Boolean).join(" · ")}</small>
          </span>
          <svg className="mbar-chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </button>
        {budget && <div className="mbar-head-budget"><BudgetMeter name={tr("common.budget")} budget={budget} current/></div>}
        <div className="mbar-actions">
          <button type="button" disabled={cycleBlocked} onClick={runCycle} title={mission.requested ? tr("autonomy.cycleRequested") : tr("autonomy.runCycleNow")} aria-label={tr("autonomy.runCycleNow")}><AppIcon name="play" size={15}/></button>
          <button type="button" className={autonomy.paused ? "resume" : ""} disabled={busy || disabled} onClick={togglePause} title={autonomy.paused ? tr("autonomy.resumeMission") : tr("autonomy.pauseNoMoreCyclesCurrent")} aria-label={autonomy.paused ? tr("common.resume") : tr("common.pause")}><AppIcon name={autonomy.paused ? "refresh" : "pause"} size={15}/></button>
        </div>
      </div>
      {open && <MissionDetails autonomy={autonomy} session={session} levelControl={levelControl}/>}
      {(error || autonomy.lastError) && <p className="autonomy-error" role="alert">{error || autonomy.lastError}</p>}
      {open && autonomy.mission.watchIncidents && <WatchPanel autonomy={autonomy} api={api} onPatch={patch} disabled={disabled} sessionProjectId={session.projectId || null}/>}
    </section>;
  }
  return <section className={`autonomy-banner tone-${state.tone}`} aria-label={tr("common.autonomousAgent")}>
    <div className="autonomy-row">
      <span className="autonomy-state" role="status"><i aria-hidden="true"/>{state.label}</span>
      {levelControl}
      <span className="autonomy-actions">
        <button type="button" className={autonomy.paused ? "resume" : ""} onClick={togglePause} disabled={busy || disabled} title={autonomy.paused ? tr("autonomy.resumeWatchingWakeUps") : tr("autonomy.noMoreAutomaticWakeUps")}>
          <AppIcon name={autonomy.paused ? "play" : "pause"} size={14}/><span>{autonomy.paused ? tr("common.resume") : tr("common.pause")}</span>
        </button>
        <button type="button" className="autonomy-more" aria-expanded={open} onClick={() => setOpen((value) => !value)} title={tr("autonomy.monitoring")} aria-label={tr("autonomy.monitoring")}><AppIcon name="settings" size={14}/></button>
      </span>
    </div>
    <div className="autonomy-row autonomy-details">
      <EstimateLine estimate={autonomy.estimate} assistant={autonomy.assistant}/>
      {last
        ? <span className="autonomy-last" title={last.title}>{tr("autonomy.lastIncident")} · {last.resolved ? tr("autonomy.resolved") : tr("common.progress2")} · {formatTime(last.at)}{last.count > 1 ? ` · +${last.count - 1}` : ""}</span>
        : autonomy.firstActive ? <span className="autonomy-last" title={autonomy.firstActive}>{autonomy.firstActive}</span>
        : <span className="autonomy-last muted">{tr("autonomy.noIncidentHandled")}</span>}
    </div>
    {(error || autonomy.lastError) && <p className="autonomy-error" role="alert">{error || autonomy.lastError}</p>}
    {open && <WatchPanel autonomy={autonomy} api={api} onPatch={patch} disabled={disabled} sessionProjectId={session.projectId || null}/>}
  </section>;
}
