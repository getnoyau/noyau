// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const SUGGESTIONS = [
  ["Corriger l'orthographe", "Corrige l'orthographe, la grammaire et la ponctuation sans changer le sens ni le ton."],
  ["En checklist", "Transforme le contenu en liste de cases à cocher (- [ ]), une action par ligne."],
  ["Mettre en forme", "Améliore la mise en forme : titres de section, listes et paragraphes courts, sans changer le texte."],
  ["Résumer", "Ajoute en tête un résumé de 3 à 5 points, puis garde la note intacte en dessous."],
  ["Plus court", "Raccourcis la note de moitié en gardant toutes les informations importantes."],
  ["Traduire", "Traduis toute la note en anglais si elle est en français, sinon en français."],
];

// Prompt bar over a note: the AI rewrites the current draft, which the editor then saves like any edit.
export function NoteAi({ api, noteId, title, body, onApply, onClose, phone = false }) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState(null);
  const input = useRef(null);
  const abort = useRef(null);
  const current = useRef(body);
  current.current = body;

  useEffect(() => { if (!phone) input.current?.focus(); return () => abort.current?.abort(); }, [phone]);
  useEffect(() => { if (undo && body !== undo.after) setUndo(null); }, [body, undo]);

  async function run(instruction) {
    const text = String(instruction || "").trim();
    if (!text || busy) return;
    const sent = current.current;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true); setError(""); setUndo(null);
    try {
      const result = await api(`/api/notes/${encodeURIComponent(noteId)}/ai`, { method: "POST", body: JSON.stringify({ prompt: text, title, body: sent }), signal: controller.signal });
      if (controller.signal.aborted) return;
      if (current.current !== sent) { setError(tr("La note a changé pendant ce temps : relancez la demande.")); return; }
      onApply(result.body);
      setUndo({ before: sent, after: result.body });
      setPrompt("");
    } catch (failure) {
      if (!controller.signal.aborted) setError(tr(failure.message || "L'IA ne répond pas. Réessayez dans un instant."));
    } finally {
      if (abort.current === controller) { abort.current = null; setBusy(false); }
    }
  }

  const cancel = () => { abort.current?.abort(); abort.current = null; setBusy(false); };

  return <div className="nyn-ai" role="region" aria-label={tr("Demander à l'IA")} aria-busy={busy || undefined}>
    <form className="nyn-ai-row" onSubmit={(event) => { event.preventDefault(); run(prompt); }}>
      <AppIcon name="sparkle" size={15}/>
      <input ref={input} value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); if (busy) cancel(); else onClose(); } }}
        placeholder={phone ? tr("Demandez à l'IA…") : tr("Demandez à l'IA : corriger, mettre en checklist, résumer…")} aria-label={tr("Consigne pour l'IA")} maxLength={1000} enterKeyHint="send"/>
      {busy
        ? <button type="button" className="nyn-ai-secondary" onClick={cancel}>{tr("Arrêter")}</button>
        : (!phone || prompt.trim()) && <button type="submit" className="nyn-ai-primary" disabled={!prompt.trim()}>{tr("Appliquer")}</button>}
      <button type="button" className="nyn-icon" aria-label={tr("Fermer")} title={tr("Fermer")} onClick={() => { cancel(); onClose(); }}><AppIcon name="close" size={14}/></button>
    </form>
    {busy ? <p className="nyn-ai-status" role="status"><span className="nyn-ai-spinner" aria-hidden="true"/>{tr("L'IA réécrit la note…")}</p>
      : error ? <p className="nyn-ai-status nyn-ai-error" role="alert">{error}</p>
      : undo ? <p className="nyn-ai-status" role="status"><AppIcon name="check" size={13}/>{tr("Note modifiée par l'IA.")}<button type="button" className="nyn-ai-link" onClick={() => { onApply(undo.before); setUndo(null); }}>{tr("Annuler la modification")}</button></p>
      : <div className="nyn-ai-chips">{SUGGESTIONS.map(([label, instruction]) => <button type="button" key={label} onClick={() => run(instruction)}>{tr(label)}</button>)}</div>}
  </div>;
}
