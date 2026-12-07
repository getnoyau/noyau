// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./automations.css";
import "./plans.css";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { LOCALE, tr, trCount } from "./i18n.js";
import { useSpeechDictation } from "./use-speech-dictation.js";
import { usePersona } from "./use-persona.js";

const LIVE = new Set(["running", "waiting", "paused", "attention"]);
const ACTIVE_PART = new Set(["running", "review"]);
const ENGINE_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const PLAN_STATE = {
  draft: () => tr("plans.stateDraft"), running: () => tr("plans.stateRunning"), waiting: () => tr("plans.stateWaiting"), paused: () => tr("plans.statePaused"),
  attention: () => tr("plans.stateAttention"), done: () => tr("plans.stateDone"), cancelled: () => tr("plans.stateCancelled"),
};
const PART_STATE = {
  pending: () => tr("plans.partPending"), running: () => tr("plans.partRunning"), review: () => tr("plans.partReview"),
  done: () => tr("plans.partDone"), failed: () => tr("plans.partFailed"), skipped: () => tr("plans.partSkipped"),
};

const ERROR_TEXT = { "agent-stopped": () => tr("plans.errorAgentStopped"), "task-deleted": () => tr("plans.errorTaskDeleted") };
const errorText = (item) => ERROR_TEXT[item.errorCode]?.() || item.error;
const engineName = (id) => ENGINE_NAMES[id] || id;
const clock = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
const newPartId = () => `p${Math.random().toString(16).slice(2, 10)}`;
const doneCount = (plan) => plan.parts.filter((part) => part.state === "done").length;

function engineOption(engine) {
  if (!engine.available) return engine.resetsAt ? tr("plans.engineDryUntil", engineName(engine.id), clock(Date.parse(engine.resetsAt))) : tr("plans.engineDry", engineName(engine.id));
  return engine.known ? tr("plans.engineLeft", engineName(engine.id), Math.round(engine.remainingPercent)) : engineName(engine.id);
}

// What the plan is doing now, in one plain sentence.
export function planStatusLine(plan) {
  if (plan.state === "waiting" && plan.resumeAt) return tr("plans.waitingUntil", clock(plan.resumeAt));
  if (plan.state === "paused" && plan.pauseReason === "quota") return plan.resumeAt ? tr("plans.quotaPausedUntil", clock(plan.resumeAt)) : tr("plans.quotaPaused");
  if (plan.state === "paused") return tr("plans.pausedByYou");
  if (plan.state === "attention") return tr("plans.needsYou");
  if (plan.state === "draft") return trCount(plan.parts.length, "plans.partsToReview1", "plans.partsToReview");
  return tr("plans.progress", doneCount(plan), plan.parts.length);
}

// "Overnight 11:00 PM – 07:00 AM" for a plan that runs in a time window, else null.
function windowLine(plan) {
  if (plan.schedule?.mode !== "window" || !plan.schedule.start || !plan.schedule.end) return null;
  const time = (value) => { const [hours, minutes] = value.split(":").map(Number); return clock(new Date().setHours(hours, minutes || 0, 0, 0)); };
  return `${tr("plans.overnight")} ${time(plan.schedule.start)} – ${time(plan.schedule.end)}`;
}

function Mic({ onText }) {
  const { supported, dictating, start, stop } = useSpeechDictation(onText);
  if (!supported) return null;
  return <button type="button" className={`nyt-ghost npl-mic${dictating ? " live" : ""}`} aria-pressed={dictating} aria-label={dictating ? tr("common.stopDictation") : tr("plans.dictate")} title={dictating ? tr("common.stopDictation") : tr("plans.dictate")} onClick={() => (dictating ? stop() : start())}><AppIcon name={dictating ? "stop" : "microphone"} size={16} /></button>;
}

