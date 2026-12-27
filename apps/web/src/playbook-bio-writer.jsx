// SPDX-License-Identifier: AGPL-3.0-only
// Under the bio: have it rewritten by the AI, in the form's language and with a short instruction, and take it back.
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

export const LANGUAGE_LABEL = { en: "English", fr: "Français", es: "Español", de: "Deutsch" };

// The two AI refusals a person can act on get their own sentence; anything else is the server's.
export const aiError = (failure) => failure.status === 429 ? tr("playbooks.aiNoQuota") : failure.status === 503 ? tr("playbooks.aiUnavailable") : failure.message;

// False once the component left the screen: the form of another project must not get its late answers.
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return mounted;
}

// stale: the language changed since the bio was written, so a rewrite is offered, never done alone.
export function BioWriter({ api, projectId, playbookId, values, stale, previous, isWriting, onWriting, onWritten, onRestore }) {
  const [instruction, setInstruction] = useState("");
  const [error, setError] = useState("");
  const mounted = useMounted();
  async function write() {
    onWriting(true); setError("");
    const language = values.language;
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(projectId)}/playbooks/form/${encodeURIComponent(playbookId)}/bio`, { method: "POST", body: JSON.stringify({ brand: values.brand, bio: values.bio, link: values.link, tone: values.tone, language, instruction }) });
      if (mounted.current) onWritten(reply.bio, language);
    } catch (failure) { if (mounted.current) setError(aiError(failure)); } finally { if (mounted.current) onWriting(false); }
  }
  const language = LANGUAGE_LABEL[values.language] || values.language;
  return <div className="pb-ai" data-testid="pb-bio-writer">
    <div className="pb-ai-row">
      <input type="text" value={instruction} maxLength={200} onChange={(event) => setInstruction(event.target.value)} aria-label={tr("playbooks.bioInstruction")} placeholder={tr("playbooks.bioInstructionExample")} data-testid="pb-bio-instruction"
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (!isWriting) write(); } }} />
      <button type="button" className="ghost" onClick={write} disabled={isWriting} data-testid="pb-bio-rewrite"><AppIcon name="sparkle" size={14} />{isWriting ? tr("playbooks.writing") : values.bio ? tr("playbooks.rewrite") : tr("playbooks.write")}</button>
      {previous !== null && <button type="button" className="ghost" onClick={onRestore} disabled={isWriting} data-testid="pb-bio-restore"><AppIcon name="refresh" size={14} />{tr("playbooks.previousText")}</button>}
    </div>
    {error ? <p className="pb-field-error" role="alert">{error}</p>
      : stale && values.bio && <p className="pb-muted" role="status" data-testid="pb-bio-stale">{tr("playbooks.bioOtherLanguage", language)} <button type="button" className="pb-ai-link" onClick={write} disabled={isWriting}>{tr("playbooks.rewriteIn", language)}</button></p>}
  </div>;
}
