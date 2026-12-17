// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, LOCALE } from "./i18n.js";
import { missionParts, toggleMission } from "../../../packages/shared/mission-text.js";

const LEVELS = ["eco", "normal", "max"];
export const LEVEL_LABELS = { eco: () => tr("common.economy"), normal: () => tr("common.normal"), max: () => tr("common.maximum") };

export function modelLabel(assistant, level) {
  if (assistant === "codex") return { eco: tr("autonomy.lowEffort"), normal: tr("autonomy.mediumEffort"), max: tr("autonomy.highEffort") }[level];
  return { eco: "Haiku", normal: "Sonnet", max: "Opus" }[level];
}
const CADENCES = [[24, () => tr("common.everyDay")], [168, () => tr("common.everyWeek")], ["hours", () => tr("mission.everyNHours")]];
const CLAUDE_MODEL = { eco: "haiku", normal: "sonnet", max: "opus" };
const CLAUDE_FAMILIES = ["haiku", "sonnet", "opus", "fable"];

export const MEASURE_REASONS = {
  pending: () => tr("mission.firstMeasurementRunning"),
  "scan-old": () => tr("mission.readingTooOld"),
  "no-quota": () => tr("common.weeklyQuotaNotRead"),
  "stale-quota": () => tr("common.quotaReadingTooOld"),
  "window-young": () => tr("common.weekBarelyStarted"),
  "low-usage": () => tr("common.tooLittleUsageWeek"),
  "no-tokens": () => tr("common.noTokensMeasuredWeek"),
  turns: () => tr("mission.tooFewMeasuredTurnsMachine"),
};

export const cadenceLabel = (hours) => (hours === 24 ? tr("mission.everyDay") : hours === 168 ? tr("mission.everyWeek") : tr("mission.everyH", hours));

export function emptyAutonomyForm() {
  return { enabled: false, level: "normal", text: "", cadenceHours: 24, budget: {}, watchIncidents: false };
}

export function autonomyFormFrom(settings) {
  const mission = settings?.mission;
  return { enabled: Boolean(settings?.enabled), level: settings?.level || "normal", text: mission?.text || "", cadenceHours: mission?.cadenceHours || 24, budget: mission?.budget || {}, watchIncidents: Boolean(mission?.watchIncidents) };
}

const budgetOf = (form, assistant) => form.budget?.[assistant] ?? 5;

// Mirrors the server to grey out levels: the server is the one that refuses.
export function levelsFor(restrictions, assistant) {
  const allowed = restrictions?.models?.[assistant];
  if (assistant !== "claude" || !allowed?.length) return LEVELS;
  return LEVELS.filter((level) => allowed.some((model) => model === CLAUDE_MODEL[level] || (CLAUDE_FAMILIES.find((family) => model.includes(family)) === CLAUDE_MODEL[level])));
}

export function autonomyPayload(form, assistant, restrictions) {
  const levels = levelsFor(restrictions, assistant);
  return {
    enabled: true,
    level: levels.includes(form.level) ? form.level : levels[0],
    ...(form.text.trim() ? { mission: { text: form.text.trim(), cadenceHours: form.cadenceHours, budget: form.budget, watchIncidents: form.watchIncidents } } : {}),
  };
}