function Composer({ projects, busy, onPropose }) {
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    if (await onPropose({ text, projectId: projectId || null })) setText("");
  };
  return <form className="npl-compose" onSubmit={submit}>
    <label className="nyt-field" htmlFor="npl-request"><span>{tr("plans.describeJob")}</span></label>
    <div className="npl-request">
      <textarea id="npl-request" rows={4} value={text} placeholder={tr("plans.requestPlaceholder")} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event); }} />
      <Mic onText={(said) => setText((value) => (value.trim() ? `${value.trimEnd()} ${said}` : said))} />
    </div>
    <div className="npl-compose-row">
      <select aria-label={tr("plans.project")} value={projectId} onChange={(event) => setProjectId(event.target.value)}>
        <option value="">{tr("plans.noProject")}</option>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      <button type="submit" className="nyt-primary" disabled={!text.trim() || busy}>{busy ? tr("plans.planning") : tr("plans.proposePlan")}</button>
    </div>
  </form>;
}

function EngineSelect({ engines, engine, model, onChange, label }) {
  const current = engines.find((item) => item.id === engine);
  return <div className="npl-engine">
    {engine && hasEngineLogo(engine) ? <EngineLogo id={engine} size={16} /> : null}
    <select aria-label={label || tr("plans.engine")} value={engine || ""} onChange={(event) => onChange({ engine: event.target.value || null, model: null })}>
      {!current && <option value="">{engine ? tr("plans.engineUnavailable", engineName(engine)) : tr("plans.pickEngine")}</option>}
      {engines.map((item) => <option key={item.id} value={item.id} disabled={!item.available}>{engineOption(item)}</option>)}
    </select>
    {current?.models?.length ? <select aria-label={tr("plans.model")} value={model || ""} onChange={(event) => onChange({ engine, model: event.target.value || null })}>
      <option value="">{tr("plans.defaultModel")}</option>
      {current.models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select> : null}
  </div>;
}

function PartEditor({ part, index, parts, engines, onChange, onRemove }) {
  const others = parts.filter((item) => item.id !== part.id);
  const toggle = (id) => onChange({ dependsOn: part.dependsOn.includes(id) ? part.dependsOn.filter((dep) => dep !== id) : [...part.dependsOn, id] });
  return <li className="npl-part">
    <div className="npl-part-head">
      <span className="npl-index" aria-hidden="true">{index + 1}</span>
      <input aria-label={tr("plans.partTitle", index + 1)} value={part.title} onChange={(event) => onChange({ title: event.target.value })} />
      <button type="button" className="nyt-ghost npl-icon" aria-label={tr("plans.removePart", index + 1)} title={tr("plans.removePart", index + 1)} disabled={parts.length < 2} onClick={onRemove}><AppIcon name="close" size={14} /></button>
    </div>
    <textarea aria-label={tr("plans.partScope", index + 1)} rows={2} value={part.scope} onChange={(event) => onChange({ scope: event.target.value })} />
    <div className="npl-part-foot">
      {others.length ? <div className="npl-deps" role="group" aria-label={tr("plans.needs")}>
        <span>{tr("plans.after")}</span>
        {others.map((item) => <button type="button" key={item.id} className={`npl-dep${part.dependsOn.includes(item.id) ? " on" : ""}`} aria-pressed={part.dependsOn.includes(item.id)} title={item.title} onClick={() => toggle(item.id)}>{parts.indexOf(item) + 1}</button>)}
      </div> : <span />}
      <EngineSelect engines={engines} engine={part.engine} model={part.model} label={tr("plans.engineFor", index + 1)} onChange={onChange} />
    </div>
  </li>;
}

function ScheduleFields({ schedule, onChange }) {
  const set = (patch) => onChange({ ...schedule, ...patch });
  return <section className="npl-schedule" aria-labelledby="npl-when">
    <span className="npl-legend" id="npl-when">{tr("plans.when")}</span>
    <div className="npl-modes" role="radiogroup" aria-labelledby="npl-when">
      {[["now", "play", tr("plans.startNow"), tr("plans.startNowHint")], ["window", "moon", tr("plans.overnight"), tr("plans.overnightHint")]].map(([mode, icon, label, hint]) => <label key={mode} className={schedule.mode === mode ? "active" : ""}>
        <input type="radio" name="npl-mode" checked={schedule.mode === mode} onChange={() => set(mode === "window" ? { mode, start: schedule.start || "23:00", end: schedule.end || "07:00" } : { mode })} />
        <AppIcon name={icon} size={16} /><span><b>{label}</b><small>{hint}</small></span>
      </label>)}
    </div>
    {schedule.mode === "window" && <div className="npl-window">
      <label className="nyt-field"><span>{tr("plans.from")}</span><input type="time" value={schedule.start} onChange={(event) => set({ start: event.target.value })} /></label>
      <label className="nyt-field"><span>{tr("plans.to")}</span><input type="time" value={schedule.end} onChange={(event) => set({ end: event.target.value })} /></label>
    </div>}
    <div className="npl-options">
      <label className="nyt-field npl-parallel"><span>{tr("plans.parallel")}</span>
        <select value={schedule.maxParallel || 2} onChange={(event) => set({ maxParallel: Number(event.target.value) })}>{[1, 2, 3, 4].map((count) => <option key={count} value={count}>{count}</option>)}</select>
      </label>
      <label className="nyt-check"><input type="checkbox" checked={schedule.allowFallback !== false} onChange={(event) => set({ allowFallback: event.target.checked })} /><span><b>{tr("plans.allowFallback")}</b><small>{tr("plans.allowFallbackHint")}</small></span></label>
      <label className="nyt-check"><input type="checkbox" checked={Boolean(schedule.autonomous)} onChange={(event) => set({ autonomous: event.target.checked })} /><span><b>{tr("plans.autonomous")}</b><small>{tr("plans.autonomousHint")}</small></span></label>
    </div>
  </section>;
}

function PlanEditor({ plan, engines, api, onChanged, onRemoved }) {
  const [draft, setDraft] = useState(() => ({ title: plan.title, parts: plan.parts, schedule: plan.schedule }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setDraft({ title: plan.title, parts: plan.parts, schedule: plan.schedule }); setError(""); }, [plan.id]);
  const setPart = (id, patch) => setDraft((value) => ({ ...value, parts: value.parts.map((part) => (part.id === id ? { ...part, ...patch } : part)) }));
  const removePart = (id) => setDraft((value) => ({ ...value, parts: value.parts.filter((part) => part.id !== id).map((part) => ({ ...part, dependsOn: part.dependsOn.filter((dep) => dep !== id) })) }));
  const addPart = () => setDraft((value) => ({ ...value, parts: [...value.parts, { id: newPartId(), title: "", scope: "", dependsOn: [], engine: engines.find((item) => item.available)?.id || null, model: null }] }));
  const body = () => JSON.stringify({ title: draft.title, parts: draft.parts.map(({ id, title, scope, dependsOn, engine, model }) => ({ id, title, scope, dependsOn, engine, model })), schedule: draft.schedule });
  const missing = draft.parts.some((part) => !part.engine || !engines.some((item) => item.id === part.engine && item.available));
  async function run(work) {
    setBusy(true); setError("");
    try { await work(); } catch (failure) { setError(failure.message || tr("plans.couldNotSave")); } finally { setBusy(false); }
  }
  const launch = () => run(async () => {
    await api(`/api/plans/${plan.id}`, { method: "PATCH", body: body() });
    const { plan: launched } = await api(`/api/plans/${plan.id}/launch`, { method: "POST", body: "{}" });
    onChanged(launched);
  });
  const save = () => run(async () => { const { plan: saved } = await api(`/api/plans/${plan.id}`, { method: "PATCH", body: body() }); onChanged(saved); });
  const discard = () => run(async () => { await api(`/api/plans/${plan.id}/cancel`, { method: "POST", body: "{}" }); onRemoved(plan.id); });
  return <section className="npl-editor" aria-label={tr("plans.reviewPlan")}>
    <div className="npl-editor-head">
      <input className="npl-title" aria-label={tr("plans.planTitle")} value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} />
      <small>{plan.source === "model" ? tr("plans.splitByModel") : tr("plans.splitBySentences")}</small>
    </div>
    <ol className="npl-parts">
      {draft.parts.map((part, index) => <PartEditor key={part.id} part={part} index={index} parts={draft.parts} engines={engines} onChange={(patch) => setPart(part.id, patch)} onRemove={() => removePart(part.id)} />)}
    </ol>
    <button type="button" className="nyt-link" onClick={addPart} disabled={draft.parts.length >= 12}>{tr("plans.addPart")}</button>
    <ScheduleFields schedule={draft.schedule} onChange={(schedule) => setDraft((value) => ({ ...value, schedule }))} />
    {error && <p className="nyt-error" role="alert">{error}</p>}
    {missing && <p className="nyt-warn">{tr("plans.pickEngineEach")}</p>}
    <div className="nyt-actions npl-launch">
      <button type="button" className="nyt-danger" disabled={busy} onClick={discard}>{tr("plans.discard")}</button>
      <button type="button" className="nyt-ghost" disabled={busy} onClick={save}>{tr("plans.saveDraft")}</button>
      <button type="button" className="nyt-primary" disabled={busy || missing} onClick={launch}>{draft.schedule.mode === "window" ? tr("plans.scheduleTonight") : tr("plans.launch")}</button>
    </div>
  </section>;
}

