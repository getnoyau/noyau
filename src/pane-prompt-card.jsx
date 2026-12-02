// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { describePrompt } from "../shared/approval-card.js";

const TONE_LABELS = { accept: "Accepter", always: "Toujours accepter", reject: "Refuser" };

// Touches 1 à 9 : répond à l'option correspondante, sauf pendant une saisie.
function useNumberKeys(options, enabled, onPick) {
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
      const active = document.activeElement;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;
      const option = options.find((item) => item.index === Number(event.key) && !item.freeText);
      if (!option) return;
      event.preventDefault();
      pick.current(option);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [options, enabled]);
}

export function PanePromptCard({ prompt, busy, error, onAnswer }) {
  const [text, setText] = useState("");
  useEffect(() => setText(""), [prompt.fingerprint]);
  const card = useMemo(() => describePrompt(prompt), [prompt]);
  const free = card.options.find((option) => option.freeText);
  useNumberKeys(card.options, !busy, (option) => onAnswer(option));
  const approval = card.kind === "approval";
  return <section className={`pane-prompt ${card.kind}`} aria-label={approval ? tr("Autorisation demandée") : tr("Question de l'agent")}>
    <header className="pane-prompt-head">
      <span className="pane-prompt-kind">{approval ? tr("Autorisation demandée") : tr("Question de l'agent")}</span>
      {!prompt.multi && <small>{tr("Touches 1 à {0} pour répondre", Math.min(9, card.options.filter((option) => !option.freeText).length))}</small>}
    </header>
    {prompt.steps.length > 1 && <div className="pane-prompt-steps">{prompt.steps.map((step, index) => <span key={index} className={step.done ? "done" : ""}>{step.done ? "✓ " : ""}{step.label}</span>)}</div>}
    {card.title && <p className="pane-prompt-title">{card.title}</p>}
    {card.context && <pre className="pane-prompt-context">{card.context}</pre>}
    <div className="pane-prompt-options">
      {card.options.filter((option) => !option.freeText).map((option) => <button type="button" key={option.index} disabled={busy} aria-pressed={option.checked ?? undefined} className={`${option.checked ? "checked" : ""} ${option.tone ? `tone-${option.tone}` : ""}`.trim()} title={option.tone ? tr(TONE_LABELS[option.tone]) : undefined} onClick={() => onAnswer(option)}>
        <kbd aria-hidden="true">{option.index}</kbd>
        <span>
          <strong>{option.checked !== null && <i aria-hidden="true">{option.checked ? "☑" : "☐"}</i>}{option.label}</strong>
          {option.description && <small>{option.description}</small>}
        </span>
      </button>)}
    </div>
    {free && <form className="pane-prompt-free" onSubmit={(event) => { event.preventDefault(); if (text.trim()) onAnswer(free, text); }}>
      <input value={text} disabled={busy} maxLength={4000} onChange={(event) => setText(event.target.value)} placeholder={tr("Autre réponse…")} aria-label={tr("Autre réponse")}/>
      <button type="submit" disabled={busy || !text.trim()}>{tr("Envoyer")}</button>
    </form>}
    {prompt.multi && <small className="pane-prompt-hint">{tr("Choix multiples : chaque clic coche ou décoche, puis valide avec Submit.")}</small>}
    {error && <small className="pane-prompt-error" role="alert">{error}</small>}
  </section>;
}