// Options of an existing agent: restriction first, the chosen level must be valid once it applies.
export async function saveAgentControls(sessionId, { autonomy, restrictions, assistant, saved }, request) {
  const url = `/api/sessions/${encodeURIComponent(sessionId)}`;
  if (JSON.stringify(restrictions || null) !== JSON.stringify(saved?.restrictions || null)) await request(`${url}/restrictions`, { method: "PUT", body: JSON.stringify({ restrictions: restrictions || null }) });
  if (assistant !== "claude" && assistant !== "codex") return;
  if (!autonomy.enabled) {
    if (saved?.enabled) await request(`${url}/autonomy`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    return;
  }
  const payload = autonomyPayload(autonomy, assistant, restrictions);
  // Agent already autonomous with no mission typed: explicitly clear a removed mission.
  if (!payload.mission && saved?.mission?.text) payload.mission = { text: "" };
  await request(`${url}/autonomy`, { method: "PATCH", body: JSON.stringify(payload) });
}

export function ForecastLine({ estimate, assistantName }) {
  if (!estimate || estimate.status === "pending") return <p className="autonomy-forecast muted">{tr("common.calculatingEstimate")}</p>;
  if (estimate.status === "unavailable") return null;
  if (estimate.status === "insufficient") return <p className="autonomy-forecast muted">{tr("common.estimateInsufficientData", MEASURE_REASONS[estimate.reason]?.() || estimate.reason)}</p>;
  const base = estimate.base.kind === "agent"
    ? (estimate.base.samples > 1 ? tr("mission.averageAgentsLastCycles", estimate.base.samples) : tr("mission.measuredAgentsLastCycle"))
    : estimate.base.scope === "level"
      ? tr("mission.medianRecentTurnsLevelMachine", estimate.base.samples)
      : tr("mission.medianRecentTurnsMachineAll", estimate.base.samples);
  const over = estimate.cap !== null && estimate.cap !== undefined && estimate.percent > estimate.cap;
  const detail = [
    tr("mission.tokensPerCycleCyclesPer", estimate.tokensPerCycle.toLocaleString(LOCALE), base, estimate.cyclesPerWeek, estimate.margin),
    estimate.yieldSource === "previous" ? tr("mission.tokensYieldLastReliableRecorded") : tr("mission.tokensYieldMeasuredWeek"),
    tr("mission.marginCautiousChoiceNotMeasurement"),
  ].join("\n");
  return <p className={`autonomy-forecast${over ? " over" : ""}`} title={detail}>
    <b>{tr("mission.estimate")}</b> {tr("mission.weeklyLimit", estimate.percent, assistantName ? ` ${assistantName}` : "")} · <small>{base}</small>
    {over && <span className="autonomy-forecast-warn"> · {tr("mission.capWillStopCyclesBefore", estimate.cap)}</span>}
  </p>;
}

function useForecast({ api, assistant, level, cadenceHours, budget, sessionId, enabled }) {
  const [estimate, setEstimate] = useState({ status: "pending" });
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let timer = null;
    const query = new URLSearchParams({ assistant, level, cadenceHours: String(cadenceHours), budget: String(budget), ...(sessionId ? { sessionId } : {}) });
    const load = () => api(`/api/autonomy/estimate?${query}`).then((result) => {
      if (!active) return;
      setEstimate(result.estimate);
      // First scan started in the background: read the cache again later, the request never waits.
      if (result.estimate?.status === "pending") timer = setTimeout(load, 4000);
    }).catch(() => { if (active) setEstimate({ status: "unavailable" }); });
    load();
    return () => { active = false; clearTimeout(timer); };
  }, [api, assistant, level, cadenceHours, budget, sessionId, enabled]);
  return estimate;
}

