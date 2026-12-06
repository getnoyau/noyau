// SPDX-License-Identifier: AGPL-3.0-only
// Pull requests via gh: liste, sélecteur #, détail (CI, revues, fichiers vus), revue avec commentaires de ligne, fusion.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "./i18n.js";
import { CHECK_LABEL, REVIEW_LABEL, relativeTime } from "./git-utils.js";
import { DiffFile } from "./git-diff.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { SignInModal } from "./sign-in-modal.jsx";
import { feedbackMessage } from "../../../packages/shared/git-feedback.js";
import "./git-pr-picker.css";

const STATE_LABEL = { OPEN: "api.openFeminineState", CLOSED: "Closed", MERGED: "Merged" };
const HOST_LABEL = { github: "GitHub", gitlab: "GitLab" };
// The gh path supports everything; connected accounts say what their forge allows.
const FULL = { review: true, approve: true, requestChanges: true, lineComments: true, comment: true, mergeMethods: ["squash", "merge", "rebase"], autoMerge: true, viewed: true, close: true, draft: true, rerun: true };
const OWNER_ONLY = "This project uses its owner's Git account: only the owner can act on the remote repository.";

export function ChecksDot({ checks, size = 8 }) {
  const state = checks?.state || "none";
  return <i className={`git-checks-dot ${state}`} style={{ "--git-dot": `${size}px` }} title={tr(CHECK_LABEL[state])} aria-label={tr(CHECK_LABEL[state])}/>;
}

export function PrState({ pr }) {
  const state = pr.draft && pr.state === "OPEN" ? "DRAFT" : pr.state;
  return <span className={`git-pr-state ${String(state).toLowerCase()}`}>{state === "DRAFT" ? tr("common.draft") : tr(STATE_LABEL[state] || state)}</span>;
}

function GhMissing({ api, github, onRefresh }) {
  const [signing, setSigning] = useState(false);
  if (!github) return null;
  if (!github.installed) return <div className="git-callout"><b>{tr("git.githubCliNotInstalled")}</b><p>{tr("git.installGhListReviewMerge")}</p><code className="git-mono">https://cli.github.com</code></div>;
  if (!github.authenticated) return <div className="git-callout"><b>{tr("git.githubCliNotSigned")}</b><p>{tr("git.signGithubOneClick")}</p>
    <div className="git-callout-actions"><button type="button" className="git-button primary" onClick={() => setSigning(true)}>{tr("git.signGithub")}</button></div>
    {signing && <SignInModal api={api} engine="github" name="GitHub" onClose={() => setSigning(false)} onConnected={() => { void onRefresh?.(); }}/>}
  </div>;
  return null;
}

// Sélecteur réutilisable (panneau et composeur «#»): recherche distante, flèches, Entrée.
const PR_STATES = [["open", "api.openFemininePluralState"], ["merged", "misc.mergedFemininePlural"], ["closed", "api.closedFemininePlural"], ["all", "notes.allFemininePlural"]];
const EMPTY_TITLE = { open: "No open pull requests", merged: "No merged pull requests", closed: "No closed pull requests", all: "No pull requests on this repository" };

// Why the list could not load, in words the person can act on (the server tags gh's failures with a code).
function prFailure(error) {
  const code = error?.body?.code || (error?.body?.missing ? "gh-missing" : "");
  if (code === "gh-missing") return { title: "GitHub CLI not installed", text: "Install gh to list, review and merge pull requests from Noyau.", code: "https://cli.github.com" };
  if (code === "gh-auth") return { title: "GitHub CLI not signed in", text: "Run this command in a terminal on the machine, then refresh:", code: "gh auth login", retry: true };
  if (code === "no-remote") return { title: "No remote", text: "This project has no remote: publish it on GitHub, or link a Git account in the project settings." };
  if (code === "not-github") return { title: "Remote is not on GitHub", text: "Link this repository's Git account in the project settings to cite its pull requests." };
  if (code === "no-repo") return { title: "Not a Git repository", text: "This thread's folder is not a Git repository: there are no pull requests to cite." };
  if (code === "provider-owner") return { title: "Owner's Git account", text: OWNER_ONLY };
  if (code === "host-github") return { title: "Administrators only", text: "Pull requests go through this machine's GitHub login. An admin can cite them, or link a Git account to the project." };
  return { title: "Couldn't load pull requests", detail: error?.message || "", retry: true };
}

