// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr, trKey } from "./i18n.js";
import { describePrompt, optionTone } from "../../../packages/shared/approval-card.js";
import { chipLabel } from "./tool-activity.jsx";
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

// What the agent wants to run: the command itself, otherwise the tool's JSON input.
export function toolPayload(tool) {
  if (!tool) return "";
  if (tool.command) return tool.command;
  const input = String(tool.input || "").trim();
  if (!input || input === "{}") return tool.detail || tool.title || "";
  try { return JSON.stringify(JSON.parse(input), null, 2); } catch { return input; }
}

function ToolTarget({ tool, fallback }) {
  const { technical } = usePersona();
  const payload = toolPayload(tool) || fallback;
  return <>
    {tool && <span className="pane-prompt-tool">{chipLabel(tool, technical)}</span>}
    {payload && <pre className="pane-prompt-context">{payload}</pre>}
  </>;
}

// After the answer: the same frame, closed with an "allowed" or "denied" badge.
export function PanePromptOutcome({ outcome }) {
  const tone = optionTone(outcome.label);
  const allowed = tone === "accept" || tone === "always";
  if (!outcome.approval) return <div className="pane-prompt-sent">{tr("conversation.answerSent", outcome.label)}</div>;
  return <section className={`pane-prompt approval resolved ${allowed ? "is-allowed" : "is-denied"}`} aria-label={tr("pane.permissionRequested")}>
    <header className="pane-prompt-head"><span className="pane-prompt-kind">{tr("pane.permissionRequested")}</span></header>
    <ToolTarget tool={outcome.tool} fallback={outcome.context}/>
    <span className="pane-prompt-badge" role="status">{allowed ? tr("pane.allowed") : tr("pane.denied")}</span>
  </section>;
}

export function PanePromptCard({ prompt, busy, error, onAnswer, tool = null }) {
  const [text, setText] = useState("");
  useEffect(() => setText(""), [prompt.fingerprint]);
  const card = useMemo(() => describePrompt(prompt), [prompt]);
  const free = card.options.find((option) => option.freeText);
  const section = useRef(null);
  useNumberKeys(card.options, !busy, (option) => onAnswer(option), section);
  const approval = card.kind === "approval";
  return <section ref={section} className={`pane-prompt ${card.kind}`} aria-label={approval ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}>
    <header className="pane-prompt-head">
      <span className="pane-prompt-kind">{approval ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}</span>
      {!prompt.multi && <small>{tr("pane.press1Answer", Math.min(9, card.options.filter((option) => !option.freeText).length))}</small>}
    </header>
    {prompt.steps.length > 1 && <div className="pane-prompt-steps">{prompt.steps.map((step, index) => <span key={index} className={step.done ? "done" : ""}>{step.done ? "✓ " : ""}{step.label}</span>)}</div>}
    {approval && tool && <p className="pane-prompt-lead">{tr("pane.agentRequestsPermissionToRun")}</p>}
    {approval && tool ? <ToolTarget tool={tool} fallback={card.context}/> : card.context && <pre className="pane-prompt-context">{card.context}</pre>}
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
    {prompt.multi && <small className="pane-prompt-hint">{tr("pane.multipleChoiceEachClickTicks")}</small>}
    {error && <small className="pane-prompt-error" role="alert">{error}</small>}
  </section>;
}
