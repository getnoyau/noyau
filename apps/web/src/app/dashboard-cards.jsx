// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { useEscape } from "../use-dismiss.js";
import { tr } from "../i18n.js";
import { assistantMeta } from "./engines.js";
import { AgentIcon } from "./project-icons.jsx";
import { visibleStateLabel } from "../shell/state-words.js";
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
