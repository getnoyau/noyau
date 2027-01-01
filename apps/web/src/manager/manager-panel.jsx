// SPDX-License-Identifier: AGPL-3.0-only
import "./manager-panel.css";
import React, { useMemo, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { LOCALE, tr } from "../i18n.js";
import { LEVEL_LABELS, MEASURE_REASONS, modelLabel } from "../mission-form.jsx";
import { relativeToNow, upcomingDate } from "../relative-date.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { autonomyStatus, budgetReading, cadenceName, cadenceOptions, reviewMessageId } from "./manager-model.js";

const PROVIDERS = [["claude", "Claude"], ["codex", "Codex"]];
const percentText = (value) => Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const fullDate = (at) => new Date(at).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" });

function BudgetMeter({ name, budget }) {
  const { percent, cap, fillPercent, level } = budgetReading(budget);
  const isMeasured = percent !== null;
  const reason = MEASURE_REASONS[budget.reason]?.() || tr("manager.budgetUnknown");
  return <div className={`nymg-meter${level ? ` is-${level}` : " is-unknown"}`} title={isMeasured ? tr("manager.budgetHint", upcomingDate(Date.parse(budget.resetsAt))) : tr("manager.budgetNotMeasured", reason)}>
    <span>{name}</span>
    <i aria-hidden="true"><b style={{ width: `${isMeasured && percent > 0 ? Math.max(fillPercent, 4) : 0}%` }}/></i>
    <small>{isMeasured ? tr("autonomy.of", percentText(percent), percentText(cap)) : "—"}</small>
  </div>;
}

const reviewCost = (review) => (review.percent === null || review.percent === undefined ? null : tr("manager.reviewCost", percentText(review.percent)));
const reviewResult = (review) => {
  if (!review.findings) return review.summary || tr("manager.nothingFound");
  if (!review.findings.length) return tr("manager.nothingFound");
  return tr(review.findings.length > 1 ? "manager.findings" : "manager.finding", review.findings.length);
};

function LastReview({ mission, messages, onShowMessage }) {
  const [last, ...earlier] = mission.cycles;
  const messageId = useMemo(() => reviewMessageId(messages, last?.findings), [messages, last]);
  if (!last) return <section className="nymg-block">
    <h4>{tr("manager.lastReview")}</h4>
    <p className="nymg-empty">{mission.running ? tr("manager.firstReviewRunning") : tr("manager.noReviewYet")}</p>
  </section>;
  return <section className="nymg-block">
    <h4>{tr("manager.lastReview")}<small title={fullDate(last.finishedAt)}>{[relativeToNow(last.finishedAt), reviewCost(last)].filter(Boolean).join(" · ")}</small></h4>
    {last.findings?.length
      ? <ol className="nymg-findings">{last.findings.map((title) => <li key={title}>{title}</li>)}</ol>
      : <p className="nymg-empty">{reviewResult(last)}</p>}
    {messageId && <button type="button" className="nymg-button nymg-show" onClick={() => onShowMessage(messageId)}>{tr("manager.showFindings")}</button>}
    {earlier.length > 0 && <ul className="nymg-earlier" aria-label={tr("manager.earlierReviews")}>
      {earlier.map((review) => <li key={review.n}><span>{reviewResult(review)}</span><small title={fullDate(review.finishedAt)}>{relativeToNow(review.finishedAt)}</small></li>)}
    </ul>}
  </section>;
}

// The bar above a project manager's conversation: role, state and next review, then its settings and last findings.
// isSheet: the content of a phone's sheet, whose title is the role; the two actions carry their names and the details are open.
export function ManagerPanel({ session, autonomy, messages, error, isBusy, isDisabled, onPatch, onReview, onTogglePause, onShowMessage, isSheet = false, children }) {
  const [isOpen, setIsOpen] = useState(isSheet);
  const { mission } = autonomy;
  const status = autonomyStatus(autonomy);
  const budget = mission.budgets[autonomy.assistant];
  const projectName = session.project?.name;
  const isReviewBlocked = isDisabled || isBusy || mission.running || mission.requested || autonomy.paused || mission.budgetState?.status === "capped";
  const pauseLabel = autonomy.paused ? tr("common.resume") : tr("common.pause");
  const levels = autonomy.allowedLevels?.length ? autonomy.allowedLevels : Object.keys(LEVEL_LABELS);
  return <section className={`nymg-panel${isSheet ? " is-sheet" : ""}`} data-tone={status.tone} aria-label={tr("manager.role")}>
    <div className="nymg-head">
      {!isSheet && <button type="button" className="nymg-main" aria-expanded={isOpen} onClick={() => setIsOpen((value) => !value)} title={isOpen ? tr("autonomy.hideDetails") : tr("manager.showDetails")}>
        <span className="nymg-mark" aria-hidden="true"><AppIcon name="manager" size={16}/></span>
        <span className="nymg-copy">
          <strong>{projectName ? tr("manager.roleOf", projectName) : tr("manager.role")}</strong>
          <small role="status" title={status.at ? fullDate(status.at) : undefined}><i aria-hidden="true"/><span>{status.label}</span></small>
        </span>
        <AppIcon name="chevron-down" size={16}/>
      </button>}
      {budget && !isSheet && <BudgetMeter name={tr("common.budget")} budget={budget}/>}
      <button type="button" className="nymg-button nymg-review" disabled={isReviewBlocked} onClick={onReview} aria-label={tr("projects.managerReviewNow")} title={tr("projects.managerReviewNow")}><AppIcon name="play" size={14}/><span>{tr("projects.managerReviewNow")}</span></button>
      <button type="button" className="nymg-button nymg-icon" disabled={isDisabled || isBusy} onClick={onTogglePause} aria-label={pauseLabel} title={autonomy.paused ? tr("manager.resumeHint") : tr("manager.pauseHint")}><AppIcon name={autonomy.paused ? "refresh" : "pause"} size={14}/>{isSheet && <span>{pauseLabel}</span>}</button>
    </div>
    {(error || autonomy.lastError) && <p className="nymg-error" role="alert">{error || autonomy.lastError}</p>}
    {isOpen && <div className="nymg-details">
      <LastReview mission={mission} messages={messages} onShowMessage={onShowMessage}/>
      <div className="nymg-block nymg-settings">
        <div className="nymg-row">
          <span>{tr("projects.managerCadence")}</span>
          <MenuSelect label={tr("projects.managerCadence")} value={mission.cadenceHours} disabled={isDisabled} trigger={cadenceName(mission.cadenceHours)} options={cadenceOptions(mission.cadenceHours)} onChange={(cadenceHours) => onPatch({ mission: { cadenceHours } })}/>
        </div>
        <div className="nymg-row" title={tr("projects.managerLevelHint")}>
          <span>{tr("autonomy.intelligence")}</span>
          <MenuSelect label={tr("autonomy.intelligence")} value={autonomy.level} disabled={isDisabled || levels.length < 2} options={levels.map((level) => ({ value: level, label: `${LEVEL_LABELS[level]()} · ${modelLabel(autonomy.assistant, level)}` }))} onChange={(level) => onPatch({ level })}/>
        </div>
        <div className="nymg-budgets" role="group" aria-label={tr("autonomy.weeksBudget")}>
          <span>{tr("manager.weeklyBudget")}</span>
          {PROVIDERS.filter(([id]) => mission.budgets[id]).map(([id, name]) => <BudgetMeter key={id} name={name} budget={mission.budgets[id]}/>)}
          {mission.forecast?.status === "ok" && <small className={mission.forecast.percent > mission.forecast.cap ? "is-over" : ""}>{tr("manager.forecast", percentText(mission.forecast.percent))}</small>}
        </div>
      </div>
      <p className={`nymg-note${session.yolo === false ? " is-warning" : ""}`}>{session.yolo === false ? tr("manager.noFullPermissions") : tr("manager.goNeeded")}</p>
      {children}
    </div>}
  </section>;
}