function PrNotice({ title, text, detail, code, action, onAction, tone = "" }) {
  return <div className={`git-pr-notice ${tone}`} role={tone === "error" ? "alert" : "status"}>
    <b>{title}</b>
    {text && <p>{text}</p>}
    {detail && <p className="git-pr-notice-detail">{detail}</p>}
    {code && <code className="git-mono">{code}</code>}
    {action && <button type="button" className="git-pr-notice-action" onClick={onAction}>{action}</button>}
  </div>;
}

function PrSkeleton() {
  return <div className="git-pr-skeleton" role="status" aria-label={tr("common.loading")}>
    {[0, 1, 2].map((row) => <span key={row} className="git-pr-skeleton-row"><i/><i/></span>)}
  </div>;
}

export function PrPicker({ api, base, onPick, autoFocus, initialQuery = "", onRepo }) {
  const [query, setQuery] = useState(initialQuery);
  const [state, setState] = useState("open");
  const [prs, setPrs] = useState(null);
  const [repo, setRepo] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const timer = setTimeout(() => {
      api(`${base}/prs?state=${state}&q=${encodeURIComponent(query.replace(/^#/, ""))}`)
        .then((value) => { if (!alive) return; setPrs(value.prs || []); setRepo(value.repo || null); setError(null); setActive(0); })
        .catch((failure) => { if (alive) { setError(failure); setPrs(null); } })
        .finally(() => { if (alive) setLoading(false); });
    }, query ? 220 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [api, base, query, state, attempt]);
  useEffect(() => { onRepo?.(repo); }, [onRepo, repo]);
  const list = useMemo(() => {
    const number = Number(query.replace(/^#/, ""));
    return number && prs ? [...prs].sort((a, b) => Number(b.number === number) - Number(a.number === number)) : prs || [];
  }, [prs, query]);
  const failure = error && prFailure(error);
  const search = query.trim();
  return (
    <div className="git-pr-picker" aria-busy={loading}>
      <div className="git-pr-filter">
        <input type="search" autoFocus={autoFocus} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("git.titleNumberAuthor")} aria-label={tr("git.searchPullRequests")} enterKeyHint="search"
          onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(list.length - 1, value + 1)); } if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); } if (event.key === "Enter" && list[active]) { event.preventDefault(); onPick(list[active]); } }}/>
        <div className="git-pr-states" role="tablist" aria-label={tr("git.pullRequestState")}>
          {PR_STATES.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={state === value} onClick={() => setState(value)}>{tr(label)}</button>)}
        </div>
      </div>
      {failure ? <PrNotice tone="error" title={tr(failure.title)} text={failure.text && tr(failure.text)} detail={failure.detail} code={failure.code} action={failure.retry ? tr("common.retry") : null} onAction={() => setAttempt((value) => value + 1)}/>
        : !prs ? <PrSkeleton/>
        : !list.length ? <PrNotice title={search ? tr("git.noPullRequestMatches", search) : tr(EMPTY_TITLE[state])} text={repo ? tr("git.repository2", repo) : ""}
            action={state !== "all" ? tr("git.showAllPullRequests") : null} onAction={() => setState("all")}/>
        : <div className="git-pr-list" role="listbox" aria-label={tr("common.pullRequests")}>
          {list.map((pr, index) => (
            <button key={pr.number} type="button" role="option" aria-selected={index === active} className={index === active ? "active" : ""} onMouseEnter={() => setActive(index)} onClick={() => onPick(pr)}>
              <span className="git-pr-line"><ChecksDot checks={pr.checks}/><b>{pr.title}</b></span>
              <span className="git-pr-sub"><span className="git-mono">#{pr.number}</span><PrState pr={pr}/><span className="git-mono git-pr-branch">{pr.head} → {pr.base}</span>{pr.author && <span className="git-pr-author">@{pr.author}</span>}<span>{relativeTime(pr.updatedAt)}</span>{pr.reviewDecision && <span className={`git-review-chip ${pr.reviewDecision.toLowerCase()}`}>{tr(REVIEW_LABEL[pr.reviewDecision] || pr.reviewDecision)}</span>}</span>
            </button>
          ))}
        </div>}
    </div>
  );
}

