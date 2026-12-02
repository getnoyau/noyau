// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { formatElapsed } from "../shared/elapsed.js";
import { summarizeGroup } from "../shared/tool-feed.js";
import { currentLanguage, tr } from "./i18n.js";
import { summaryParts } from "./tool-activity.jsx";
import "./turn-fold.css";

// Ligne de repli d'un tour terminé : durée, outils utilisés, notes, échecs.
export function TurnFold({ fold, onToggle }) {
  const summary = summarizeGroup(fold.calls);
  const parts = summaryParts(summary);
  if (fold.notes) parts.push(tr(fold.notes > 1 ? "{0} notes" : "{0} note", fold.notes));
  const seconds = Math.round(fold.durationMs / 1000);
  const head = seconds >= 1 ? tr("A travaillé {0}", formatElapsed(fold.durationMs, currentLanguage())) : tr("Travail de l'agent");
  return <div className={`ny-turn-fold${fold.open ? " open" : ""}`} data-chat-id={fold.id}>
    <button type="button" aria-expanded={fold.open} onClick={onToggle} title={fold.open ? tr("Replier le travail de ce tour") : tr("Afficher le travail de ce tour")}>
      <span className="ny-turn-fold-chevron" aria-hidden="true">▸</span>
      <span className="ny-turn-fold-head">{head}</span>
      {parts.length > 0 && <span className="ny-turn-fold-parts">{parts.join(" · ")}</span>}
      {summary.failed > 0 && <span className="ny-turn-fold-failed">{tr(summary.failed > 1 ? "{0} échecs" : "{0} échec", summary.failed)}</span>}
    </button>
  </div>;
}
