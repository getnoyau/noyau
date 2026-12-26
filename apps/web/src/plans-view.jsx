// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./automations.css";
import "./plans.css";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { tr, trCount } from "./i18n.js";
import { useSpeechDictation } from "./use-speech-dictation.js";
import { usePersona } from "./use-persona.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { ACTIVE_PART, EngineSelect, LIVE, PLAN_STATE, ProgressRing, StatePill, doneCount, engineName, planStatusLine } from "./plans-common.jsx";
import { PlanLive } from "./plans-flow.jsx";
import { QuotaForecast } from "./quota-forecast.jsx";

export { planStatusLine };

const newPartId = () => `p${Math.random().toString(16).slice(2, 10)}`;
const PHONE = "(max-width: 760px)";

function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE).matches));
  useEffect(() => {
    const media = window.matchMedia?.(PHONE);
    if (!media) return undefined;
    const update = () => setNarrow(media.matches);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

function Mic({ onText }) {
  const { supported, dictating, start, stop } = useSpeechDictation(onText);
  if (!supported) return null;
  return <button type="button" className={`npl-tool npl-mic${dictating ? " live" : ""}`} aria-pressed={dictating} aria-label={dictating ? tr("common.stopDictation") : tr("plans.dictate")} title={dictating ? tr("common.stopDictation") : tr("plans.dictate")} onClick={() => (dictating ? stop() : start())}><AppIcon name={dictating ? "stop" : "microphone"} size={16} /></button>;
}

// Engines are picked per part from the quota left: the composer only says which ones are ready.
function EngineHint({ engines }) {
  const ready = engines.filter((engine) => engine.available);
  if (!ready.length) return null;
  return <span className="npl-engine-hint" title={ready.map((engine) => engineName(engine.id)).join(", ")}>
    <span className="npl-logos" aria-hidden="true">{ready.slice(0, 3).map((engine) => <span key={engine.id}>{hasEngineLogo(engine.id) ? <EngineLogo id={engine.id} size={12} /> : engineName(engine.id).slice(0, 1)}</span>)}</span>
    <small>{tr("plans.enginesAuto")}</small>
  </span>;
}

function Composer({ projects, engines, busy, onPropose, text, setText }) {
  const [projectId, setProjectId] = useState("");
  const field = useRef(null);
  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    if (await onPropose({ text, projectId: projectId || null })) setText("");
  };
  // The field grows with the request, up to a few lines.
  useEffect(() => { const element = field.current; if (!element) return; element.style.height = "auto"; element.style.height = `${Math.min(element.scrollHeight, 200)}px`; }, [text]);
  const project = projects.find((item) => item.id === projectId);
  return <form className="npl-compose" onSubmit={submit} aria-label={tr("plans.newPlan")}>
    <div className="npl-compose-head"><AppIcon name="sparkle" size={14} /><span>{tr("plans.newPlan")}</span><EngineHint engines={engines} /></div>
    <textarea ref={field} id="npl-request" rows={3} value={text} aria-label={tr("plans.describeJob")} placeholder={tr("plans.requestPlaceholder")} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event); }} />
    <div className="npl-compose-row">
      <label className={`npl-chip-select${project ? " set" : ""}`}>
        <AppIcon name="folder" size={13} />
        <select aria-label={tr("plans.project")} value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">{tr("plans.noProject")}</option>
          {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <AppIcon name="chevron" size={12} />
      </label>
      <span className="npl-compose-end">
        <Mic onText={(said) => setText((value) => (value.trim() ? `${value.trimEnd()} ${said}` : said))} />
        <button type="submit" className="npl-send" disabled={!text.trim() || busy}>{busy ? tr("plans.planning") : tr("plans.proposePlan")}<AppIcon name="arrowUp" size={14} /></button>
      </span>
    </div>
  </form>;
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
    <button type="button" className="npl-add" onClick={addPart} disabled={draft.parts.length >= 12}>{tr("plans.addPart")}</button>
    <ScheduleFields schedule={draft.schedule} onChange={(schedule) => setDraft((value) => ({ ...value, schedule }))} />
    {error && <p className="nyt-error" role="alert">{error}</p>}
    {missing && <p className="nyt-warn">{tr("plans.pickEngineEach")}</p>}
    {draft.parts.length > 1 && <QuotaForecast api={api} agents={draft.parts.length} />}
    <div className="nyt-actions npl-launch">
      <button type="button" className="nyt-danger" disabled={busy} onClick={discard}>{tr("plans.discard")}</button>
      <button type="button" className="nyt-ghost" disabled={busy} onClick={save}>{tr("plans.saveDraft")}</button>
      <button type="button" className="nyt-primary" disabled={busy || missing} onClick={launch}>{draft.schedule.mode === "window" ? tr("plans.scheduleTonight") : tr("plans.launch")}</button>
    </div>
  </section>;
}

