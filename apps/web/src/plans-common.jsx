// SPDX-License-Identifier: AGPL-3.0-only
// Shared bits of the Plans view: state names, clock, engine pickers and avatars, state pills and progress ring.
import React from "react";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { LOCALE, tr, trCount } from "./i18n.js";
import { isCalmState } from "./shell/state-words.js";

export const LIVE = new Set(["running", "waiting", "paused", "attention"]);
export const ACTIVE_PART = new Set(["running", "review"]);
const ENGINE_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
export const PLAN_STATE = {
  draft: () => tr("plans.stateDraft"), running: () => tr("plans.stateRunning"), waiting: () => tr("plans.stateWaiting"), paused: () => tr("plans.statePaused"),
  attention: () => tr("plans.stateAttention"), done: () => tr("plans.stateDone"), cancelled: () => tr("plans.stateCancelled"),
};
export const PART_STATE = {
  pending: () => tr("plans.partPending"), running: () => tr("plans.partRunning"), review: () => tr("plans.partReview"),
  done: () => tr("plans.partDone"), failed: () => tr("plans.partFailed"), skipped: () => tr("plans.partSkipped"),
};

const ERROR_TEXT = { "agent-stopped": () => tr("plans.errorAgentStopped"), "task-deleted": () => tr("plans.errorTaskDeleted") };
export const errorText = (item) => ERROR_TEXT[item.errorCode]?.() || item.error;
export const engineName = (id) => ENGINE_NAMES[id] || id;
export const clock = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
export const doneCount = (plan) => plan.parts.filter((part) => part.state === "done").length;
export function span(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? tr("plans.durationMinutes", minutes) : tr("plans.durationHours", Math.floor(minutes / 60), String(minutes % 60).padStart(2, "0"));
}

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
export function windowLine(plan) {
  if (plan.schedule?.mode !== "window" || !plan.schedule.start || !plan.schedule.end) return null;
  const time = (value) => { const [hours, minutes] = value.split(":").map(Number); return clock(new Date().setHours(hours, minutes || 0, 0, 0)); };
  return `${tr("plans.overnight")} ${time(plan.schedule.start)} – ${time(plan.schedule.end)}`;
}

export function EngineSelect({ engines, engine, model, onChange, label }) {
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

export function EngineAvatar({ id, size = 28 }) {
  return <span className="npl-avatar" style={{ "--npl-avatar": `${size}px` }} title={engineName(id)} aria-hidden="true">
    {id && hasEngineLogo(id) ? <EngineLogo id={id} size={Math.round(size * 0.58)} /> : (id || "?").slice(0, 1).toUpperCase()}
  </span>;
}

// Plan and part states in the shared calm-state vocabulary (shell/state-words.js).
const CALM_STATE_OF = { running: "working", done: "done" };

// Coloured pill with a dot; the dot breathes while work is moving.
// Calm states (running, done) show the dot alone: their word is for screen readers only.
export function StatePill({ state, children }) {
  const calm = Boolean(CALM_STATE_OF[state]) && isCalmState(CALM_STATE_OF[state]);
  return <span className={`npl-pill ${state}${calm ? " calm" : ""}`} title={calm ? String(children ?? "") : undefined}><i aria-hidden="true" />{calm ? <span className="ny-sr-only">{children}</span> : children}</span>;
}

// Done parts out of all, drawn as a ring in the plan's state colour.
export function ProgressRing({ done, total, state, size = 36 }) {
  const radius = (size - 4) / 2;
  const length = 2 * Math.PI * radius;
  const share = total ? done / total : 0;
  return <span className={`npl-ring ${state}`} style={{ width: size, height: size }} aria-hidden="true">
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
      <circle className="npl-ring-track" cx={size / 2} cy={size / 2} r={radius} />
      {done > 0 && <circle className="npl-ring-value" cx={size / 2} cy={size / 2} r={radius} strokeDasharray={`${length * share} ${length}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
    <b>{done}/{total}</b>
  </span>;
}