function Replan({ part, engines, onRetry }) {
  const [scope, setScope] = useState(part.scope);
  const [choice, setChoice] = useState({ engine: part.engine, model: part.model });
  return <div className="npl-replan">
    <textarea aria-label={tr("plans.newScope")} rows={2} value={scope} onChange={(event) => setScope(event.target.value)} />
    <div className="npl-replan-row">
      <EngineSelect engines={engines} engine={choice.engine} model={choice.model} onChange={setChoice} />
      <button type="button" className="nyt-primary" onClick={() => onRetry({ scope, ...choice })}>{tr("plans.retryPart")}</button>
    </div>
  </div>;
}

function LivePart({ part, index, parts, engines, technical, onRetry, onOpenAgent, onOpenTask }) {
  const [replanning, setReplanning] = useState(false);
  const after = part.dependsOn.map((dep) => parts.findIndex((item) => item.id === dep) + 1).filter(Boolean);
  return <li className={`npl-live-part ${part.state}`}>
    <span className={`npl-dot ${part.state}`} aria-hidden="true" />
    <div className="npl-live-main">
      <div className="npl-live-title"><span className="npl-index">{index + 1}</span><strong>{part.title}</strong></div>
      <div className="npl-meta">
        <span className="npl-state">{PART_STATE[part.state]?.() || part.state}</span>
        {part.engine && <span className="npl-engine-tag">{hasEngineLogo(part.engine) ? <EngineLogo id={part.engine} size={12} /> : null}{engineName(part.engine)}</span>}
        {after.length ? <span>{tr("plans.afterParts", after.join(", "))}</span> : null}
        {technical && part.branch && <span className="nyt-mono npl-branch"><AppIcon name="branch" size={12} />{part.branch}</span>}
        {technical && part.pr?.number ? <span className="nyt-mono">#{part.pr.number}</span> : null}
        {part.attempts > 1 && <span>{tr("plans.attempt", part.attempts)}</span>}
      </div>
      {["failed", "skipped"].includes(part.state) && part.error && <p className="npl-error">{errorText(part)}</p>}
      {replanning && <Replan part={part} engines={engines} onRetry={async (changes) => { if (await onRetry(part.id, changes)) setReplanning(false); }} />}
    </div>
    <div className="npl-live-actions">
      {part.sessionId && onOpenAgent && <button type="button" className="nyt-ghost" onClick={() => onOpenAgent(part.sessionId)}>{tr("plans.openAgent")}</button>}
      {part.todoId && onOpenTask && <button type="button" className="nyt-ghost" onClick={() => onOpenTask(part.todoId)}>{tr("plans.openTask")}</button>}
      {["failed", "skipped"].includes(part.state) && !replanning && <button type="button" className="nyt-ghost" onClick={() => setReplanning(true)}>{tr("plans.replan")}</button>}
    </div>
  </li>;
}

function Summary({ summary }) {
  const title = { morning: tr("plans.morningSummary"), finished: tr("plans.finishedSummary"), attention: tr("plans.attentionSummary") }[summary.kind] || tr("plans.summary");
  return <section className="npl-summary" aria-label={title}>
    <strong>{title} · {clock(Date.parse(summary.at))}</strong>
    <p>{tr("plans.summaryCounts", summary.done.length, summary.failed.length, summary.open.length)}</p>
    {summary.failed.length ? <ul>{summary.failed.map((item) => <li key={item.title}>{item.title}{item.error ? ` — ${errorText(item)}` : ""}</li>)}</ul> : null}
    {summary.pauses?.length ? <p className="nyt-muted">{trCount(summary.pauses.length, "plans.quotaPauses1", "plans.quotaPauses")}</p> : null}
  </section>;
}

function PlanLive({ plan, engines, technical, api, onChanged, onOpenAgent, onOpenTask }) {
  const [error, setError] = useState("");
  const live = LIVE.has(plan.state);
  async function act(path, body = {}) {
    setError("");
    try { const result = await api(`/api/plans/${plan.id}${path}`, { method: "POST", body: JSON.stringify(body) }); onChanged(result.plan); return true; } catch (failure) { setError(failure.message); return false; }
  }
  const total = plan.parts.length;
  const done = doneCount(plan);
  const summary = plan.summaries?.at(-1);
  return <section className="npl-live" aria-label={plan.title}>
    <div className="npl-live-head">
      <div className="npl-live-heading">
        <strong>{plan.title}</strong>
        <small><span className={`npl-chip ${plan.state}`}>{PLAN_STATE[plan.state]?.()}</span>{planStatusLine(plan)}{windowLine(plan) && <span className="npl-window-line"><AppIcon name="moon" size={13} />{windowLine(plan)}</span>}</small>
      </div>
      {live && <div className="nyt-actions">
        {plan.state === "paused" && plan.pauseReason === "manual"
          ? <button type="button" className="nyt-ghost" onClick={() => act("/resume")}><AppIcon name="play" size={14} />{tr("plans.resume")}</button>
          : <button type="button" className="nyt-ghost" onClick={() => act("/pause")}><AppIcon name="pause" size={14} />{tr("plans.pause")}</button>}
        <button type="button" className="nyt-danger" onClick={() => act("/cancel")}>{tr("plans.cancelPlan")}</button>
      </div>}
    </div>
    <div className="npl-bar" role="progressbar" aria-label={tr("plans.progressLabel")} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><span style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
    {error && <p className="nyt-error" role="alert">{error}</p>}
    {summary && <Summary summary={summary} />}
    <ol className="npl-live-parts">
      {plan.parts.map((part, index) => <LivePart key={part.id} part={part} index={index} parts={plan.parts} engines={engines} technical={technical} onOpenAgent={onOpenAgent} onOpenTask={onOpenTask} onRetry={(partId, changes) => act(`/parts/${partId}/retry`, changes)} />)}
    </ol>
    <p className="nyt-muted npl-request-echo">{plan.request}</p>
  </section>;
}

function PlanRow({ plan, selected, onSelect }) {
  const total = plan.parts.length;
  return <li>
    <button type="button" className={`npl-row${selected ? " active" : ""}`} aria-current={selected ? "true" : undefined} onClick={() => onSelect(plan.id)}>
      <span className={`npl-dot ${plan.state}`} aria-hidden="true" />
      <span className="npl-row-text"><strong>{plan.title}</strong><small>{planStatusLine(plan)}</small></span>
      <span className="npl-row-count">{doneCount(plan)}/{total}</span>
    </button>
  </li>;
}

export default function PlansView({ api, projects = [], technical: technicalOverride, initialPlanId = null, onOpenAgent = null, onOpenTask = null }) {
  // Developer profiles see branches and PR numbers; others the same plan without git detail.
  const persona = usePersona();
  const technical = technicalOverride ?? persona.technical;
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(initialPlanId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const load = useCallback(async () => {
    try { const next = await api("/api/plans"); if (alive.current) { setData(next); setError(""); } } catch (failure) { if (alive.current) setError(failure.message || tr("plans.couldNotLoad")); }
  }, [api]);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  // Fast refresh only while parts are moving; a plan waiting for tonight needs no 5 s poll.
  const anyLive = Boolean(data?.plans?.some((plan) => LIVE.has(plan.state) && (plan.state !== "waiting" || plan.parts.some((part) => ACTIVE_PART.has(part.state)))));
  useEffect(() => {
    const timer = setInterval(load, anyLive ? 5_000 : 30_000);
    return () => clearInterval(timer);
  }, [load, anyLive]);
  useEffect(() => { if (initialPlanId) setSelected(initialPlanId); }, [initialPlanId]);

  const plans = data?.plans || [];
  const engines = data?.engines || [];
  const current = useMemo(() => plans.find((plan) => plan.id === selected) || null, [plans, selected]);
  const replace = (plan) => setData((value) => ({ ...value, plans: value.plans.some((item) => item.id === plan.id) ? value.plans.map((item) => (item.id === plan.id ? plan : item)) : [plan, ...value.plans] }));

  async function propose(input) {
    setBusy(true); setError("");
    try {
      const { plan } = await api("/api/plans/propose", { method: "POST", body: JSON.stringify(input) });
      replace(plan); setSelected(plan.id);
      return true;
    } catch (failure) { setError(failure.message || tr("plans.couldNotPlan")); return false; } finally { setBusy(false); }
  }

  return <div className={`nyt npl${current ? " has-plan" : ""}`}>
    <div className="npl-side">
      <Composer projects={projects} busy={busy} onPropose={propose} />
      {error && <p className="nyt-error" role="alert">{error}</p>}
      {!data && !error ? <div className="npl-skeleton" aria-busy="true" aria-label={tr("plans.loading")}><span /><span /><span /></div>
        : plans.length ? <ul className="npl-list" aria-label={tr("plans.yourPlans")}>{plans.map((plan) => <PlanRow key={plan.id} plan={plan} selected={plan.id === selected} onSelect={setSelected} />)}</ul>
          : <p className="nyt-empty">{tr("plans.empty")}</p>}
    </div>
    <div className="npl-main">
      {current ? <>
        <button type="button" className="nyt-link npl-back" onClick={() => setSelected(null)}>{tr("plans.allPlans")}</button>
        {current.state === "draft"
          ? <PlanEditor plan={current} engines={engines} api={api} onChanged={replace} onRemoved={(id) => { setData((value) => ({ ...value, plans: value.plans.filter((plan) => plan.id !== id) })); setSelected(null); }} />
          : <PlanLive plan={current} engines={engines} technical={technical} api={api} onChanged={replace} onOpenAgent={onOpenAgent} onOpenTask={onOpenTask} />}
      </> : <div className="npl-intro">
        <AppIcon name="sparkle" size={20} />
        <strong>{tr("plans.introTitle")}</strong>
        <p>{tr("plans.introText")}</p>
      </div>}
    </div>
  </div>;
}
