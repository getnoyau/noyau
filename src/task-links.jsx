// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr, trCount } from "./i18n.js";
import "./task-links.css";

const TYPE_LABELS = { bug: "Bug", feature: "Évolution", chore: "Maintenance" };
const PR_LABELS = { open: "PR ouverte", draft: "PR brouillon", merged: "PR fusionnée", closed: "PR fermée" };

// What ties a task to the work: ticket key and type, the agent on it, its branch and PR, and how long it has been idle.
export function TaskLinkPills({ todo, onOpenAgent }) {
  const pr = todo.pr;
  const agentLabel = todo.sessionName || (todo.sessionId ? tr("Agent") : null);
  return (
    <>
      {todo.type && <span className={`todo-pill-badge task-type-pill type-${todo.type}`}>{tr(TYPE_LABELS[todo.type] || todo.type)}</span>}
      {agentLabel && (
        <button type="button" className={`todo-pill-badge task-agent-pill${todo.sessionArchived ? " archived" : ""}`} disabled={!onOpenAgent || todo.sessionArchived}
          onClick={(event) => { event.stopPropagation(); onOpenAgent?.(todo.sessionId); }}
          title={todo.sessionArchived ? tr("Agent archivé : {0}", agentLabel) : tr("Ouvrir l'agent {0}", agentLabel)}>
          <span>{agentLabel}</span>
        </button>
      )}
      {todo.branch && <span className="todo-pill-badge task-branch-pill" title={tr("Branche {0}", todo.branch)}><span>{todo.branch}</span></span>}
      {pr?.number && (
        pr.url
          ? <a className={`todo-pill-badge task-pr-pill pr-${pr.state || "open"}`} href={pr.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} title={tr(PR_LABELS[pr.state] || PR_LABELS.open)}>#{pr.number}</a>
          : <span className={`todo-pill-badge task-pr-pill pr-${pr.state || "open"}`} title={tr(PR_LABELS[pr.state] || PR_LABELS.open)}>#{pr.number}</span>
      )}
      {todo.jira?.url && (
        <a className={`todo-pill-badge task-jira-pill${todo.jira.error ? " has-error" : ""}`} href={todo.jira.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}
          title={todo.jira.error ? tr("Jira : {0}", todo.jira.error) : tr("Ouvrir {0} dans Jira ({1})", todo.jira.key, todo.jira.status || "")}>Jira</a>
      )}
      {todo.stale && <span className="todo-pill-badge task-stale-pill" title={tr("Aucune activité depuis {0} jours : à relancer, valider ou fermer.", todo.idleDays)}>{trCount(todo.idleDays, "{0} j sans activité", "{0} j sans activité")}</span>}
    </>
  );
}

export function TaskKeyPill({ todo, fallback, onCopy }) {
  const label = todo.key || fallback;
  return <button type="button" className={`todo-ref-pill${todo.key ? " task-key-pill" : ""}`} onClick={() => onCopy(label)} title={tr("Référence {0} — cliquer pour copier", label)}>{label}</button>;
}

// Noyau thinks the work is delivered but the evidence is weak: the founder decides.
export function TaskProposal({ todo, readOnly, onValidate, onDismiss }) {
  if (!todo.proposal) return null;
  return (
    <div className="task-proposal" role="status">
      <span className="task-proposal-text">
        <b>{tr("Semble terminée")}</b>
        {todo.proposal.evidence && <small>{todo.proposal.evidence}</small>}
      </span>
      {!readOnly && (
        <span className="task-proposal-actions">
          <button type="button" className="primary" onClick={(event) => { event.stopPropagation(); onValidate(); }}>{tr("Valider")}</button>
          <button type="button" className="ghost" onClick={(event) => { event.stopPropagation(); onDismiss(); }}>{tr("Ignorer")}</button>
        </span>
      )}
    </div>
  );
}

