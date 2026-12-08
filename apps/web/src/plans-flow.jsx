// SPDX-License-Identifier: AGPL-3.0-only
// A launched plan: header with its actions, the overnight strip, then its parts as a dependency flow.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { LOCALE, tr, trCount } from "./i18n.js";
import { EngineAvatar, EngineSelect, LIVE, PART_STATE, PLAN_STATE, StatePill, clock, doneCount, engineName, errorText, planStatusLine, span, windowLine } from "./plans-common.jsx";
import { fraction, groupStages, hourTicks, laneSlots, nightWindow, partSlots, pauseBands } from "./plans-night.js";

const MINUTE = 60_000;
const hourLabel = (at) => new Date(at).toLocaleTimeString(LOCALE, { hour: "numeric" });
const pct = (value) => `${(value * 100).toFixed(3)}%`;

function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), every); return () => clearInterval(timer); }, [every]);
  return now;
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

function timing(part, now) {
  const from = Date.parse(part.startedAt) || part.startedAt;
  if (!from) return null;
  const to = Date.parse(part.finishedAt) || part.finishedAt;
  if (to) return `${clock(from)} – ${clock(to)}`;
  return part.state === "running" ? tr("plans.runningFor", span(now - from)) : tr("plans.startedAt", clock(from));
}

