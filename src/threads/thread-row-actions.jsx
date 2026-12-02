// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../i18n.js";
import { ThreadIcon } from "./thread-icons.jsx";
import { openThreadMenu, runThreadAction } from "./thread-actions.js";
import { primaryAction } from "./threads-host.jsx";
import { startDragRange } from "./drag-range.js";

// Actions révélées au survol d'une ligne : action principale de la voie (glissable sur une plage) et menu ⋯.
export function ThreadRowActions({ session, lane, sessionsById }) {
  if (session.canEdit === false) return <span className="ny-thread-actions"><button type="button" className="ny-thread-more" aria-label={tr("Actions du fil {0}", session.name)} onClick={(event) => openThreadMenu(session, event)}><ThreadIcon name="more" size={14} /></button></span>;
  const primary = primaryAction(lane);
  // Épinglé = suivi en continu : pas de bouton « Régler » au survol (il reste dans le menu ⋯).
  const showPrimary = !(session.favorite && primary.type === "settle");
  const commit = (ids) => runThreadAction(ids.map((id) => sessionsById.get(id)).filter(Boolean), { type: primary.type });
  return (
    <span className="ny-thread-actions">
      {showPrimary && <button type="button" className="ny-thread-primary" aria-label={`${primary.label} · ${session.name}`} title={tr("{0} · glisser pour en prendre plusieurs", primary.label)}
        onPointerDown={(event) => startDragRange(event, { anchorId: session.id, onCommit: commit })}
        onClick={(event) => { if (event.detail === 0) commit([session.id]); }}>
        <ThreadIcon name={primary.icon} size={14} />
      </button>}
      <button type="button" className="ny-thread-more" aria-label={tr("Actions du fil {0}", session.name)} aria-haspopup="menu" onClick={(event) => openThreadMenu(session, event)}><ThreadIcon name="more" size={14} /></button>
    </span>
  );
}
