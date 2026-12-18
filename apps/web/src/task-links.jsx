// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { JiraIssueModal } from "./jira-issue-modal.jsx";
import { tr, trCount, trKey } from "./i18n.js";
import { TaskReviewBadge, TaskReviewSettings } from "./tasks/task-review-badge.jsx";
import { PrReviewSettings } from "./tasks/pr-review-settings.jsx";
import "./task-links.css";

const TYPE_LABELS = { bug: trKey("api.bug"), feature: trKey("api.feature"), chore: trKey("agent.maintenance") };
const PR_LABELS = { open: trKey("misc.openPr"), draft: trKey("misc.draftPr"), merged: trKey("misc.mergedPr"), closed: trKey("misc.closedPr") };

// What ties a task to the work: ticket key and type, the agent on it, its branch and PR, and how long it has been idle.
// withAgent / withGit off: the board card shows the agent and git tracking in their own zones.
export function TaskLinkPills({ todo, onOpenAgent, withAgent = true, withGit = true }) {
  const [jiraOpen, setJiraOpen] = useState(false);
  const pr = todo.pr;
  const agentLabel = !withAgent ? null : todo.sessionName || (todo.sessionId ? tr("common.agent") : null);
  return (
    <>
      {todo.type && <span className={`todo-pill-badge task-type-pill type-${todo.type}`}>{tr(TYPE_LABELS[todo.type] || todo.type)}</span>}
      {agentLabel && (
        <button type="button" className={`todo-pill-badge task-agent-pill${todo.sessionArchived ? " archived" : ""}`} disabled={!onOpenAgent || todo.sessionArchived}
          onClick={(event) => { event.stopPropagation(); onOpenAgent?.(todo.sessionId); }}
          title={todo.sessionArchived ? tr("task.archivedAgent", agentLabel) : tr("task.openAgent", agentLabel)}>
          <span>{agentLabel}</span>
        </button>
      )}
      {withGit && todo.branch && <span className="todo-pill-badge task-branch-pill" title={tr("task.branch", todo.branch)}><span>{todo.branch}</span></span>}
      {withGit && pr?.number && (
        pr.url
          ? <a className={`todo-pill-badge task-pr-pill pr-${pr.state || "open"}`} href={pr.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} title={tr(PR_LABELS[pr.state] || PR_LABELS.open)}>#{pr.number}</a>
          : <span className={`todo-pill-badge task-pr-pill pr-${pr.state || "open"}`} title={tr(PR_LABELS[pr.state] || PR_LABELS.open)}>#{pr.number}</span>
      )}
      {todo.jira?.key && (
        <button type="button" className={`todo-pill-badge task-jira-pill${todo.jira.error ? " has-error" : ""}`}
          onClick={(event) => { event.stopPropagation(); setJiraOpen(true); }}
          title={todo.jira.error ? tr("task.jira2", todo.jira.error) : tr("task.openJira", todo.jira.key, todo.jira.status || "")}>{todo.jira.key}</button>
      )}
      <TaskReviewBadge todo={todo} />
      {jiraOpen && todo.jira?.key && <JiraIssueModal issueKey={todo.jira.key} fallbackUrl={todo.jira.url} onClose={() => setJiraOpen(false)} />}
      {todo.stale && <span className="todo-pill-badge task-stale-pill" title={tr("task.noActivityDaysFollowUp", todo.idleDays)}>{trCount(todo.idleDays, "task.dIdle", "task.dIdle")}</span>}
    </>
  );
}

export function TaskKeyPill({ todo, fallback, onCopy }) {
  const label = todo.key || fallback;
  return <button type="button" className={`todo-ref-pill${todo.key ? " task-key-pill" : ""}`} onClick={() => onCopy(label)} title={tr("task.referenceClickCopy", label)}>{label}</button>;
}

// Noyau thinks the work is delivered but the evidence is weak: the founder decides.
export function TaskProposal({ todo, readOnly, onValidate, onDismiss }) {
  if (!todo.proposal) return null;
  return (
    <div className="task-proposal" role="status">
      <span className="task-proposal-text">
        <b>{tr("task.looksDone")}</b>
        {todo.proposal.evidence && <small>{todo.proposal.evidence}</small>}
      </span>
      {!readOnly && (
        <span className="task-proposal-actions">
          <button type="button" className="primary" onClick={(event) => { event.stopPropagation(); onValidate(); }}>{tr("common.approve")}</button>
          <button type="button" className="ghost" onClick={(event) => { event.stopPropagation(); onDismiss(); }}>{tr("common.dismiss")}</button>
        </span>
      )}
    </div>
  );
}

