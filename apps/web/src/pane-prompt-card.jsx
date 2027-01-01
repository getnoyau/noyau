// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr, trKey } from "./i18n.js";
import { describePrompt, optionTone } from "../../../packages/shared/approval-card.js";
import { chipLabel } from "./tool-activity.jsx";
import { AskedFrame, askedOf } from "./asked-frame.jsx";
import { usePersona } from "./use-persona.js";

const TONE_LABELS = { accept: trKey("api.accept"), always: trKey("misc.alwaysAccept"), reject: trKey("common.decline") };

// Keys 1 to 9: answer with the matching option, except while typing.
// With several conversations on screen (Multichat), only the focused one answers.
function useNumberKeys(options, enabled, onPick, scope) {
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
      const active = document.activeElement;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;
      const root = scope.current?.closest(".agent-conversation");
      if (root && document.querySelectorAll(".agent-conversation").length > 1 && !root.contains(active)) return;
      const option = options.find((item) => item.index === Number(event.key) && !item.freeText);
      if (!option) return;
      event.preventDefault();
      pick.current(option);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [options, enabled]);
}

function Asked({ asked, onTerminal }) {
  const { technical } = usePersona();
  return <>
    {asked.source === "call" && <span className="pane-prompt-tool">{chipLabel(asked, technical)}</span>}
    <AskedFrame asked={asked} onTerminal={onTerminal}/>
  </>;
}

// After the answer: the same frame, closed with an "allowed" or "denied" badge.
export function PanePromptOutcome({ outcome }) {
  const tone = optionTone(outcome.label);
  const allowed = tone === "accept" || tone === "always";
  if (!outcome.approval) return <div className="pane-prompt-sent">{tr("conversation.answerSent", outcome.label)}</div>;
  return <section className={`pane-prompt approval resolved ${allowed ? "is-allowed" : "is-denied"}`} aria-label={tr("pane.permissionRequested")}>
    <header className="pane-prompt-head"><span className="pane-prompt-kind">{tr("pane.permissionRequested")}</span></header>
    <Asked asked={outcome.asked}/>
    <span className="pane-prompt-badge" role="status">{allowed ? tr("pane.allowed") : tr("pane.denied")}</span>
  </section>;
}

export function PanePromptCard({ prompt, busy, error, onAnswer, onTerminal = null }) {
  const [text, setText] = useState("");
  useEffect(() => setText(""), [prompt.fingerprint]);
  const card = useMemo(() => describePrompt(prompt), [prompt]);
  const free = card.options.find((option) => option.freeText);
  const section = useRef(null);
  useNumberKeys(card.options, !busy, (option) => onAnswer(option), section);
  const approval = card.kind === "approval";
  const asked = approval ? askedOf(prompt, card) : null;
  return <section ref={section} className={`pane-prompt ${card.kind}`} aria-label={approval ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}>
    <header className="pane-prompt-head">
      <span className="pane-prompt-kind">{approval ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}</span>
      {!prompt.multi && <small>{tr("pane.press1Answer", Math.min(9, card.options.filter((option) => !option.freeText).length))}</small>}
    </header>
    {prompt.steps.length > 1 && <div className="pane-prompt-steps">{prompt.steps.map((step, index) => <span key={index} className={step.done ? "done" : ""}>{step.done ? "✓ " : ""}{step.label}</span>)}</div>}
    {asked?.kind === "command" && <p className="pane-prompt-lead">{tr("pane.agentRequestsPermissionToRun")}</p>}
    {asked ? <Asked asked={asked} onTerminal={onTerminal}/> : card.context && <pre className="pane-prompt-context">{card.context}</pre>}
    {card.title && <p className="pane-prompt-title">{card.title}</p>}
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
      <input value={text} disabled={busy} maxLength={4000} onChange={(event) => setText(event.target.value)} placeholder={tr("pane.otherAnswer2")} aria-label={tr("pane.otherAnswer")}/>
      <button type="submit" disabled={busy || !text.trim()}>{tr("common.send")}</button>
    </form>}
    {prompt.notice && <small className="pane-prompt-hint">{prompt.notice}</small>}
    {prompt.multi && <small className="pane-prompt-hint">{tr("pane.multipleChoiceEachClickTicks")}</small>}
    {error && <small className="pane-prompt-error" role="alert">{error}</small>}
  </section>;
}