function LivePart({ part, index, parts, engines, technical, now, onRetry, onOpenAgent, onOpenTask }) {
  const [replanning, setReplanning] = useState(false);
  const after = part.dependsOn.map((dep) => parts.findIndex((item) => item.id === dep) + 1).filter(Boolean);
  const failed = ["failed", "skipped"].includes(part.state);
  const when = timing(part, now);
  const actions = (part.sessionId && onOpenAgent) || (part.todoId && onOpenTask) || (failed && !replanning);
  return <li className={`npl-live-part ${part.state}`} data-part={part.id}>
    <div className="npl-card-head">
      <EngineAvatar id={part.engine} />
      <div className="npl-live-title"><span className="npl-index">{index + 1}</span><strong>{part.title}</strong></div>
      <StatePill state={part.state}>{PART_STATE[part.state]?.() || part.state}</StatePill>
    </div>
    {part.scope && part.scope !== part.title ? <p className="npl-scope">{part.scope}</p> : null}
    <div className="npl-meta">
      {part.engine && <span className="npl-engine-tag">{engineName(part.engine)}</span>}
      {when && <span className="npl-when"><AppIcon name="clock" size={12} />{when}</span>}
      {after.length ? <span className="npl-after">{tr("plans.afterParts", after.join(", "))}</span> : null}
      {part.attempts > 1 && <span>{tr("plans.attempt", part.attempts)}</span>}
    </div>
    {technical && (part.branch || part.pr?.number) ? <div className="npl-git">
      {part.branch && <span className="nyt-mono npl-branch" title={part.branch}><AppIcon name="branch" size={12} /><span>{part.branch}</span></span>}
      {part.pr?.number ? <span className={`nyt-mono npl-pr ${String(part.pr.state || "").toLowerCase()}`}>#{part.pr.number}</span> : null}
    </div> : null}
    {failed && part.error && <p className="npl-error">{errorText(part)}</p>}
    {replanning && <Replan part={part} engines={engines} onRetry={async (changes) => { if (await onRetry(part.id, changes)) setReplanning(false); }} />}
    {actions ? <div className="npl-live-actions">
      {part.sessionId && onOpenAgent && <button type="button" className="nyt-ghost" onClick={() => onOpenAgent(part.sessionId)}><AppIcon name="chat" size={13} />{tr("plans.openAgent")}</button>}
      {part.todoId && onOpenTask && <button type="button" className="nyt-ghost" onClick={() => onOpenTask(part.todoId)}><AppIcon name="task" size={13} />{tr("plans.openTask")}</button>}
      {failed && !replanning && <button type="button" className="nyt-ghost" onClick={() => setReplanning(true)}><AppIcon name="refresh" size={13} />{tr("plans.replan")}</button>}
    </div> : null}
  </li>;
}

const edgeState = (from, to) => (to.state === "running" ? "live" : from.state === "done" ? "done" : "idle");

// Parts by stage, top to bottom; lines join each part to the parts it waits for.
function Flow({ plan, ...props }) {
  const box = useRef(null);
  const [edges, setEdges] = useState([]);
  const stages = useMemo(() => groupStages(plan.parts), [plan.parts]);
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    const measure = () => {
      const base = root.getBoundingClientRect();
      // Rects are in zoomed pixels when the app zoom is on; the SVG draws in CSS pixels.
      const scale = root.offsetWidth ? base.width / root.offsetWidth : 1;
      const rect = (id) => root.querySelector(`[data-part="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const byId = new Map(plan.parts.map((part) => [part.id, part]));
      const next = [];
      for (const part of plan.parts) for (const dep of part.dependsOn) {
        const a = rect(dep), b = rect(part.id);
        if (!a || !b || b.top < a.bottom) continue;
        const x1 = (a.left + a.width / 2 - base.left) / scale, y1 = (a.bottom - base.top) / scale;
        const x2 = (b.left + b.width / 2 - base.left) / scale, y2 = (b.top - base.top) / scale;
        const bend = Math.max(12, (y2 - y1) / 2);
        next.push({ id: `${dep}>${part.id}`, d: `M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${(y1 + bend).toFixed(1)} ${x2.toFixed(1)} ${(y2 - bend).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`, state: edgeState(byId.get(dep), part) });
      }
      setEdges((value) => (JSON.stringify(value) === JSON.stringify(next) ? value : next));
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    root.querySelectorAll("[data-part]").forEach((card) => observer?.observe(card));
    return () => observer?.disconnect();
  }, [plan.parts]);
  return <div className="npl-flow" ref={box}>
    <svg className="npl-edges" aria-hidden="true">{edges.map((edge) => <path key={edge.id} d={edge.d} className={edge.state} />)}</svg>
    <ol className="npl-live-parts">
      {stages.map((group, stage) => <li key={stage} className="npl-stage" style={{ "--npl-cols": Math.min(group.length, 3) }}>
        <ul>{group.map(({ part, index }) => <LivePart key={part.id} part={part} index={index} parts={plan.parts} {...props} />)}</ul>
      </li>)}
    </ol>
  </div>;
}

function QuotaMeter({ engine }) {
  const left = engine.known ? Math.round(engine.remainingPercent) : null;
  const tone = !engine.available || (left != null && left < 15) ? "low" : left != null && left < 40 ? "mid" : "ok";
  return <span className={`npl-quota ${tone}`} title={engineName(engine.id)}>
    {hasEngineLogo(engine.id) ? <EngineLogo id={engine.id} size={14} /> : <b>{engineName(engine.id)}</b>}
    <i aria-hidden="true"><span style={{ width: `${left ?? 0}%` }} /></i>
    <small>{!engine.available ? tr("plans.quotaEmpty") : left == null ? tr("plans.quotaUnknown") : tr("plans.quotaLeft", left)}</small>
  </span>;
}

// The overnight window from start to end: what ran when, what is planned, quota pauses and now.
function NightStrip({ plan, night, engines, now }) {
  const slots = laneSlots(partSlots(plan, night, now));
  const lanes = Math.max(1, ...slots.map((slot) => slot.lane + 1));
  const bands = pauseBands(plan, night, now);
  const ticks = hourTicks(night);
  const phase = now < night.start ? "upcoming" : now < night.end ? "live" : "past";
  const title = { upcoming: tr("plans.nightUpcoming"), live: tr("plans.nightLive"), past: tr("plans.nightPast") }[phase];
  const status = phase === "upcoming" ? tr("plans.startsIn", span(night.start - now)) : phase === "live" ? tr("plans.timeLeft", span(night.end - now)) : tr("plans.windowClosed", clock(night.end));
  const used = new Set(plan.parts.map((part) => part.engine));
  const meters = engines.filter((engine) => used.has(engine.id));
  return <section className="npl-night" aria-label={title}>
    <div className="npl-night-head">
      <span className="npl-night-title"><AppIcon name="moon" size={14} />{title}</span>
      <small>{clock(night.start)} – {clock(night.end)} · {status}</small>
    </div>
    <div className="npl-night-track" style={{ "--npl-lanes": lanes }}>
      {ticks.map((at) => <i key={at} className="npl-tick" style={{ left: pct(fraction(night, at)) }} />)}
      {phase !== "upcoming" && <span className="npl-elapsed" style={{ width: pct(fraction(night, now)) }} />}
      {bands.map((band) => <span key={band.from} className="npl-band" style={{ left: pct(fraction(night, band.from)), width: pct(fraction(night, band.to) - fraction(night, band.from)) }} title={`${tr("plans.quotaPausedBand")} · ${clock(band.from)} – ${clock(band.to)}`} />)}
      {slots.map((slot) => <span key={slot.id} className={`npl-slot ${slot.state}${slot.planned ? " planned" : ""}`} style={{ left: pct(fraction(night, slot.from)), width: `max(24px, ${pct(fraction(night, slot.to) - fraction(night, slot.from))})`, "--npl-lane": slot.lane }}
        title={`${slot.index + 1}. ${plan.parts[slot.index].title} · ${clock(slot.from)} – ${clock(slot.to)}${slot.planned ? ` (${tr("plans.planned")})` : ""}`}>{slot.index + 1}</span>)}
      {phase === "live" && <span className="npl-now" style={{ left: pct(fraction(night, now)) }}><b>{tr("plans.now")} · {clock(now)}</b></span>}
    </div>
    <div className="npl-night-axis" aria-hidden="true">{ticks.map((at) => <span key={at} style={{ left: pct(fraction(night, at)) }}>{hourLabel(at)}</span>)}</div>
    {meters.length || bands.length ? <div className="npl-pacing">
      <span className="npl-legend">{tr("plans.quotaPacing")}</span>
      {meters.map((engine) => <QuotaMeter key={engine.id} engine={engine} />)}
      {bands.length ? <span className="npl-pacing-pauses"><i aria-hidden="true" />{trCount(bands.length, "plans.quotaPauses1", "plans.quotaPauses")}</span> : null}
    </div> : null}
  </section>;
}

// The morning summary; before it lands, the same card counts what the night has done so far.
function Summary({ summary, plan, night }) {
  const kind = summary?.kind || "morning";
  const title = { morning: tr("plans.morningSummary"), finished: tr("plans.finishedSummary"), attention: tr("plans.attentionSummary") }[kind] || tr("plans.summary");
  const counts = summary
    ? [summary.done.length, summary.failed.length, summary.open.length]
    : [doneCount(plan), plan.parts.filter((part) => part.state === "failed").length, plan.parts.filter((part) => !["done", "failed", "skipped"].includes(part.state)).length];
  const failed = summary?.failed || [];
  return <section className={`npl-summary ${summary ? kind : "pending"}`} aria-label={title}>
    <div className="npl-summary-head">
      <span><AppIcon name={kind === "attention" ? "alert" : "sun"} size={14} /><strong>{title}</strong></span>
      <small>{summary ? clock(Date.parse(summary.at)) : tr("plans.summaryAt", clock(night.end))}</small>
    </div>
    <dl className="npl-tiles">
      {[["done", tr("plans.summaryDone")], ["failed", tr("plans.summaryFailed")], ["left", tr("plans.summaryLeft")]].map(([key, label], index) => <div key={key} className={key}><dt>{label}</dt><dd>{counts[index]}</dd></div>)}
    </dl>
    {failed.length ? <ul>{failed.map((item) => <li key={item.title}>{item.title}{item.error ? ` — ${errorText(item)}` : ""}</li>)}</ul> : null}
    {summary?.pauses?.length ? <p className="nyt-muted">{trCount(summary.pauses.length, "plans.quotaPauses1", "plans.quotaPauses")}</p> : null}
  </section>;
}

export function PlanLive({ plan, engines, technical, api, projects = [], onChanged, onOpenAgent, onOpenTask }) {
  const [error, setError] = useState("");
  const now = useNow();
  const live = LIVE.has(plan.state);
  async function act(path, body = {}) {
    setError("");
    try { const result = await api(`/api/plans/${plan.id}${path}`, { method: "POST", body: JSON.stringify(body) }); onChanged(result.plan); return true; } catch (failure) { setError(failure.message); return false; }
  }
  const total = plan.parts.length;
  const done = doneCount(plan);
  const summary = plan.summaries?.at(-1);
  const night = nightWindow(plan, now);
  const project = projects.find((item) => item.id === plan.projectId);
  const status = plan.state === "running" || plan.state === "done" ? null : planStatusLine(plan);
  // A summary older than this window belongs to an earlier night: the card then counts tonight live.
  const nightSummary = summary && night && Date.parse(summary.at) >= night.start - 12 * 60 * MINUTE ? summary : null;
  return <section className="npl-live" aria-label={plan.title}>
    <div className="npl-live-head">
      <div className="npl-live-heading">
        <strong>{plan.title}</strong>
        <small>
          <StatePill state={plan.state}>{PLAN_STATE[plan.state]?.()}</StatePill>
          {status && <span>{status}</span>}
          {project && <span className="npl-tag"><AppIcon name="folder" size={12} />{project.name}</span>}
          {windowLine(plan) && <span className="npl-window-line"><AppIcon name="moon" size={12} />{windowLine(plan)}</span>}
        </small>
        {plan.request && <p className="npl-request-echo">{plan.request}</p>}
      </div>
      {live && <div className="npl-actions" role="group" aria-label={tr("plans.actions")}>
        {plan.state === "paused" && plan.pauseReason === "manual"
          ? <button type="button" onClick={() => act("/resume")}><AppIcon name="play" size={14} />{tr("plans.resume")}</button>
          : <button type="button" onClick={() => act("/pause")}><AppIcon name="pause" size={14} />{tr("plans.pause")}</button>}
        <button type="button" className="danger" onClick={() => act("/cancel")}><AppIcon name="close" size={14} />{tr("plans.cancelPlan")}</button>
      </div>}
    </div>
    <div className="npl-progress">
      <div className="npl-bar" role="progressbar" aria-label={tr("plans.progressLabel")} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        {plan.parts.map((part) => <span key={part.id} className={part.state} />)}
      </div>
      <small>{tr("plans.doneOf", done, total)}</small>
    </div>
    {error && <p className="nyt-error" role="alert">{error}</p>}
    {night ? <div className="npl-overnight">
      <NightStrip plan={plan} night={night} engines={engines} now={now} />
      <Summary summary={nightSummary || (now < night.start ? summary : null)} plan={plan} night={night} />
    </div> : summary ? <Summary summary={summary} plan={plan} night={null} /> : null}
    <Flow plan={plan} engines={engines} technical={technical} now={now} onOpenAgent={onOpenAgent} onOpenTask={onOpenTask} onRetry={(partId, changes) => act(`/parts/${partId}/retry`, changes)} />
  </section>;
}
