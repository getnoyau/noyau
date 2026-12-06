// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { api } from "./app/api.js";
import { AppIcon } from "./app-icon.jsx";
import { JiraIssueModal } from "./jira-issue-modal.jsx";
import { Modal } from "./ui/modal.jsx";
import { tr } from "./i18n.js";
import "./unified-issues-panel.css";

function normalizeJira(item) {
  return {
    provider: "jira",
    id: `jira:${item.key}`,
    key: item.key,
    title: item.summary || item.key,
    status: item.status || "Open",
    assignee: item.assignee || "",
    priority: item.priority || "",
    url: item.url || "",
    updatedAt: item.updatedAt || "",
    raw: item,
  };
}

function normalizeLinear(item) {
  return {
    provider: "linear",
    id: `linear:${item.id}`,
    linearId: item.id,
    key: item.identifier || item.id,
    title: item.title || item.identifier,
    status: item.state?.name || "Open",
    assignee: item.assignee?.name || "",
    priority: item.priorityLabel || "",
    url: item.url || "",
    updatedAt: item.updatedAt || "",
    description: item.description || "",
    raw: item,
  };
}

export function UnifiedIssuesPanel() {
  const [providerFilter, setProviderFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState([]);
  const [connected, setConnected] = useState({ jira: false, linear: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [jiraKey, setJiraKey] = useState("");
  const [linearIssue, setLinearIssue] = useState(null);
  const [linearComment, setLinearComment] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);

  const load = useCallback(async (searchTerm = query) => {
    setLoading(true);
    setError("");
    try {
      const q = encodeURIComponent(String(searchTerm || "").trim());
      const [jiraAcc, linearAcc] = await Promise.all([
        api("/api/jira").catch(() => null),
        api("/api/linear").catch(() => null),
      ]);
      const hasJira = Boolean(jiraAcc?.account?.baseUrl);
      const hasLinear = Boolean(linearAcc?.account?.connected);
      setConnected({ jira: hasJira, linear: hasLinear });

      const fetches = [];
      if (hasJira) {
        fetches.push(api(`/api/jira/issues?q=${q}&limit=40`).then((r) => (r?.issues || []).map(normalizeJira)).catch(() => []));
      }
      if (hasLinear) {
        fetches.push(api(`/api/linear/issues?q=${q}&limit=40`).then((r) => (r?.issues || []).map(normalizeLinear)).catch(() => []));
      }
      const merged = (await Promise.all(fetches)).flat();
      merged.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
      setItems(merged);
    } catch (err) {
      setError(err.message || "Failed to load issues.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { void load(""); }, []);

  const filtered = items.filter((item) => providerFilter === "all" || item.provider === providerFilter);

  async function postLinearComment(event) {
    event.preventDefault();
    if (!linearIssue?.linearId || !linearComment.trim()) return;
    setCommentBusy(true);
    try {
      await api(`/api/linear/issues/${encodeURIComponent(linearIssue.linearId)}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: linearComment.trim() }),
      });
      setLinearComment("");
    } catch (err) {
      setError(err.message);
    } finally {
      setCommentBusy(false);
    }
  }

  return (
    <section className="unified-issues" aria-label="Unified Issues">
      <div className="unified-issues-bar">
        <div className="unified-issues-tabs" role="tablist" aria-label="Issue tracker">
          {[
            ["all", `All (${items.length})`],
            ["jira", `Jira (${items.filter((i) => i.provider === "jira").length})`],
            ["linear", `Linear (${items.filter((i) => i.provider === "linear").length})`],
          ].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={providerFilter === id} className={providerFilter === id ? "active" : ""} onClick={() => setProviderFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <form className="unified-issues-search" onSubmit={(e) => { e.preventDefault(); void load(query); }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search Jira & Linear issues…" aria-label="Search issues" />
          <button type="submit" className="ghost" disabled={loading}><AppIcon name="search" size={14} /></button>
          <button type="button" className="ghost" disabled={loading} onClick={() => load(query)} aria-label={tr("common.refresh")}><AppIcon name="refresh" size={14} /></button>
        </form>
      </div>

      {error && <p className="unified-issues-error" role="alert">{error}</p>}

      {loading ? (
        <p className="unified-issues-empty">{tr("common.loading")}</p>
      ) : !connected.jira && !connected.linear ? (
        <div className="unified-issues-empty">
          <strong>No issue tracker connected</strong>
          <p>Connect Jira Cloud / JSM or Linear in Settings → Tools to browse, filter, and comment on issues from one place.</p>
        </div>
      ) : !filtered.length ? (
        <p className="unified-issues-empty">No matching issues found.</p>
      ) : (
        <ul className="unified-issues-list">
          {filtered.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="unified-issue-row"
                onClick={() => (item.provider === "jira" ? setJiraKey(item.key) : setLinearIssue(item))}
              >
                <span className={`unified-issue-provider is-${item.provider}`}>{item.provider === "jira" ? "Jira" : "Linear"}</span>
                <span className="unified-issue-key">{item.key}</span>
                <span className="unified-issue-title">{item.title}</span>
                <span className="unified-issue-status">{item.status}</span>
                {item.assignee && <span className="unified-issue-assignee">{item.assignee}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {jiraKey && <JiraIssueModal issueKey={jiraKey} onClose={() => setJiraKey("")} onUpdated={() => load(query)} />}

      {linearIssue && (
        <Modal
          open
          onClose={() => setLinearIssue(null)}
          title={`${linearIssue.key} · ${linearIssue.title}`}
          actions={[
            ...(linearIssue.url ? [{ key: "ext", label: "Open in Linear", onClick: () => window.open(linearIssue.url, "_blank", "noopener,noreferrer") }] : []),
            { key: "close", variant: "primary", label: tr("common.close"), onClick: () => setLinearIssue(null) },
          ]}
        >
          <div className="unified-linear-detail">
            <div className="unified-linear-meta">
              <span className="unified-issue-provider is-linear">Linear</span>
              <span className="unified-issue-status">{linearIssue.status}</span>
              {linearIssue.assignee && <span className="unified-issue-assignee">{linearIssue.assignee}</span>}
            </div>
            {linearIssue.description && <p className="unified-linear-desc">{linearIssue.description}</p>}
            <form className="unified-linear-comment" onSubmit={postLinearComment}>
              <textarea value={linearComment} onChange={(e) => setLinearComment(e.target.value)} placeholder="Add a Linear comment…" rows={3} />
              <button type="submit" className="primary" disabled={commentBusy || !linearComment.trim()}>
                {commentBusy ? "Sending…" : "Post comment"}
              </button>
            </form>
          </div>
        </Modal>
      )}
    </section>
  );
}