// Board-wide task rules and the style of the open project (Simple / Kanban or Tickets).
const syncLine = (sync) => {
  if (!sync) return "";
  const parts = [];
  if (sync.imported) parts.push(trCount(sync.imported, "task.taskImported", "task.tasksImported"));
  if (sync.created) parts.push(trCount(sync.created, "task.issueCreatedJira", "task.issuesCreatedJira"));
  if (sync.pushed || sync.pulled) parts.push(trCount((sync.pushed || 0) + (sync.pulled || 0), "task.statusUpdated", "task.statusesUpdated"));
  return parts.length ? parts.join(" · ") : tr("common.alreadyUpDate");
};

// Where the project's tasks live: Noyau, or a Jira Cloud project (one site per profile, token kept on the server).
function JiraSource({ api, project, onChanged, onError }) {
  const [state, setState] = useState(null);
  const [form, setForm] = useState({ baseUrl: "", email: "", token: "" });
  const [projects, setProjects] = useState(null);
  const [projectKey, setProjectKey] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const link = project.taskBackend?.kind === "jira" ? project.taskBackend : null;
  const account = state?.account || null;

  useEffect(() => {
    let live = true;
    api("/api/jira").then((value) => { if (live) setState(value || { account: null }); }, () => { if (live) setState({ account: null }); });
    return () => { live = false; };
  }, [api]);
  useEffect(() => {
    if (!account || link || projects) return;
    api("/api/jira/projects").then((value) => { setProjects(value?.projects || []); setProjectKey(value?.projects?.[0]?.key || ""); }, (failure) => onError(failure.message));
  }, [account, link, projects]);

  const run = async (name, action) => {
    setBusy(name); onError(""); setNote("");
    try { await action(); } catch (failure) { onError(failure.message); } finally { setBusy(""); }
  };
  const connect = (event) => {
    event.preventDefault();
    run("connect", async () => {
      const result = await api("/api/jira", { method: "PUT", body: JSON.stringify(form) });
      setForm({ baseUrl: "", email: "", token: "" });
      setState((current) => ({ ...current, account: result.account }));
    });
  };

  if (!state) return <p className="task-settings-hint">{tr("task.jira3")}</p>;
  if (link) {
    return (
      <div className="task-jira">
        <span className="task-jira-title">{tr("task.taskSource")}</span>
        <p className="task-jira-line">{tr("task.jira", `${link.projectKey}${link.projectName ? ` · ${link.projectName}` : ""}`)}</p>
        {note && <p className="task-settings-hint">{note}</p>}
        <div className="task-jira-actions">
          <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run("unlink", async () => { await api(`/api/jira/links/${encodeURIComponent(project.id)}`, { method: "DELETE" }); await onChanged?.(); })}>{tr("task.backNoyauTasks")}</button>
          <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => run("sync", async () => { const result = await api(`/api/jira/links/${encodeURIComponent(project.id)}/sync`, { method: "POST" }); setNote(syncLine(result.sync)); await onChanged?.(); })}>{busy === "sync" ? tr("common.syncing") : tr("common.syncVerb")}</button>
        </div>
      </div>
    );
  }
  if (!account) {
    return (
      <form className="task-jira" onSubmit={connect}>
        <span className="task-jira-title">{tr("task.taskSourceNoyau")}</span>
        <p className="task-settings-hint">{tr("task.trackProjectJiraCloudConnect")}</p>
        <label><span>{tr("task.siteAddress")}</span><input type="url" placeholder="https://equipe.atlassian.net" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} required /></label>
        <label><span>{tr("task.atlassianEmail")}</span><input type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></label>
        <label><span>{tr("task.apiToken")}</span><input type="password" autoComplete="off" value={form.token} onChange={(event) => setForm({ ...form, token: event.target.value })} required /></label>
        <div className="task-jira-actions"><button type="submit" className="primary" disabled={Boolean(busy)}>{busy === "connect" ? tr("common.verifying") : tr("task.connectJira")}</button></div>
      </form>
    );
  }
  return (
    <div className="task-jira">
      <span className="task-jira-title">{tr("task.taskSourceNoyau")}</span>
      <p className="task-jira-line">{tr("task.jiraConnected", account.displayName || account.email, account.host)}</p>
      <label>
        <span>{tr("task.trackProjectJira")}</span>
        <select value={projectKey} onChange={(event) => setProjectKey(event.target.value)} disabled={!projects?.length}>
          {!projects && <option value="">{tr("task.loadingProjects")}</option>}
          {projects && !projects.length && <option value="">{tr("task.noJiraProjectAvailable")}</option>}
          {(projects || []).map((item) => <option key={item.key} value={item.key}>{`${item.key} · ${item.name}`}</option>)}
        </select>
      </label>
      <div className="task-jira-actions">
        <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run("disconnect", async () => { await api("/api/jira", { method: "DELETE" }); setProjects(null); setState({ account: null }); })}>{tr("common.disconnect")}</button>
        <button type="button" className="primary" disabled={Boolean(busy) || !projectKey} onClick={() => run("link", async () => { const result = await api(`/api/jira/links/${encodeURIComponent(project.id)}`, { method: "PUT", body: JSON.stringify({ projectKey }) }); setNote(syncLine(result.sync)); await onChanged?.(); })}>{busy === "link" ? tr("common.linking") : tr("task.linkVerbRelink")}</button>
      </div>
      {note && <p className="task-settings-hint">{note}</p>}
    </div>
  );
}

