// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { noyauConfirm } from "../dialog-host.jsx";
import { useEscape } from "../use-dismiss.js";
import { tr } from "../i18n.js";
import { assistantMeta } from "./engines.js";
import { api } from "./api.js";
import { AgentIcon } from "./project-icons.jsx";
import { visibleStateLabel } from "../shell/state-words.js";
import { formatCommentDate } from "./comments.jsx";
import { relativeToNow } from "../relative-date.js";

const RelativeTime = ({ date }) => (date ? relativeToNow(date) : tr("api.unknown"));

const CONTEXT_GAUGE_STEPS = 10;

// Graduated gauge: each notch is 10% of the window used.
// State dot and its word; calm states keep the word for screen readers only, unless the dot would stand alone on its line.
export function AgentStateText({ session, separator = " · ", withCalmWord = false }) {
  const state = session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available";
  const rawLabel = session.agentStatus?.label || "Available";
  const shown = withCalmWord ? rawLabel : visibleStateLabel(state, rawLabel);
  return <>
    <i className={`agent-state-dot ${state}`} aria-hidden="true" />
    {" "}{shown ? <>{tr(shown)}{separator}</> : <span className="ny-sr-only">{tr(rawLabel)}{separator}</span>}
  </>;
}

function ContextGauge({ advice, small = false }) {
  if (!advice) return null;
  const used = Math.max(0, Math.min(100, 100 - advice.percent));
  const lit = Math.round((used / 100) * CONTEXT_GAUGE_STEPS);
  return (
    <span className={`context-gauge ${advice.level}${small ? " small" : ""}`} title={`${tr("app.contextRemaining", advice.percent)}${advice.message ? ` · ${tr(advice.message)}` : ""}`}>
      <span className="context-gauge-steps" aria-hidden="true">
        {Array.from({ length: CONTEXT_GAUGE_STEPS }, (_, index) => <i key={index} className={index < lit ? "on" : ""} />)}
      </span>
      <b>{advice.estimated ? "~" : ""}{advice.percent}%</b>
    </span>
  );
}

export function DashboardAgentCard({ session, onOpen, onEdit, onFavorite, onArchive }) {
  const [descOpen, setDescOpen] = useState(false);
  useEscape(descOpen, () => setDescOpen(false));
  return (
    <article className="agent-card">
      <button className="agent-card-open" onClick={() => onOpen(session.id)}>
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} />
        <span className="agent-info">
          <strong>
            <b className={`assistant-chip ${session.assistant}`} title={`${assistantMeta[session.assistant]?.label || session.assistant}${session.switchedFrom ? tr("app.switched", assistantMeta[session.switchedFrom]?.label || session.switchedFrom) : ""}`}>{assistantMeta[session.assistant]?.glyph || "?"}</b>
            {session.switchedFrom && <i className="switched-mark" title={tr("app.switched2", assistantMeta[session.switchedFrom]?.label || session.switchedFrom)}>↔</i>}
            {session.favorite && <b className="favorite-star" title={tr("common.favourite")} aria-label={tr("common.favourite")}>★</b>}
            <span className="agent-name">{session.name}</span>
            {session.canEdit === false && <b className="shared-chip" title={tr("app.agentShared", session.owner?.name || "autre profil")}>⇄ {session.owner?.name || tr("common.shared3")}</b>}
            {session.canEdit !== false && session.shared && <b className="shared-chip own" title={tr("app.agentSharedOtherProfiles")}>⇄<span className="shared-chip-label">{" "}{tr("common.shared3")}</span></b>}
          </strong>
          {session.description ? (
            <small className="agent-desc-line" title={session.description}>
              <span className="agent-desc-text">{session.description}</span>
              <span className="agent-desc-sub"> · {session.project?.name || tr("common.noProject")}</span>
            </small>
          ) : (
            <small>{session.project?.name || tr("common.noProject")} · {session.cwd || session.id}</small>
          )}
          <em><AgentStateText session={session} />{session.contextAdvice ? <><ContextGauge advice={session.contextAdvice} small /> · </> : Number.isFinite(Number(session.usage?.contextPercent)) ? <>{session.usage.contextPercent}{tr("app.context")} · </> : null}<RelativeTime date={session.activityAt} /></em>
        </span>
        <span className="open-arrow">›</span>
      </button>
      {descOpen && (
        <>
          <div className="agent-desc-backdrop" onClick={(e) => { e.stopPropagation(); setDescOpen(false); }} />
          <div className="agent-desc-popover card-desc-popover" onClick={(e) => e.stopPropagation()}>
          <div className="agent-desc-popover-head">
            <strong>{session.name}</strong>
            <button type="button" onClick={() => setDescOpen(false)} aria-label={tr("common.close")}>×</button>
          </div>
          <p>{session.description || tr("common.noDescriptionSetAgent")}</p>
          {session.managed && session.canEdit !== false && onEdit && (
            <button
              type="button"
              className="agent-desc-edit-link"
              onClick={() => {
                setDescOpen(false);
                onEdit(session.id);
              }}
            >
              {tr("common.edit")}
            </button>
          )}
        </div>
      </>)}
      {session.managed && session.canEdit !== false && (
        <div className="agent-card-actions">
          <button
            type="button"
            className="agent-desc-btn"
            title={session.description ? tr("app.description", session.description) : tr("app.viewAgentDescription")}
            onClick={() => setDescOpen((v) => !v)}
            aria-label={tr("common.agentDescription")}
          >
            <AppIcon name="info" size={15} />
          </button>
          <button className={`agent-card-favorite ${session.favorite ? "active" : ""}`} onClick={() => onFavorite(session)} aria-label={`${session.favorite ? tr("common.remove") : tr("common.add")} favori`}>★</button>
          {!session.core && <button className="agent-card-archive" onClick={() => onArchive(session)} title={tr("app.closeAgentArchiveQuit")} aria-label={tr("app.close", session.name)}>⏻</button>}
          <button className="agent-card-edit" onClick={() => onEdit(session.id)} aria-label={tr("app.editVerbEdit", session.name)} title={tr("common.editVerbEdit")}>✎<span className="agent-card-edit-label">{" "}{tr("common.editVerbEdit")}</span></button>
        </div>
      )}
    </article>
  );
}