// The server answers { pending: true } while the LLM works, so no browser connection stays held.
function MissionSuggestions({ api, sessionId, name, description, projectId, text, onChange }) {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  async function load() {
    setBusy(true);
    setError("");
    const body = JSON.stringify({ sessionId, name, description, projectId, nonce: Date.now() });
    try {
      for (let delay = 2000; delay <= 16000 && live.current; delay *= 1.3) {
        const result = await api("/api/agent/mission-suggestions", { method: "POST", body });
        if (!result?.pending) { if (live.current) setItems(result.suggestions || []); return; }
        await new Promise((resolve) => { setTimeout(resolve, delay); });
      }
      if (live.current) setError(tr("mission.suggestionsTakingTooLongTry"));
    } catch (reason) {
      if (live.current) setError(reason.message);
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return <div className="mission-suggest">
    <button type="button" className="mission-suggest-btn" disabled={busy || (!sessionId && !projectId && !name?.trim())} onClick={load} title={tr("mission.basedAgentsNameProjectConversation")}>
      <AppIcon name="robot" size={15}/>{busy ? tr("mission.lookingMissions") : items ? tr("mission.otherSuggestions") : tr("mission.suggestMissions")}
    </button>
    {error && <p className="form-error">{error}</p>}
    {items?.length > 0 && <div className="mission-suggest-list">{items.map((item) => {
      const added = missionParts(text).includes(item.mission);
      return <div className={`mission-suggest-card${added ? " added" : ""}`} key={item.title}>
        <div>
          <strong>{item.title}</strong>
          <span>{item.mission}</span>
          {item.why && <small>{item.why}</small>}
        </div>
        <button type="button" aria-pressed={added} aria-label={added ? tr("common.remove2", item.title) : tr("mission.add", item.title)} title={added ? tr("mission.removeMission") : tr("mission.addMission")} onClick={() => {
          const next = toggleMission(text, item.mission);
          if (next === null) { setError(tr("mission.missionTooLongRemoveItem")); return; }
          setError("");
          onChange(next);
        }}>{added ? "✓" : <AppIcon name="plus" size={16}/>}</button>
      </div>;
    })}</div>}
  </div>;
}

export function AutonomyFields({ value, onChange, assistant, restrictions, hasProject, api, sessionId = null, wasEnabled = false, yolo = true, agentName = "", agentDescription = "", projectId = null }) {
  const set = (change) => onChange({ ...value, ...change });
  const levels = levelsFor(restrictions, assistant);
  const level = levels.includes(value.level) ? value.level : levels[0];
  const cap = budgetOf(value, assistant);
  const hasMission = value.enabled && Boolean(value.text.trim());
  const estimate = useForecast({ api, assistant, level, cadenceHours: value.cadenceHours, budget: cap, sessionId, enabled: hasMission });
  const preset = value.cadenceHours === 24 || value.cadenceHours === 168 ? value.cadenceHours : "hours";
  const assistantName = assistant === "claude" ? "Claude" : "Codex";
  return <div className="mission-fields">
    <label className="checkbox-option"><input type="checkbox" checked={value.enabled} onChange={(event) => set({ enabled: event.target.checked })} /><span><strong>{tr("common.autonomousAgent")}</strong><small>{tr("mission.giveStandingMissionNoTokens")}</small></span></label>
    {wasEnabled && !value.enabled && <p className="form-hint">{tr("mission.turningOffKeepsMissionJournal")}</p>}
    {hasMission && !yolo && <p className="form-hint">{tr("mission.withoutFullPermissionsMissionStops")}</p>}
    {value.enabled && <div className="mission-panel">
      <label htmlFor="mission-text">{tr("common.mission")}</label>
      <MissionSuggestions api={api} sessionId={sessionId} name={agentName} description={agentDescription} projectId={projectId} text={value.text} onChange={(text) => set({ text })}/>
      <textarea id="mission-text" rows={3} maxLength={4000} value={value.text} onChange={(event) => set({ text: event.target.value })} placeholder={tr("mission.eGManageBacklinksMysite")}/>
      {hasMission && !hasProject && <p className="form-error">{tr("mission.missionMustBelongProjectDecisions")}</p>}
      {!value.text.trim() && <p className="form-hint">{tr("mission.withoutMissionAgentStaysActive")}</p>}
      {hasMission && <>
        <div className="mission-row">
          <label className="mission-field"><span>{tr("mission.schedulePace")}</span>
            <select value={preset} onChange={(event) => set({ cadenceHours: event.target.value === "hours" ? 6 : Number(event.target.value) })}>{CADENCES.map(([id, label]) => <option value={id} key={id}>{label()}</option>)}</select>
          </label>
          {preset === "hours" && <label className="mission-field"><span>{tr("mission.hours")}</span><input type="number" min="1" max="720" value={value.cadenceHours} onChange={(event) => set({ cadenceHours: Number(event.target.value) || 1 })}/></label>}
          <label className="mission-field"><span>{tr("mission.level")}</span>
            <select value={level} onChange={(event) => set({ level: event.target.value })}>{levels.map((id) => <option value={id} key={id}>{LEVEL_LABELS[id]()}</option>)}</select>
          </label>
          <label className="mission-field" title={tr("mission.measuredAgentUsageOverWeek")}><span>{tr("mission.weeklyCap", assistantName)}</span>
            <input type="number" min="0.1" max="100" step="0.1" value={cap} onChange={(event) => set({ budget: { ...value.budget, [assistant]: Number(event.target.value) || 0.1 } })}/>
          </label>
        </div>
        <ForecastLine estimate={estimate} assistantName={assistantName}/>
        <label className="checkbox-option"><input type="checkbox" checked={value.watchIncidents} onChange={(event) => set({ watchIncidents: event.target.checked })} /><span><strong>{tr("mission.alsoWatchIncidents")}</strong><small>{tr("mission.wakesIfProjectModuleService")}</small></span></label>
        <p className="form-hint" title={tr("mission.ruleRestrictionsGoThroughNoyau")}>{tr("mission.anyExternallyVisibleActionNeeds")}</p>
      </>}
    </div>}
  </div>;
}

export function RestrictionFields({ value, onChange, assistant, api }) {
  const [catalog, setCatalog] = useState(null);
  useEffect(() => {
    let active = true;
    api("/api/autonomy/catalog").then((result) => { if (active) setCatalog(result.engines); }).catch(() => { if (active) setCatalog([]); });
    return () => { active = false; };
  }, [api]);
  if (!catalog) return null;
  const restricted = Boolean(value);
  const engines = value?.engines || [];
  const models = value?.models || {};
  const toggleEngine = (id) => {
    const next = engines.includes(id) ? engines.filter((item) => item !== id) : [...engines, id];
    if (!next.length) return;
    onChange({ engines: next, models });
  };
  const toggleModel = (engine, model, all) => {
    const current = models[engine]?.length ? models[engine] : all;
    const next = current.includes(model) ? current.filter((item) => item !== model) : [...current, model];
    if (!next.length) return;
    const { [engine]: _dropped, ...rest } = models;
    onChange({ engines, models: next.length === all.length ? rest : { ...rest, [engine]: next } });
  };
  return <div className="restriction-fields">
    <label className="checkbox-option"><input type="checkbox" checked={restricted} onChange={(event) => onChange(event.target.checked ? { engines: [assistant], models: {} } : null)} /><span><strong>{tr("mission.limitEnginesModels")}</strong><small>{tr("mission.refusedServerSideEveryRestart")}</small></span></label>
    {restricted && catalog.map((engine) => <div className="restriction-engine" key={engine.id}>
      <label className="checkbox-inline"><input type="checkbox" checked={engines.includes(engine.id)} disabled={engine.id === assistant && engines.includes(engine.id)} onChange={() => toggleEngine(engine.id)}/>{engine.label}</label>
      {engines.includes(engine.id) && engine.models.length > 0 && <div className="restriction-models" role="group" aria-label={tr("mission.allowedModels", engine.label)}>
        {engine.models.map((model) => <label className="checkbox-inline" key={model}><input type="checkbox" checked={!models[engine.id]?.length || models[engine.id].includes(model)} onChange={() => toggleModel(engine.id, model, engine.models)}/>{model}</label>)}
      </div>}
    </div>)}
    {restricted && <p className="form-hint" title={tr("mission.noyauRefusesAnyForbiddenLaunch")}>{tr("mission.limitAgentAllPermissionsCan")}</p>}
  </div>;
}