export function TaskSettingsPanel({ settings, project, projectTask, api, onSave, onSaveProject, onJiraChanged, onClose }) {
  const [staleDays, setStaleDays] = useState(String(settings?.staleDays ?? 14));
  const [prefix, setPrefix] = useState(project?.ticketPrefix || projectTask?.prefix || "");
  const [error, setError] = useState("");
  const save = async (change) => {
    setError("");
    try { await onSave(change); } catch (failure) { setError(failure.message); }
  };
  const saveProject = async (change) => {
    setError("");
    try { await onSaveProject(change); } catch (failure) { setError(failure.message); }
  };
  return (
    <div className="task-settings" role="dialog" aria-label={tr("task.taskSettings")} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <header>
        <b>{tr("task.taskSettings")}</b>
        <button type="button" className="ghost task-settings-close" onClick={onClose} aria-label={tr("common.close")}>×</button>
      </header>
      <label>
        <span>{tr("task.defaultStyle")}</span>
        <select value={settings?.defaultTaskMode || "kanban"} onChange={(event) => save({ defaultTaskMode: event.target.value })}>
          <option value="kanban">{tr("task.simpleKanban")}</option>
          <option value="tickets">{tr("task.tickets")}</option>
        </select>
      </label>
      <label>
        <span>{tr("task.flagIdleAfterDays0")}</span>
        <input type="number" min="0" max="365" inputMode="numeric" value={staleDays} onChange={(event) => setStaleDays(event.target.value)}
          onBlur={() => { if (Number(staleDays) !== settings?.staleDays) save({ staleDays: Number(staleDays) }); }} />
      </label>
      <label>
        <span>{tr("task.automaticClosing")}</span>
        <select value={settings?.autoClose || "merged"} onChange={(event) => save({ autoClose: event.target.value })}>
          <option value="merged">{tr("task.whenPrMerged")}</option>
          <option value="off">{tr("task.neverOnlySuggest")}</option>
        </select>
      </label>
      {project && (
        <fieldset>
          <legend>{tr("task.project", project.name)}</legend>
          <label>
            <span>{tr("task.style")}</span>
            <select value={project.taskMode || ""} onChange={(event) => saveProject({ taskMode: event.target.value || null })}>
              <option value="">{tr("task.default", tr(settings?.defaultTaskMode === "tickets" ? "Tickets" : "Simple / Kanban"))}</option>
              <option value="kanban">{tr("task.simpleKanban")}</option>
              <option value="tickets">{tr("task.tickets")}</option>
            </select>
          </label>
          <TaskReviewSettings project={project} onSaveProject={saveProject} />
          {api && project.gitRemote?.provider === "github" && <PrReviewSettings api={api} project={project} />}
          {api && <JiraSource api={api} project={project} onChanged={onJiraChanged} onError={setError} />}
          {projectTask?.mode === "tickets" && projectTask?.backend !== "jira" && (
            <label>
              <span>{tr("task.ticketPrefix")}</span>
              <input value={prefix} maxLength={10} autoCapitalize="characters" onChange={(event) => setPrefix(event.target.value.toUpperCase())}
                onBlur={() => { if (prefix && prefix !== projectTask.prefix) saveProject({ ticketPrefix: prefix }); }} />
            </label>
          )}
        </fieldset>
      )}
      <p className="task-settings-hint">{tr("task.taskOnlyClosesOwnStrong")}</p>
      {error && <p className="task-settings-error" role="alert">{error}</p>}
    </div>
  );
}
