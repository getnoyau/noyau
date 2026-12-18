// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trKey } from "./i18n.js";

const SUGGESTIONS = [
  [trKey("api.fixSpelling"), "Fix spelling, grammar and punctuation without changing the meaning or tone."],
  [trKey("misc.checklist"), "Turn the content into a checkbox list (- [ ]), one action per line."],
  [trKey("api.format"), "Improve the formatting: section headings, lists and short paragraphs, without changing the text."],
  [trKey("api.summarize"), "Add a 3 to 5 point summary at the top, then keep the note intact below it."],
  [trKey("api.shorter"), "Cut the note in half while keeping all the important information."],
  [trKey("misc.translate"), "Translate the whole note into English if it is in another language, otherwise into French."],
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
      if (current.current !== sent) { setError(tr("notes.noteChangedMeantimeRunRequest")); return; }
      onApply(result.body);
      setUndo({ before: sent, after: result.body });
      setPrompt("");
    } catch (failure) {
      if (!controller.signal.aborted) setError(tr(failure.message || "The AI is not responding. Try again in a moment."));
    } finally {
      if (abort.current === controller) { abort.current = null; setBusy(false); }
    }
  }

  const cancel = () => { abort.current?.abort(); abort.current = null; setBusy(false); };

  return <div className="nyn-ai" role="region" aria-label={tr("notes.askAi")} aria-busy={busy || undefined}>
    <form className="nyn-ai-row" onSubmit={(event) => { event.preventDefault(); run(prompt); }}>
      <AppIcon name="sparkle" size={15}/>
      <input ref={input} value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); if (busy) cancel(); else onClose(); } }}
        placeholder={phone ? tr("notes.askAi2") : tr("notes.askAiFixTurnInto")} aria-label={tr("notes.instructionAi")} maxLength={1000} enterKeyHint="send"/>
      {busy
        ? <button type="button" className="nyn-ai-secondary" onClick={cancel}>{tr("common.stopVerb")}</button>
        : (!phone || prompt.trim()) && <button type="submit" className="nyn-ai-primary" disabled={!prompt.trim()}>{tr("common.apply")}</button>}
      <button type="button" className="nyn-icon" aria-label={tr("common.close")} title={tr("common.close")} onClick={() => { cancel(); onClose(); }}><AppIcon name="close" size={14}/></button>
    </form>
    {busy ? <p className="nyn-ai-status" role="status"><span className="nyn-ai-spinner" aria-hidden="true"/>{tr("notes.aiRewritingNote")}</p>
      : error ? <p className="nyn-ai-status nyn-ai-error" role="alert">{error}</p>
      : undo ? <p className="nyn-ai-status" role="status"><AppIcon name="check" size={13}/>{tr("notes.noteUpdatedAi")}<button type="button" className="nyn-ai-link" onClick={() => { onApply(undo.before); setUndo(null); }}>{tr("common.cancelEdit")}</button></p>
      : <div className="nyn-ai-chips">{SUGGESTIONS.map(([label, instruction]) => <button type="button" key={label} onClick={() => run(instruction)}>{tr(label)}</button>)}</div>}
  </div>;
}