// Board-wide task rules and the style of the open project (Simple / Kanban or Tickets).
const syncLine = (sync) => {
  if (!sync) return "";
  const parts = [];
  if (sync.imported) parts.push(trCount(sync.imported, "{0} tâche importée", "{0} tâches importées"));
  if (sync.created) parts.push(trCount(sync.created, "{0} ticket créé dans Jira", "{0} tickets créés dans Jira"));
  if (sync.pushed || sync.pulled) parts.push(trCount((sync.pushed || 0) + (sync.pulled || 0), "{0} statut mis à jour", "{0} statuts mis à jour"));
  return parts.length ? parts.join(" · ") : tr("Déjà à jour.");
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

  if (!state) return <p className="task-settings-hint">{tr("Jira…")}</p>;
  if (link) {
    return (
      <div className="task-jira">
        <span className="task-jira-title">{tr("Source des tâches")}</span>
        <p className="task-jira-line">{tr("Jira ({0})", `${link.projectKey}${link.projectName ? ` · ${link.projectName}` : ""}`)}</p>
        {note && <p className="task-settings-hint">{note}</p>}
        <div className="task-jira-actions">
          <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run("unlink", async () => { await api(`/api/jira/links/${encodeURIComponent(project.id)}`, { method: "DELETE" }); await onChanged?.(); })}>{tr("Revenir aux tâches Noyau")}</button>
          <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => run("sync", async () => { const result = await api(`/api/jira/links/${encodeURIComponent(project.id)}/sync`, { method: "POST" }); setNote(syncLine(result.sync)); await onChanged?.(); })}>{busy === "sync" ? tr("Synchronisation…") : tr("Synchroniser")}</button>
        </div>
      </div>
    );
  }
  if (!account) {
    return (
      <form className="task-jira" onSubmit={connect}>
        <span className="task-jira-title">{tr("Source des tâches : Noyau")}</span>
        <p className="task-settings-hint">{tr("Pour suivre ce projet dans Jira Cloud, connecte ton site avec un jeton d'API Atlassian. Le jeton reste sur le serveur.")}</p>
        <label><span>{tr("Adresse du site")}</span><input type="url" placeholder="https://equipe.atlassian.net" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} required /></label>
        <label><span>{tr("E-mail Atlassian")}</span><input type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></label>
        <label><span>{tr("Jeton d'API")}</span><input type="password" autoComplete="off" value={form.token} onChange={(event) => setForm({ ...form, token: event.target.value })} required /></label>
        <div className="task-jira-actions"><button type="submit" className="primary" disabled={Boolean(busy)}>{busy === "connect" ? tr("Vérification…") : tr("Connecter Jira")}</button></div>
      </form>
    );
  }
  return (
    <div className="task-jira">
      <span className="task-jira-title">{tr("Source des tâches : Noyau")}</span>
      <p className="task-jira-line">{tr("Jira connecté : {0} ({1})", account.displayName || account.email, account.host)}</p>
      <label>
        <span>{tr("Suivre ce projet dans Jira")}</span>
        <select value={projectKey} onChange={(event) => setProjectKey(event.target.value)} disabled={!projects?.length}>
          {!projects && <option value="">{tr("Chargement des projets…")}</option>}
          {projects && !projects.length && <option value="">{tr("Aucun projet Jira accessible")}</option>}
          {(projects || []).map((item) => <option key={item.key} value={item.key}>{`${item.key} · ${item.name}`}</option>)}
        </select>
      </label>
      <div className="task-jira-actions">
        <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => run("disconnect", async () => { await api("/api/jira", { method: "DELETE" }); setProjects(null); setState({ account: null }); })}>{tr("Déconnecter")}</button>
        <button type="button" className="primary" disabled={Boolean(busy) || !projectKey} onClick={() => run("link", async () => { const result = await api(`/api/jira/links/${encodeURIComponent(project.id)}`, { method: "PUT", body: JSON.stringify({ projectKey }) }); setNote(syncLine(result.sync)); await onChanged?.(); })}>{busy === "link" ? tr("Liaison…") : tr("Relier")}</button>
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
    <div className="task-settings" role="dialog" aria-label={tr("Réglages des tâches")} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <header>
        <b>{tr("Réglages des tâches")}</b>
        <button type="button" className="ghost task-settings-close" onClick={onClose} aria-label={tr("Fermer")}>×</button>
      </header>
      <label>
        <span>{tr("Style par défaut")}</span>
        <select value={settings?.defaultTaskMode || "kanban"} onChange={(event) => save({ defaultTaskMode: event.target.value })}>
          <option value="kanban">{tr("Simple / Kanban")}</option>
          <option value="tickets">{tr("Tickets")}</option>
        </select>
      </label>
      <label>
        <span>{tr("Signaler inactive après (jours, 0 = jamais)")}</span>
        <input type="number" min="0" max="365" inputMode="numeric" value={staleDays} onChange={(event) => setStaleDays(event.target.value)}
          onBlur={() => { if (Number(staleDays) !== settings?.staleDays) save({ staleDays: Number(staleDays) }); }} />
      </label>
      <label>
        <span>{tr("Clôture automatique")}</span>
        <select value={settings?.autoClose || "merged"} onChange={(event) => save({ autoClose: event.target.value })}>
          <option value="merged">{tr("Quand la PR est fusionnée")}</option>
          <option value="off">{tr("Jamais : proposer seulement")}</option>
        </select>
      </label>
      {project && (
        <fieldset>
          <legend>{tr("Projet {0}", project.name)}</legend>
          <label>
            <span>{tr("Style")}</span>
            <select value={project.taskMode || ""} onChange={(event) => saveProject({ taskMode: event.target.value || null })}>
              <option value="">{tr("Par défaut ({0})", tr(settings?.defaultTaskMode === "tickets" ? "Tickets" : "Simple / Kanban"))}</option>
              <option value="kanban">{tr("Simple / Kanban")}</option>
              <option value="tickets">{tr("Tickets")}</option>
            </select>
          </label>
          {api && <JiraSource api={api} project={project} onChanged={onJiraChanged} onError={setError} />}
          {projectTask?.mode === "tickets" && projectTask?.backend !== "jira" && (
            <label>
              <span>{tr("Préfixe des tickets")}</span>
              <input value={prefix} maxLength={10} autoCapitalize="characters" onChange={(event) => setPrefix(event.target.value.toUpperCase())}
                onBlur={() => { if (prefix && prefix !== projectTask.prefix) saveProject({ ticketPrefix: prefix }); }} />
            </label>
          )}
        </fieldset>
      )}
      <p className="task-settings-hint">{tr("Une tâche n'est terminée seule que sur une preuve forte (PR fusionnée, commit sur la branche principale). Sinon Noyau propose et tu valides.")}</p>
      {error && <p className="task-settings-error" role="alert">{error}</p>}
    </div>
  );
}