function Checks({ checks, onRerun, busy }) {
  if (!checks?.total) return <p className="git-note">{tr("git.noCiChecksPr")}</p>;
  return (
    <div className="git-checks">
      <div className="git-checks-head"><ChecksDot checks={checks} size={10}/><b>{tr(CHECK_LABEL[checks.state])}</b><span>{tr("git.passedFailingRunning", checks.passed, checks.failed, checks.pending)}</span><span className="git-spacer"/>{checks.failed > 0 && onRerun && <button type="button" className="git-button" disabled={busy} onClick={onRerun}>{tr("git.rerunFailed")}</button>}</div>
      {checks.items.map((item, index) => (
        <div key={`${item.name}-${index}`} className={`git-check ${item.state}`}>
          <ChecksDot checks={{ state: item.state }}/>
          <span>{item.workflow ? <small>{item.workflow} · </small> : null}{item.name}</span>
          <span className="git-spacer"/>
          {item.url && <a href={item.url} target="_blank" rel="noreferrer">{tr("common.log")}</a>}
        </div>
      ))}
    </div>
  );
}

function Markdownish({ text }) {
  if (!text?.trim()) return <p className="git-note">{tr("git.noDescription")}</p>;
  return <div className="git-prose">{text}</div>;
}

export function PrDetail({ api, base, number, linked, onBack, onSend, onInsert, onLinkChange, settings }) {
  const [pr, setPr] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("conversation");
  const [guide, setGuide] = useState(null);
  const [guideBusy, setGuideBusy] = useState(false);
  const [stack, setStack] = useState([]);
  const [hideViewed, setHideViewed] = useState(false);
  const [files, setFiles] = useState(null);
  const [collapsed, setCollapsed] = useState({});
  const [pending, setPending] = useState([]);
  const [reviewBody, setReviewBody] = useState("");
  const [event, setEvent] = useState("comment");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const [merge, setMerge] = useState({ method: "squash", auto: false, deleteBranch: true, stripCredits: true });
  const url = `${base}/prs/${number}`;

  const load = useCallback(async () => {
    setError("");
    try { setPr(await api(url)); } catch (failure) { setError(failure.message); }
  }, [api, url]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (tab !== "files" || files) return;
    api(`${url}/diff`).then((value) => setFiles(value.files || [])).catch((failure) => setError(failure.message));
  }, [api, url, tab, files]);

  const can = { ...FULL, ...(pr?.can || {}) };
  const run = async (name, action, success) => {
    setBusy(name); setResult(null);
    try { const value = await action(); setResult({ ok: typeof success === "function" ? success(value) : success }); await load(); return value; }
    catch (failure) { setResult({ error: failure.message, conflict: failure.status === 409 }); return null; }
    finally { setBusy(""); }
  };
  const post = (path, body) => api(`${url}${path}`, { method: "POST", body: JSON.stringify(body) });
  const submitReview = () => run("review", () => post("/review", { event, body: reviewBody, commit: pr.headOid, comments: pending.map((item) => ({ path: item.file, line: item.end, startLine: item.start !== item.end ? item.start : undefined, side: item.side === "old" ? "LEFT" : "RIGHT", body: item.text })) }), () => { setPending([]); setReviewBody(""); return tr("git.reviewPublished", HOST_LABEL[pr.provider] || "GitHub"); });
  const doMerge = async (method) => {
    if (!await noyauConfirm(tr("git.mergePrInto", pr.number, pr.base, method), { confirmLabel: tr("git.merge") })) return;
    void run("merge", () => post("/merge", { ...merge, method, auto: merge.auto && can.autoMerge, expectedHead: pr.headOid }), (value) => value?.auto ? tr("git.autoMergeEnabledWillHappen") : tr("git.prMerged"));
  };
  const viewedToggle = (file, viewed) => {
    setPr((current) => ({ ...current, files: current.files.map((item) => item.path === file.path ? { ...item, viewed: viewed ? "VIEWED" : "UNVIEWED" } : item) }));
    if (viewed) setCollapsed((current) => ({ ...current, [file.path]: true }));
    post("/viewed", { path: file.path, viewed }).catch((failure) => setResult({ error: failure.message }));
  };
  const askAgent = () => {
    const failing = pr.checks.items.filter((item) => item.state === "failed").map((item) => item.name);
    const asks = [
      failing.length ? tr("git.failingChecksReadLogsGh", failing.join(", ")) : null,
      pr.mergeable === "CONFLICTING" ? tr("git.conflict", pr.base) : null,
      pr.reviewDecision === "CHANGES_REQUESTED" ? tr("git.changesRequestedReview") : null,
    ].filter(Boolean);
    onSend?.(tr("git.takeCarePrReadFull", pr.number, pr.title, pr.url, asks.length ? asks.join(" ; ") : tr("git.addressReviewFeedback")));
    setResult({ ok: tr("git.requestSentAgent") });
  };

  // Failed checks (with log tails) and unresolved threads, quoted as data, through the thread's normal send path.
  const sendFeedback = async () => {
    setBusy("feedback"); setResult(null);
    try {
      const message = feedbackMessage(await api(`${url}/feedback`), tr);
      if (!message) { setResult({ ok: tr("git.noFailedChecksNoUnresolved") }); return; }
      onSend?.(message);
      setResult({ ok: tr("git.feedbackSentAgent") });
    } catch (failure) { setResult({ error: failure.message }); }
    finally { setBusy(""); }
  };

  if (error && !pr) return <div className="git-pr-detail"><button type="button" className="git-button" onClick={onBack}>← {tr("common.pullRequests")}</button><p className="git-error">{error}</p></div>;
  if (!pr) return <NoyauLoading size={36} label={tr("common.loading")}/>;
  const viewedCount = pr.files.filter((file) => file.viewed === "VIEWED").length;
  const open = pr.state === "OPEN";
  const own = pr.viewer && pr.viewer === pr.author;
  const host = HOST_LABEL[pr.provider] || "GitHub";
  const method = can.mergeMethods.includes(merge.method) ? merge.method : can.mergeMethods[0];
  const failedRun = pr.checks.items.find((item) => item.state === "failed" && item.runId)?.runId;
  const noChanges = tr("git.doesNotAllowRequestingChanges", host);
  const limits = [
    !can.requestChanges && noChanges,
    !can.autoMerge && tr("git.autoMergeDisabledRepository"),
    !can.mergeMethods.length && tr("git.noMergeMethodAllowedRepository"),
  ].filter(Boolean);
  return (
    <div className="git-pr-detail">
      <div className="git-pr-head">
        <button type="button" className="git-icon-button" aria-label={tr("git.backPullRequests")} onClick={onBack}>←</button>
        <div className="git-pr-title">
          <h3>{pr.title} <a className="git-mono" href={pr.url} target="_blank" rel="noreferrer">#{pr.number}</a></h3>
          <p><PrState pr={pr}/><span className="git-mono">{pr.head} → {pr.base}</span>{pr.author && <span>@{pr.author}</span>}<span className="git-counts"><i className="add">+{pr.additions ?? 0}</i><i className="del">−{pr.deletions ?? 0}</i></span>{pr.reviewDecision && <span className={`git-review-chip ${pr.reviewDecision.toLowerCase()}`}>{tr(REVIEW_LABEL[pr.reviewDecision] || pr.reviewDecision)}</span>}{pr.mergeable === "CONFLICTING" && <span className="git-pill warn">{tr("git.conflicting")}</span>}</p>
        </div>
        <div className="git-pr-head-actions">
          {linked
            ? <label className="git-switch" title={tr("git.noyauPollsPrEvery2")}><input type="checkbox" checked={Boolean(linked.watch)} onChange={(change) => onLinkChange?.("watch", pr, change.target.checked)}/><span>{tr("git.watch")}</span></label>
            : <button type="button" className="git-button" onClick={() => onLinkChange?.("link", pr)}>{tr("git.linkThread")}</button>}
          {open && !pr.provider && <button type="button" className="git-button" onClick={askAgent}>{tr("git.handAgent")}</button>}
          {open && onSend && <button type="button" className="git-button" disabled={busy === "feedback"} onClick={() => void sendFeedback()} title={tr("git.sendsFailedChecksEndTheir")}>{busy === "feedback" ? tr("git.collectingFeedback") : tr("common.sendAgent")}</button>}
        </div>
      </div>
      <div className="git-segmented" role="tablist" aria-label={tr("git.pullRequestDetails")}>
        {[["conversation", tr("common.conversation")], ["guide", "Guide"], ["checks", `${tr("git.checksControls")} ${pr.checks.total ? `${pr.checks.passed}/${pr.checks.total}` : ""}`], ["files", `${tr("common.files")} ${viewedCount}/${pr.files.length}`], ["commits", `${tr("git.commits")} ${pr.commits.length}`]].map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => {
          setTab(value);
          if (value === "guide" && !guide && !guideBusy) {
            setGuideBusy(true);
            api(`/api/sessions/${encodeURIComponent(sessionId)}/git/prs/${pr.number}/guide`).then((res) => setGuide(res?.guide || null)).catch(() => {}).finally(() => setGuideBusy(false));
            api(`/api/sessions/${encodeURIComponent(sessionId)}/git/prs/${pr.number}/stack`).then((res) => setStack(res?.stack || [])).catch(() => {});
          }
        }}>{value === "checks" && <ChecksDot checks={pr.checks}/>}{label}</button>)}
      </div>

      {tab === "guide" && (
        <div className="git-pr-body">
          {guideBusy && <p className="git-note">{tr("common.loading")}</p>}
          {!guideBusy && guide && (
            <>
              <p className="git-note"><strong>{guide.summary}</strong></p>
              {stack.length > 1 && open && (
                <div className="git-callout">
                  <b>{tr("git.stackedPr", stack.length, stack.map((s) => `#${s.number}`).join(" → "))}</b>
                  <button type="button" className="git-button" disabled={busy === "merge-stack"} onClick={() => void run("merge-stack", () => post("/merge-stack", { method }), tr("git.mergedStack", stack.length))}>
                    {busy === "merge-stack" ? tr("git.mergingStack") : tr("git.mergeStack", stack.length)}
                  </button>
                </div>
              )}
              {(guide.sections || []).map((sec) => (
                <section key={sec.id} style={{ marginTop: 10 }}>
                  <h4 style={{ margin: "0 0 6px", fontSize: 12, textTransform: "uppercase", letterSpacing: "0.04em", color: sec.tone === "warn" ? "var(--ny-state-waiting)" : "var(--ny-text-muted)" }}>{sec.title} ({sec.items.length})</h4>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 13 }}>
                    {sec.items.map((item) => (
                      <li key={item.path}>
                        <code className="git-mono">{item.path}</code> <span className="git-counts"><i className="add">+{item.added}</i><i className="del">−{item.removed}</i></span>
                        {item.signals?.length > 0 && <small style={{ display: "block", color: "var(--ny-text-muted)" }}>{item.signals.join(" · ")}</small>}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </>
          )}
        </div>
      )}

      {tab === "conversation" && (
        <div className="git-pr-body">
          <Markdownish text={pr.body}/>
          {pr.latestReviews.length > 0 && <div className="git-reviewers">{pr.latestReviews.map((review) => <span key={review.author} className={`git-review-chip ${String(review.state).toLowerCase()}`}>@{review.author} · {tr(REVIEW_LABEL[review.state] || review.state)}</span>)}{pr.reviewRequests.map((name) => <span key={name} className="git-review-chip pending">@{name} · {tr("git.pending")}</span>)}</div>}
          <ol className="git-timeline">
            {[...pr.reviews.filter((review) => review.body?.trim()).map((review) => ({ ...review, kind: "review" })), ...pr.comments.map((item) => ({ ...item, kind: "comment" }))].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((item, index) => (
              <li key={index}><header><b>@{item.author}</b>{item.kind === "review" && <span className={`git-review-chip ${String(item.state).toLowerCase()}`}>{tr(REVIEW_LABEL[item.state] || item.state)}</span>}<time>{relativeTime(item.at)}</time>{onInsert && <button type="button" className="git-link" onClick={() => onInsert(`> @${item.author} : ${item.body.trim().split("\n").join("\n> ")}\n`)}>{tr("git.quoteComposer")}</button>}</header><div className="git-prose">{item.body}</div></li>
            ))}
          </ol>
          {open && can.comment && <div className="git-compose"><textarea value={comment} onChange={(change) => setComment(change.target.value)} placeholder={tr("git.commentPr")}/><button type="button" className="git-button" disabled={!comment.trim() || busy === "comment"} onClick={() => void run("comment", () => post("/comment", { body: comment }), () => { setComment(""); return tr("git.commentPosted"); })}>{tr("common.comment")}</button></div>}
        </div>
      )}
      {tab === "checks" && <Checks checks={pr.checks} busy={busy === "rerun"} onRerun={can.rerun ? () => void run("rerun", () => post("/action", { action: "rerun", ...(failedRun ? { value: failedRun } : {}) }), tr("git.failedChecksRerun")) : null}/>}
      {tab === "files" && (
        <div className="git-pr-files">
          {!files && <p className="git-note">{tr("git.loadingDiff")}</p>}
          {files && !can.viewed && <p className="git-note">{tr("git.doesNotAllowMarkingFile", host)}</p>}
          {files && can.viewed && viewedCount > 0 && (
            <label className="git-switch" style={{ marginBottom: 8 }}>
              <input type="checkbox" checked={hideViewed} onChange={(e) => setHideViewed(e.target.checked)} />
              <span>Hide viewed files ({viewedCount})</span>
            </label>
          )}
          {files?.filter((file) => !hideViewed || pr.files.find((item) => item.path === file.path)?.viewed !== "VIEWED").map((file) => {
            const meta = pr.files.find((item) => item.path === file.path);
            const viewed = meta?.viewed === "VIEWED";
            return <DiffFile key={file.path} file={file} layout={settings.layout} wrap={settings.wrap} collapsed={collapsed[file.path] ?? viewed} onToggle={() => setCollapsed((current) => ({ ...current, [file.path]: !(current[file.path] ?? viewed) }))} viewed={viewed} changedSinceViewed={meta?.viewed === "DISMISSED"} onViewed={can.viewed ? (value) => viewedToggle(file, value) : undefined} comments={pending.filter((item) => item.file === file.path)} onComment={open && can.lineComments ? (item) => setPending((list) => [...list, item]) : null} onRemoveComment={(id) => setPending((list) => list.filter((item) => item.id !== id))}/>;
          })}
        </div>
      )}
      {tab === "commits" && <ol className="git-commit-list">{pr.commits.map((commit) => <li key={commit.hash}><code className="git-mono">{commit.short}</code><span>{commit.subject}</span><small>{commit.authors.join(", ")} · {relativeTime(commit.date)}</small></li>)}</ol>}

      {open && (
        <div className="git-pr-actions">
          <div className="git-review-box">
            <textarea value={reviewBody} onChange={(change) => setReviewBody(change.target.value)} placeholder={pending.length ? tr("git.reviewSummaryPendingLineComments", pending.length) : tr("git.reviewSummaryClickLineNumber")}/>
            <div className="git-row-actions">
              <div className="git-segmented small" role="radiogroup" aria-label={tr("git.reviewType")}>
                {[["comment", "Comment", true], ["approve", "projects.approveReview", can.approve], ["request-changes", "Request changes", can.requestChanges]].map(([value, label, allowed]) => {
                  const blocked = !allowed || (!pr.provider && own && value !== "comment");
                  const hint = !blocked ? "" : value === "request-changes" && !can.requestChanges ? noChanges : tr("git.doesNotAllowApprovingOwn", host);
                  return <button key={value} type="button" role="radio" aria-checked={event === value} disabled={blocked} title={hint} onClick={() => setEvent(value)}>{tr(label)}</button>;
                })}
              </div>
              <span className="git-spacer"/>
              {pending.length > 0 && onInsert && <button type="button" className="git-button" onClick={() => { onInsert(pending.map((item) => `- \`${item.file}:${item.start}${item.end > item.start ? `-${item.end}` : ""}\` : ${item.text}`).join("\n")); }}>{tr("git.sendAgentInstead")}</button>}
              <button type="button" className="git-button" disabled={busy === "review" || (!reviewBody.trim() && !pending.length && event !== "approve")} onClick={() => void submitReview()}>{busy === "review" ? tr("git.publishing") : tr("git.submitReview")}</button>
            </div>
          </div>
          <div className="git-merge-box">
            <div className="git-row-actions">
              {can.mergeMethods.length > 0 && <select className="git-select" value={method} onChange={(change) => setMerge({ ...merge, method: change.target.value })} aria-label={tr("git.mergeMethod")}>
                {can.mergeMethods.map((value) => <option key={value} value={value}>{value === "squash" ? tr("git.squash") : value === "rebase" ? tr("git.rebase") : pr.provider === "gitlab" ? tr("git.mergeProjectSetting") : tr("git.mergeCommit")}</option>)}
              </select>}
              {can.autoMerge && <label className="git-check-label"><input type="checkbox" checked={merge.auto} onChange={(change) => setMerge({ ...merge, auto: change.target.checked })}/>{tr("git.whenCiGreen")}</label>}
              <label className="git-check-label"><input type="checkbox" checked={merge.deleteBranch} onChange={(change) => setMerge({ ...merge, deleteBranch: change.target.checked })}/>{tr("git.deleteBranch")}</label>
              {method === "squash" && <label className="git-check-label" title={tr("git.removesAgentsCoAuthoredGenerated")}><input type="checkbox" checked={merge.stripCredits} onChange={(change) => setMerge({ ...merge, stripCredits: change.target.checked })}/>{tr("git.withoutAgentCredit")}</label>}
              <span className="git-spacer"/>
              {pr.draft
                ? <button type="button" className="git-button" disabled={Boolean(busy)} onClick={() => void run("ready", () => post("/action", { action: "ready" }), tr("git.prReadyReview"))}>{tr("git.readyReview")}</button>
                : <button type="button" className="git-button primary" disabled={Boolean(busy) || pr.mergeable === "CONFLICTING" || !method} title={pr.mergeable === "CONFLICTING" ? tr("git.resolveConflictFirst") : pr.checks.state === "failed" ? tr("git.someChecksFailing") : ""} onClick={() => void doMerge(method)}>{busy === "merge" ? tr("git.merging") : merge.auto && can.autoMerge ? tr("git.enableAutoMerge") : tr("git.merge")}</button>}
            </div>
            {limits.map((line) => <small key={line} className="git-note">{line}</small>)}
            {pr.checks.state === "failed" && !(merge.auto && can.autoMerge) && <small className="git-warn-text">{tr("git.someChecksFailingBranchProtection")}</small>}
          </div>
          <div className="git-row-actions subtle">
            {!pr.draft && own && <button type="button" className="git-link" onClick={() => void run("draft", () => post("/action", { action: "draft" }), tr("git.prConvertedDraft"))}>{tr("git.convertDraft")}</button>}
            <button type="button" className="git-link danger" onClick={async () => { if (await noyauConfirm(tr("git.closePrWithoutMerging", pr.number), { tone: "danger", confirmLabel: tr("common.close") })) void run("close", () => post("/action", { action: "close" }), tr("git.prClosed")); }}>{tr("git.closeWithoutMerging")}</button>
          </div>
        </div>
      )}
      {!open && can.close && pr.state === "CLOSED" && <div className="git-row-actions"><button type="button" className="git-button" onClick={() => void run("reopen", () => post("/action", { action: "reopen" }), tr("git.prReopened"))}>{tr("common.reopen")}</button></div>}
      {result?.ok && <p className="git-ok" role="status">{result.ok}</p>}
      {result?.error && <p className="git-error" role="alert">{result.error}{result.conflict && <> <button type="button" className="git-link" onClick={() => void load()}>{tr("git.reloadPr")}</button></>}</p>}
    </div>
  );
}

export function PrTab({ api, base, state, onSend, onInsert, onRefresh, settings, initial, request }) {
  const [number, setNumber] = useState(initial || null);
  const [error, setError] = useState("");
  const links = state?.links || [];
  useEffect(() => { if (initial) setNumber(initial); }, [initial, request]);
  const change = async (kind, pr, value) => {
    setError("");
    try {
      if (kind === "link") await api(`${base}/links`, { method: "POST", body: JSON.stringify({ number: pr.number }) });
      if (kind === "watch") await api(`${base}/links/${pr.number}/watch`, { method: "POST", body: JSON.stringify({ watch: value }) });
      if (kind === "unlink") await api(`${base}/links/${pr.number}`, { method: "DELETE" });
      await onRefresh();
    } catch (failure) { setError(failure.message); }
  };
  if (state?.remoteProvider?.restricted) return <div className="git-pr-tab"><div className="git-callout"><b>{tr("git.ownersGitAccount")}</b><p>{!state.remoteProvider.message || state.remoteProvider.message === OWNER_ONLY ? tr("git.projectUsesOwnersGitAccount") : state.remoteProvider.message}</p></div></div>;
  if (!state?.github?.authenticated) return <div className="git-pr-tab"><GhMissing api={api} github={state?.github || { installed: false }} onRefresh={onRefresh}/></div>;
  if (number) return <PrDetail api={api} base={base} number={number} linked={links.find((item) => item.number === number)} onBack={() => setNumber(null)} onSend={onSend} onInsert={onInsert} onLinkChange={change} settings={settings}/>;
  return (
    <div className="git-pr-tab">
      {links.length > 0 && (
        <section className="git-linked">
          <h4>{tr("git.linkedThread")}</h4>
          {links.map((link) => (
            <div key={link.number} className="git-linked-row">
              <button type="button" className="git-linked-main" onClick={() => setNumber(link.number)}>
                <ChecksDot checks={link.snapshot?.checks}/><b>{link.title || `#${link.number}`}</b><span className="git-mono">#{link.number}</span><PrState pr={{ state: link.state || "OPEN" }}/>
                {link.watch ? <span className="git-pill accent">{tr("git.watched")}{link.checkedAt ? ` · ${relativeTime(link.checkedAt)}` : ""}</span> : link.stoppedReason ? <span className="git-pill">{tr("git.watchingStopped", tr(link.stoppedReason))}</span> : null}
              </button>
              {link.state !== "MERGED" && link.state !== "CLOSED" && <label className="git-switch"><input type="checkbox" checked={Boolean(link.watch)} onChange={(event) => void change("watch", link, event.target.checked)}/><span>{tr("git.watch")}</span></label>}
              <button type="button" className="git-icon-button" aria-label={tr("git.unlinkPr", link.number)} onClick={() => void change("unlink", link)}>×</button>
            </div>
          ))}
        </section>
      )}
      {error && <p className="git-error">{error}</p>}
      <PrPicker api={api} base={base} onPick={(pr) => setNumber(pr.number)}/>
    </div>
  );
}
