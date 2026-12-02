// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "./i18n.js";
import "./resync-indicator.css";

// Retour sur une conversation affichée depuis la copie locale : barre fine et pastille tant que le serveur n'a pas répondu.
export function ResyncIndicator({ state, onJump }) {
  if (!state) return null;
  const { phase, count = 0 } = state;
  return <div className={`agent-chat-resync ${phase}`} data-phase={phase}>
    {phase === "syncing" && <span className="agent-chat-resync-bar" aria-hidden="true"/>}
    <span className="agent-chat-resync-anchor">
      {phase === "syncing" && <span className="agent-chat-resync-pill" role="status"><i aria-hidden="true"/>{tr("Mise à jour de la conversation…")}</span>}
      {phase === "done" && <span className="agent-chat-resync-pill" role="status">{tr("À jour")}</span>}
      {phase === "new" && <button type="button" className="agent-chat-resync-pill" role="status" onClick={onJump}>{count === 1 ? tr("1 nouveau message") : tr("{0} nouveaux messages", count)}</button>}
    </span>
  </div>;
}
