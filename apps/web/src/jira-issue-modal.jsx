// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { api } from "./app/api.js";
import { Modal } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { relativeTime } from "./git-utils.js";
import { tr } from "./i18n.js";
import "./jira-issue-modal.css";

const DRAFTS_KEY = "noyau:jira-comment-drafts";

function readDraft(key) {
  try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}")[key] || ""; } catch { return ""; }
}

function writeDraft(key, text) {
  try {
    const all = JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}");
    if (text) all[key] = text.slice(0, 4000); else delete all[key];
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-40))));
  } catch {}
}

export function JiraIssueModal({ issueKey, fallbackUrl = "", onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [comment, setComment] = useState(() => readDraft(issueKey));
  // On Jira Service Management issues, default to Internal note so customer replies are always explicit.
  const [internal, setInternal] = useState(true);
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [assignees, setAssignees] = useState([]);
  const [assigneeLoading, setAssigneeLoading] = useState(false);
  const commentInput = useRef(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setComment(readDraft(issueKey));
    setInternal(true);
    api(`/api/jira/issues/${encodeURIComponent(issueKey)}`)
      .then((result) => { if (live) setData(result); })
      .catch((reason) => { if (live) setError(reason.message || tr("jira.loadFailed")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [issueKey]);

  useEffect(() => {
    if (!assigneeOpen) return undefined;
    let live = true;
    setAssigneeLoading(true);
    const timer = setTimeout(() => {
      api(`/api/jira/issues/${encodeURIComponent(issueKey)}/assignees?q=${encodeURIComponent(assigneeQuery)}`)
        .then((result) => { if (live) setAssignees(result?.assignees || []); })
        .catch(() => { if (live) setAssignees([]); })
        .finally(() => { if (live) setAssigneeLoading(false); });
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [assigneeOpen, assigneeQuery, issueKey]);

  function updateComment(value) {
    setComment(value);
    writeDraft(issueKey, value);
  }

  async function runTransition(transitionId) {
    setBusy(`transition:${transitionId}`);
    setError("");
    try {
      setData(await api(`/api/jira/issues/${encodeURIComponent(issueKey)}/transition`, {
        method: "POST",
        body: JSON.stringify({ transitionId }),
      }));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function pickAssignee(accountId) {
    setBusy("assignee");
    setError("");
    try {
      setData(await api(`/api/jira/issues/${encodeURIComponent(issueKey)}/assignee`, {
        method: "PUT",
        body: JSON.stringify({ accountId }),
      }));
      setAssigneeOpen(false);
      setAssigneeQuery("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function postComment(event) {
    event?.preventDefault();
    const text = comment.trim();
    if (!text || busy) return;
    setBusy("comment");
    setError("");
    try {
      const payload = { text };
      if (data?.issue?.isServiceDesk) payload.internal = internal;
      setData(await api(`/api/jira/issues/${encodeURIComponent(issueKey)}/comments`, {
        method: "POST",
        body: JSON.stringify(payload),
      }));
      updateComment("");
      // Reset back to Internal note after sending a customer reply.
      if (data?.issue?.isServiceDesk) setInternal(true);
      requestAnimationFrame(() => commentInput.current?.focus());
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  const issue = data?.issue || null;
  const transitions = data?.transitions || [];
  const externalUrl = issue?.url || fallbackUrl;

  return (
    <Modal open onClose={onClose} title={issue ? `${issue.key} · ${issue.summary}` : issueKey} className="jira-issue-modal">
      <div className="jira-issue-body">
        {loading && <p className="jira-issue-muted">{tr("common.loading")}</p>}
        {error && <p className="jira-issue-error" role="alert">{error}</p>}

        {issue && (
          <>
            <div className="jira-issue-meta">
              <span className="jira-issue-badge">{issue.status}</span>
              {issue.type && <span className="jira-issue-tag">{issue.type}</span>}
              {issue.isServiceDesk && <span className="jira-issue-tag is-jsm">Service Management</span>}
              {externalUrl && (
                <a className="jira-issue-ext" href={externalUrl} target="_blank" rel="noreferrer">
                  {tr("common.open")} <AppIcon name="external-link" size={12} />
                </a>
              )}
            </div>

            {transitions.length > 0 && (
              <div className="jira-issue-section">
                <span className="jira-issue-label">{tr("jira.transitions")}</span>
                <div className="jira-issue-transitions">
                  {transitions.map((item) => (
                    <button key={item.id} type="button" className="jira-transition-btn" disabled={Boolean(busy)} onClick={() => runTransition(item.id)}>
                      {item.to}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="jira-issue-section">
              <div className="jira-issue-row">
                <span className="jira-issue-label">{tr("jira.assignee")}</span>
                <button type="button" className="jira-assignee-trigger" disabled={Boolean(busy)} onClick={() => setAssigneeOpen((open) => !open)}>
                  {issue.assignee || tr("jira.unassigned")}
                </button>
              </div>
              {assigneeOpen && (
                <div className="jira-assignee-picker">
                  <input
                    type="search"
                    value={assigneeQuery}
                    onChange={(event) => setAssigneeQuery(event.target.value)}
                    placeholder={tr("jira.searchAssignees")}
                    autoFocus
                  />
                  <div className="jira-assignee-list">
                    <button type="button" onClick={() => pickAssignee(null)}>{tr("jira.unassigned")}</button>
                    {assigneeLoading && <span className="jira-issue-muted">{tr("common.loading")}</span>}
                    {!assigneeLoading && assignees.map((user) => (
                      <button key={user.accountId} type="button" className={user.accountId === issue.assigneeId ? "active" : ""} onClick={() => pickAssignee(user.accountId)}>
                        {user.displayName}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {issue.description && (
              <div className="jira-issue-section">
                <span className="jira-issue-label">{tr("common.description")}</span>
                <p className="jira-issue-desc">{issue.description}</p>
              </div>
            )}

            <div className="jira-issue-section">
              <span className="jira-issue-label">{tr("jira.commentsCount", issue.comments?.length || 0)}</span>
              {issue.comments?.length > 0 && (
                <div className="jira-issue-comments">
                  {issue.comments.map((item) => (
                    <article key={item.id} className={`jira-comment${item.internal ? " is-internal" : ""}`}>
                      <header>
                        <strong>{item.author}</strong>
                        {item.internal && <span className="jira-internal-pill">{tr("jira.internalNote")}</span>}
                        {item.created && <time>{relativeTime(item.created)}</time>}
                      </header>
                      <p>{item.body}</p>
                    </article>
                  ))}
                </div>
              )}
              <form className="jira-comment-form" onSubmit={postComment}>
                {issue.isServiceDesk && (
                  <div className="jira-jsm-toggle" role="radiogroup" aria-label={tr("jira.commentVisibility")}>
                    <button type="button" role="radio" aria-checked={internal} className={internal ? "active" : ""} onClick={() => setInternal(true)}>
                      {tr("jira.internalNote")}
                    </button>
                    <button type="button" role="radio" aria-checked={!internal} className={!internal ? "active is-public" : ""} onClick={() => setInternal(false)}>
                      {tr("jira.replyToCustomer")}
                    </button>
                  </div>
                )}
                <textarea
                  ref={commentInput}
                  rows={3}
                  value={comment}
                  onChange={(event) => updateComment(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      postComment();
                    }
                  }}
                  placeholder={issue.isServiceDesk ? (internal ? tr("jira.internalPlaceholder") : tr("jira.replyPlaceholder")) : tr("app.addComment")}
                />
                <div className="jira-comment-actions">
                  <button type="submit" className="primary" disabled={!comment.trim() || Boolean(busy)}>
                    {busy === "comment" ? tr("common.sending") : (issue.isServiceDesk && !internal ? tr("jira.sendReply") : tr("jira.addComment"))}
                  </button>
                </div>
              </form>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