// Next thing the plan does, for its row in the list.
function nextLine(plan) {
  if (plan.state === "running") {
    const running = plan.parts.filter((part) => ACTIVE_PART.has(part.state)).length;
    return running ? trCount(running, "plans.partsMoving1", "plans.partsMoving") : planStatusLine(plan);
  }
  return planStatusLine(plan);
}

function PlanRow({ plan, selected, onSelect }) {
  return <li>
    <button type="button" className={`npl-row ${plan.state}${selected ? " active" : ""}`} aria-current={selected ? "true" : undefined} onClick={() => onSelect(plan.id)}>
      <ProgressRing done={doneCount(plan)} total={plan.parts.length} state={plan.state} />
      <span className="npl-row-text">
        <strong>{plan.title}</strong>
        <small><StatePill state={plan.state}>{PLAN_STATE[plan.state]?.()}</StatePill><span>{nextLine(plan)}</span></small>
      </span>
      {plan.schedule?.mode === "window" && <AppIcon name="moon" size={14} />}
    </button>
  </li>;
}

function Empty({ onExample }) {
  return <div className="npl-empty">
    <span className="npl-empty-icon"><AppIcon name="moon" size={18} /></span>
    <strong>{tr("plans.emptyTitle")}</strong>
    <p>{tr("plans.empty")}</p>
    <button type="button" className="npl-example" onClick={onExample}><small>{tr("plans.tryExample")}</small><span>{tr("plans.exampleRequest")}</span></button>
  </div>;
}

export default function PlansView({ api, projects = [], technical: technicalOverride, initialPlanId = null, onOpenAgent = null, onOpenTask = null }) {
  // Developer profiles see branches and PR numbers; others the same plan without git detail.
  const persona = usePersona();
  const technical = technicalOverride ?? persona.technical;
  const narrow = useNarrow();
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(initialPlanId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [request, setRequest] = useState("");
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
  // On a phone the plan opens as a sheet over the list: back closes it.
  useBackLayer(narrow && Boolean(current), () => setSelected(null));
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
      <Composer projects={projects} engines={engines} busy={busy} onPropose={propose} text={request} setText={setRequest} />
      {error && <p className="nyt-error" role="alert">{error}</p>}
      {!data && !error ? <div className="npl-skeleton" aria-busy="true" aria-label={tr("plans.loading")}>{[0, 1, 2].map((key) => <span key={key}><i /><b /></span>)}</div>
        : plans.length ? <section className="npl-list-wrap" aria-labelledby="npl-list-title">
          <div className="npl-list-head"><span id="npl-list-title">{tr("plans.yourPlans")}</span><small>{plans.length}</small></div>
          <ul className="npl-list" aria-label={tr("plans.yourPlans")}>{plans.map((plan) => <PlanRow key={plan.id} plan={plan} selected={plan.id === selected} onSelect={setSelected} />)}</ul>
        </section>
          : data ? <Empty onExample={() => { setRequest(tr("plans.exampleRequest")); document.getElementById("npl-request")?.focus(); }} /> : null}
    </div>
    {current && narrow && <div className="npl-scrim" aria-hidden="true" onClick={() => setSelected(null)} />}
    <div className="npl-main">
      {current ? <>
        <div className="npl-sheet-bar"><button type="button" className="npl-back" onClick={() => setSelected(null)}>{tr("plans.allPlans")}</button></div>
        {current.state === "draft"
          ? <PlanEditor plan={current} engines={engines} api={api} onChanged={replace} onRemoved={(id) => { setData((value) => ({ ...value, plans: value.plans.filter((plan) => plan.id !== id) })); setSelected((shown) => (shown === id ? null : shown)); }} />
          : <PlanLive plan={current} engines={engines} technical={technical} api={api} projects={projects} onChanged={replace} onOpenAgent={onOpenAgent} onOpenTask={onOpenTask} />}
      </> : <div className="npl-intro">
        <span className="npl-empty-icon"><AppIcon name="sparkle" size={18} /></span>
        <strong>{tr("plans.introTitle")}</strong>
        <p>{tr("plans.introText")}</p>
      </div>}
    </div>
  </div>;
}
