// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { api } from "../app/api.js";
import { Modal } from "../ui/modal.jsx";
import { tr, trCount } from "../i18n.js";
import "./task-review-badge.css";

const ENGINE_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const SEVERITIES = ["blocker", "major", "minor", "nit"];
const engineName = (reviewer) => (reviewer?.engine ? `${ENGINE_NAMES[reviewer.engine] || reviewer.engine}${reviewer.model ? ` · ${reviewer.model}` : ""}` : "");
const fixCount = (counts = {}) => (counts.blocker || 0) + (counts.major || 0) + (counts.minor || 0);

// Setup profile: developers see files, lines and engines; builder and team profiles get the same facts in plain words.
// Same contract as use-persona.js on feat/board-git-missions (html[data-persona] + noyau:persona event): swap for usePersona() once it lands.
function readPersona() {
  return typeof document === "undefined" ? "developer" : document.documentElement.dataset.persona || "developer";
}
export function useTechnicalView() {
  const [persona, setPersona] = useState(readPersona);
  useEffect(() => {
    const sync = (event) => setPersona(event?.detail || readPersona());
    window.addEventListener("noyau:persona", sync);
    return () => window.removeEventListener("noyau:persona", sync);
  }, []);
  return persona !== "builder" && persona !== "team";
}

function pillLabel(review, technical) {
  const fixes = fixCount(review.counts);
  if (review.state === "running") return tr(technical ? "taskReview.pillReviewing" : "taskReview.pillChecking");
  if (review.state === "approved") return tr(technical ? "taskReview.pillApproved" : "taskReview.pillOk");
  if (review.state === "changes") return technical ? tr("taskReview.pillChanges", fixes) : tr("taskReview.pillFixes");
  if (review.state === "exhausted") return tr(technical ? "taskReview.pillExhausted" : "taskReview.pillDecision");
  if (review.state === "failed") return tr("taskReview.pillFailed");
  return tr("taskReview.pillUnavailable");
}

function headline(review, technical) {
  if (review.state === "running") return tr("taskReview.headRunning");
  if (review.state === "approved") return tr(technical ? "taskReview.headApproved" : "taskReview.headOk");
  if (review.state === "changes") return tr(technical ? "taskReview.headChanges" : "taskReview.headFixes");
  if (review.state === "exhausted") return tr("taskReview.headExhausted", review.round);
  if (review.state === "failed") return tr("taskReview.headFailed");
  return tr("taskReview.headUnavailable");
}

// Compact chip on board cards and list rows; opens the findings drawer.
export function TaskReviewBadge({ todo }) {
  const technical = useTechnicalView();
  const [open, setOpen] = useState(false);
  const review = todo.aiReview;
  if (!review?.state) return null;
  return (
    <>
      <button type="button" className={`todo-pill-badge task-review-pill review-${review.state}`} data-testid="task-review-pill"
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}
        title={review.summary || headline(review, technical)}>
        <i aria-hidden="true" />
        <span>{pillLabel(review, technical)}</span>
      </button>
      {open && <TaskReviewDrawer todo={todo} technical={technical} onClose={() => setOpen(false)} />}
    </>
  );
}

function FindingList({ findings }) {
  const sorted = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return (
    <ol className="task-review-findings">
      {sorted.map((finding, index) => (
        <li key={`${finding.file}-${finding.line}-${index}`} className={`task-review-finding sev-${finding.severity}`}>
          <div className="task-review-finding-head">
            <span className="task-review-sev">{tr(`taskReview.sev.${finding.severity}`)}</span>
            {finding.file && <code className="task-review-loc">{finding.file}{finding.line ? `:${finding.line}${finding.endLine ? `-${finding.endLine}` : ""}` : ""}</code>}
          </div>
          <p>{finding.message}</p>
        </li>
      ))}
    </ol>
  );
}