const ARCHIVES_SHOWN = 50;

function archiveReason(archive) {
  if (archive.reason === "inactive") return archive.inactiveDays > 1 ? tr("app.archivedInactiveDays", archive.inactiveDays) : tr("app.archivedInactiveDay");
  return archive.closedBy ? tr("app.archivedClosedBy", archive.closedBy) : "";
}

// flat: the list alone, always open, inside a window that already carries the title.
export function AgentArchives({ onOpen, compact = false, flat = false }) {
  const [archives, setArchives] = useState([]);
  const [open, setOpen] = useState(flat);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(0);
  // Hundreds of rows are not drawn at once: the newest first, the rest on request.
  const [shown, setShown] = useState(ARCHIVES_SHOWN);

  const load = useCallback(async () => {
    try {
      const result = await api("/api/agents/archives");
      setLimit(result.limit || 0);
      setArchives(result.archives || []);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // An archive elsewhere on the screen refreshes the list immediately.
    window.addEventListener("noyau:archives", load);
    const timer = setInterval(load, open ? 20_000 : 60_000);
    return () => { window.removeEventListener("noyau:archives", load); clearInterval(timer); };
  }, [open, load]);

  async function restore(archive) {
    setBusy(archive.id);
    try {
      const result = await api(`/api/agents/archives/${encodeURIComponent(archive.id)}/restore`, { method: "POST" });
      setArchives(result.archives || []);
      setError("");
      if (result.session?.id) onOpen?.(result.session.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function forget(archive) {
    if (!await noyauConfirm(tr(archive.hasConversation ? "app.permanentlyForgetArchiveWithConversation" : "app.permanentlyForgetArchive", archive.name), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    setBusy(archive.id);
    try {
      const result = await api(`/api/agents/archives/${encodeURIComponent(archive.id)}`, { method: "DELETE" });
      setArchives(result.archives || []);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  // The one the next closed agent will delete by itself: only a full archive, only one without a conversation.
  const next = limit > 0 && archives.length >= limit ? archives.findLast((archive) => !archive.hasConversation) : null;

  const list = <>
      {error && <p className="finance-error">{error}</p>}
      {next && <p className="agent-archive-limit" role="status">{tr("app.archiveFullNext", next.name)}</p>}
      <div className="agent-archive-list">
        {archives.slice(0, shown).map((archive) => (
          <article className="agent-archive-row" key={archive.id} title={archive.cwd || ""}>
            <div className="agent-archive-row__info">
              <strong>{archive.name}</strong>
              <small>
                {[assistantMeta[archive.assistant]?.label || archive.assistant, archive.cwd ? ` ${archive.cwd.split("/").filter(Boolean).pop()}` : null, formatCommentDate(archive.archivedAt)].filter(Boolean).join(" · ")}
                {archive.reason === "reaped" ? tr("app.closedOwn") : ""}
              </small>
              {archiveReason(archive) && <small className="agent-archive-reason">{archiveReason(archive)}</small>}
            </div>
            <div className="agent-archive-actions">
              <button className="agent-archive-restore" aria-label={`Restaurer ${archive.name}`} onClick={() => restore(archive)} disabled={busy === archive.id} title={tr("app.resumeAgentThread")}>
                {busy === archive.id ? "…" : <>↺<span>{" "}{tr("common.restore")}</span></>}
              </button>
              <button className="agent-archive-forget" onClick={() => forget(archive)} disabled={busy === archive.id} title={tr("app.permanentlyForgetArchive2")} aria-label={`Oublier ${archive.name}`}><AppIcon name="trash" size={16}/></button>
            </div>
          </article>
        ))}
        {archives.length > shown && <button type="button" className="agent-archive-more" onClick={() => setShown((count) => count + ARCHIVES_SHOWN)}>{tr("app.archivesShowMore", archives.length - shown)}</button>}
        {!archives.length && <p className="todo-column-empty">{tr("app.noArchivedAgentsYet")}</p>}
      </div>
  </>;
  if (flat) return <div className="agent-archives is-flat">{list}</div>;
  return (
    <details className={`agent-archives ${compact ? "compact" : ""}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="agent-group-chevron">›</span>
        <strong>{tr("app.archivedAgents")}</strong>
        <small>{archives.length ? tr(archives.length > 1 ? "misc.restorablePlural" : "{0} restorable", archives.length) : tr("common.none")}</small>
      </summary>
      {list}
    </details>
  );
}
