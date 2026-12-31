// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { formatElapsed } from "../../../packages/shared/elapsed.js";
import { summarizeGroup } from "../../../packages/shared/tool-feed.js";
import { currentLanguage, tr, trCount } from "./i18n.js";
import { summaryParts } from "./tool-activity.jsx";
import "./turn-fold.css";

// Fold row of a finished turn: duration, tools used, notes, failures.
export function TurnFold({ fold, onToggle }) {
  const summary = summarizeGroup(fold.calls);
  const parts = summaryParts(summary);
  if (fold.notes) parts.push(tr(fold.notes > 1 ? "{0} notes" : "{0} note", fold.notes));
  if (summary.background) parts.push(trCount(summary.background, "tool.backgroundOne", "tool.backgroundMany"));
  const seconds = Math.round(fold.durationMs / 1000);
  const head = seconds >= 1 ? tr("turn.worked", formatElapsed(fold.durationMs, currentLanguage())) : tr("turn.agentWork");
  return <div className={`ny-turn-fold${fold.open ? " open" : ""}`} data-chat-id={fold.id}>
    <button type="button" aria-expanded={fold.open} onClick={onToggle} title={fold.open ? tr("turn.collapseTurnsWork") : tr("turn.showTurnsWork")}>
      <span className="ny-turn-fold-chevron" aria-hidden="true">▸</span>
      <span className="ny-turn-fold-head">{head}</span>
      {parts.length > 0 && <span className="ny-turn-fold-parts">{parts.join(" · ")}</span>}
      {summary.failed > 0 && <span className="ny-turn-fold-failed">{tr(summary.failed > 1 ? "{0} failures" : "{0} failure", summary.failed)}</span>}
    </button>
  </div>;
}
