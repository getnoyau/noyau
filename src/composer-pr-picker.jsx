// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { PrPicker } from "./git-pr.jsx";
import { tr } from "./i18n.js";

// Fenêtre « Citer une PR » du compositeur : le sélecteur du panneau Git, fermé par Échap ou un clic à l'extérieur.
export function ComposerPrPicker({ api, sessionId, onPick, onClose }) {
  const box = useRef(null);
  const [repo, setRepo] = useState(null);
  useEffect(() => {
    const away = (event) => { if (!box.current?.contains(event.target) && !event.target.closest?.(".agent-chat-pr-tool")) onClose(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return <div ref={box} className="agent-tag-panel agent-pr-picker" role="dialog" aria-label={tr("Citer une pull request")}
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header className="agent-pr-picker-head">
      <span><strong>{tr("Citer une pull request")}</strong>{repo && <small className="git-mono">{repo}</small>}</span>
      <button type="button" className="agent-pr-picker-close" aria-label={tr("Fermer")} onClick={onClose}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
      </button>
    </header>
    <PrPicker api={api} base={`/api/sessions/${encodeURIComponent(sessionId)}/git`} autoFocus onPick={onPick} onRepo={setRepo}/>
    <small className="agent-pr-picker-hint">{tr("L’agent reçoit le numéro et le titre ; astuce : tape « # » dans le message.")}</small>
  </div>;
}