export function TaskReviewDrawer({ todo, technical, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    api(`/api/todos/${encodeURIComponent(todo.id)}/review`).then((value) => { if (live) setData(value); }, (failure) => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [todo.id, todo.aiReview?.at]);
  const review = { ...todo.aiReview, ...(data?.review || {}) };
  const findings = data?.review?.findings || [];
  const fixes = fixCount(review.counts);
  const again = async () => {
    setBusy(true); setError("");
    try { await api(`/api/todos/${encodeURIComponent(todo.id)}/review`, { method: "POST", body: "{}" }); setAsked(true); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const canAsk = review.state !== "running" && !asked;
  return (
    <Modal open onClose={onClose} variant="drawer" size="md" eyebrow={tr("taskReview.eyebrow")} title={headline(review, technical)}
      className={`task-review-drawer review-${review.state}`}
      actions={canAsk ? [{ label: tr("taskReview.again"), onClick: again, busy, variant: "secondary" }] : undefined}>
      <div className="task-review-body" data-testid="task-review-drawer">
        <p className="task-review-task">{todo.text}</p>
        {review.summary && <p className="task-review-summary">{review.summary}</p>}
        {technical ? (
          <dl className="task-review-meta">
            {review.reviewer && <><dt>{tr("taskReview.reviewer")}</dt><dd>{engineName(review.reviewer)}</dd></>}
            <dt>{tr("taskReview.round")}</dt><dd>{tr("taskReview.roundOf", review.round, review.maxRounds)}</dd>
            {review.head && <><dt>{tr("taskReview.commit")}</dt><dd><code>{String(review.head).slice(0, 7)}</code>{review.branch ? <> · <code>{review.branch}</code></> : null}{review.base ? <> → <code>{review.base}</code></> : null}</dd></>}
          </dl>
        ) : (
          <p className="task-review-plain">
            {review.state === "changes" ? trCount(fixes, "taskReview.plainFixOne", "taskReview.plainFixMany")
              : review.state === "approved" ? tr("taskReview.plainOk")
                : review.state === "exhausted" ? tr("taskReview.plainExhausted") : null}
          </p>
        )}
        {review.mergeBlocked && <p className="task-review-lock" role="status">{tr(technical ? "taskReview.mergeLocked" : "taskReview.mergeLockedPlain")}</p>}
        {technical && findings.length > 0 && <FindingList findings={findings} />}
        {technical && data && !findings.length && review.state !== "running" && <p className="task-review-empty">{tr("taskReview.noFindings")}</p>}
        {asked && <p className="task-review-asked" role="status">{tr("taskReview.asked")}</p>}
        {error && <p className="task-review-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

// Project setting, in the task settings panel: off, suggest (runs, never blocks) or required (locks the merge).
export function TaskReviewSettings({ project, onSaveProject }) {
  const review = { mode: "off", maxRounds: 3, autoMerge: false, ...(project?.taskReview || {}) };
  const save = (change) => onSaveProject({ taskReview: { ...review, ...change } });
  return (
    <>
      <label>
        <span>{tr("taskReview.settingMode")}</span>
        <select value={review.mode} onChange={(event) => save({ mode: event.target.value })} data-testid="task-review-mode">
          <option value="off">{tr("taskReview.modeOff")}</option>
          <option value="suggest">{tr("taskReview.modeSuggest")}</option>
          <option value="required">{tr("taskReview.modeRequired")}</option>
        </select>
      </label>
      {review.mode !== "off" && (
        <>
          <label>
            <span>{tr("taskReview.settingRounds")}</span>
            <select value={String(review.maxRounds)} onChange={(event) => save({ maxRounds: Number(event.target.value) })}>
              {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          </label>
          <label className="task-settings-check">
            <input type="checkbox" checked={review.autoMerge} onChange={(event) => save({ autoMerge: event.target.checked })} />
            <span>{tr("taskReview.settingAutoMerge")}</span>
          </label>
          <p className="task-settings-hint">{tr("taskReview.settingHint")}</p>
        </>
      )}
    </>
  );
}
