// SPDX-License-Identifier: AGPL-3.0-only
// Git tracking of a board task: branch, PR, size, CI, review and merge commit for developers, plain progress for everyone else.
import React, { useEffect, useState } from "react";
import { tr } from "../../i18n.js";
import { api } from "../../app/api.js";
import { AppIcon } from "../../app-icon.jsx";
import "./task-board.css";

const REFRESH_MS = 60_000;
const summaries = new Map();
const listeners = new Map();

export const hasGitLink = (todo) => Boolean(todo?.branch || todo?.pr?.number || todo?.commit);
const gitKey = (todo) => [todo.id, todo.branch || "", todo.pr?.number || "", todo.pr?.state || "", todo.commit || "", todo.status || ""].join("|");

// One request per task and state, shared by every card and row that shows it; kept so a revisit paints at once.
async function load(todo, key) {
  const entry = summaries.get(todo.id);
  if (entry?.pending) return;
  summaries.set(todo.id, { ...entry, pending: true });
  let git = entry?.git || null;
  try { git = (await api(`/api/todos/${encodeURIComponent(todo.id)}/git`))?.git || null; } catch {}
  summaries.set(todo.id, { git, key, at: Date.now(), pending: false });
  for (const listener of listeners.get(todo.id) || []) listener(git);
}

export function useTaskGit(todo, { enabled = true } = {}) {
  const linked = enabled && hasGitLink(todo);
  const key = linked ? gitKey(todo) : "";
  const [git, setGit] = useState(() => (linked ? summaries.get(todo.id)?.git || null : null));
  useEffect(() => {
    if (!linked) { setGit(null); return undefined; }
    const id = todo.id;
    const set = listeners.get(id) || new Set();
    set.add(setGit);
    listeners.set(id, set);
    const entry = summaries.get(id);
    if (entry?.git) setGit(entry.git);
    const refresh = () => {
      const current = summaries.get(id);
      if (document.visibilityState !== "hidden" && (!current || current.key !== key || Date.now() - current.at > REFRESH_MS)) void load(todo, key);
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS / 2);
    document.addEventListener("visibilitychange", refresh);
    return () => { set.delete(setGit); clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [linked, key]);
  return git;
}

// Stage from what the task alone says, until the server answer arrives (and when git is unreachable).
export function fallbackStage(todo) {
  const state = todo?.pr?.state;
  if (state === "MERGED") return "merged";
  if (state === "CLOSED") return "closed";
  if (["changes", "exhausted"].includes(todo?.aiReview?.state)) return "changes-requested";
  if (todo?.aiReview?.state === "running") return "checking";
  if (state === "DRAFT") return "draft";
  if (state === "OPEN") return "in-review";
  return todo?.branch || todo?.commit ? "started" : "none";
}

const STAGE = {
  started: { tone: "info", label: () => tr("board.stageStarted") },
  working: { tone: "info", label: () => tr("board.stageWorking") },
  draft: { tone: "info", label: () => tr("board.stageDraft") },
  checking: { tone: "pending", label: () => tr("board.stageChecking") },
  "in-review": { tone: "review", label: () => tr("board.stageInReview") },
  approved: { tone: "ok", label: () => tr("board.stageApproved") },
  "changes-requested": { tone: "warn", label: () => tr("board.stageChangesRequested") },
  "ci-failed": { tone: "bad", label: () => tr("board.stageNeedsFix") },
  merged: { tone: "ok", label: () => tr("board.stageShipped") },
  closed: { tone: "off", label: () => tr("board.stageStopped") },
};

export function stageInfo(stage) {
  return STAGE[stage] || null;
}

const PR_STATE = { OPEN: () => tr("board.prOpen"), DRAFT: () => tr("board.prDraft"), MERGED: () => tr("board.prMerged"), CLOSED: () => tr("board.prClosed") };
const REVIEW = {
  APPROVED: { tone: "ok", label: () => tr("board.reviewApproved") },
  CHANGES_REQUESTED: { tone: "warn", label: () => tr("board.reviewChanges") },
  REVIEW_REQUIRED: { tone: "pending", label: () => tr("board.reviewRequired") },
};

function Checks({ checks }) {
  if (!checks?.total) return null;
  const { state, passed, failed, total } = checks;
  const icon = state === "passed" ? "check" : state === "failed" ? "close" : "clock";
  const label = state === "passed" ? tr("board.ciPassed", passed, total) : state === "failed" ? tr("board.ciFailed", failed, total) : tr("board.ciRunning", passed, total);
  return <span className={`task-git-ci tone-${state === "passed" ? "ok" : state === "failed" ? "bad" : "pending"}`} title={label}><AppIcon name={icon} size={12} /><span>{`${passed}/${total}`}</span></span>;
}

function Lines({ additions, deletions }) {
  if (additions == null && deletions == null) return null;
  return <span className="task-git-lines" title={tr("board.linesChanged", additions || 0, deletions || 0)}><b>+{additions || 0}</b><i>−{deletions || 0}</i></span>;
}

// `detail`: the developer view; otherwise one plain-language step with no branch, PR or CI wording.
export function TaskGitStrip({ todo, git, detail }) {
  if (!hasGitLink(todo)) return null;
  const stage = git?.stage || fallbackStage(todo);
  const info = stageInfo(stage);
  if (!detail) {
    if (!info) return null;
    return <div className="task-git task-git-plain" data-stage={stage}><span className={`task-git-stage tone-${info.tone}`}><i />{info.label()}</span></div>;
  }
  const pr = git?.pr || (todo.pr?.number ? { number: todo.pr.number, url: todo.pr.url, state: todo.pr.state || "OPEN" } : null);
  const branch = git?.branch || todo.branch;
  const commit = git?.commit || todo.commit;
  const review = pr && pr.state !== "MERGED" && pr.state !== "CLOSED" ? REVIEW[pr.review] : null;
  const diff = !pr ? git?.diff : null;
  return (
    <div className="task-git" data-stage={stage} data-audit-dense="">
      {branch && <span className="task-git-branch" title={tr("task.branch", branch)}><AppIcon name="branch" size={12} /><span>{branch}</span></span>}
      <span className="task-git-facts">
        {pr && (pr.url
          ? <a className={`task-git-pr pr-${String(pr.state).toLowerCase()}`} href={pr.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} title={PR_STATE[pr.state]?.() || ""}>#{pr.number}</a>
          : <span className={`task-git-pr pr-${String(pr.state).toLowerCase()}`} title={PR_STATE[pr.state]?.() || ""}>#{pr.number}</span>)}
        {pr && <Lines additions={pr.additions} deletions={pr.deletions} />}
        {diff && <Lines additions={diff.additions} deletions={diff.deletions} />}
        {diff?.ahead > 0 && <span className="task-git-ahead" title={tr("board.commitsAhead", diff.ahead)}>{tr("board.commitsShort", diff.ahead)}</span>}
        {pr && pr.state !== "MERGED" && <Checks checks={pr.checks} />}
        {review && <span className={`task-git-review tone-${review.tone}`}>{review.label()}</span>}
        {pr?.state === "MERGED" && commit && <code className="task-git-commit" title={tr("board.mergedAs", commit)}>{String(commit).slice(0, 7)}</code>}
        {!pr && !diff && commit && <code className="task-git-commit" title={commit}>{String(commit).slice(0, 7)}</code>}
      </span>
    </div>
  );
}
