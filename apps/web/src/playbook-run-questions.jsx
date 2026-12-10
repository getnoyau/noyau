// SPDX-License-Identifier: AGPL-3.0-only
// A run agent's question to the founder: one button per option, or their own words; an answer is taken back until the agent acts.
import React, { useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";

const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
const answerText = (answer) => [answer?.option, answer?.text].filter(Boolean).join(" — ");

// compact: the line under its step in the plan; otherwise the card at the top of the run.
export function QuestionCard({ question, view, onAnswer, onUndo, busy = false, compact = false }) {
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const step = question.stepId ? view.steps.find((item) => item.id === question.stepId) : null;
  const answered = Boolean(question.answer);
  const send = (body) => onAnswer(question.id, body).then((done) => { if (done) { setWriting(false); setText(""); } });
  return <article className={`pb-fq${compact ? " compact" : ""}${answered ? " answered" : ""}`} data-question={question.id} data-testid={compact ? "playbook-step-question" : "playbook-question"}>
    {!compact && <header className="pb-fq-head">
      <AppIcon name="bell" size={14} />
      <b>{answered ? tr("playbooks.questionAnswered") : tr("playbooks.turn")}</b>
      {step && <small className="pb-muted">{tr("playbooks.questionAbout", pick(step.title))}</small>}
    </header>}
    <p className="pb-fq-text">{compact && <AppIcon name="bell" size={12} />}<span>{question.question}</span></p>
    {answered
      ? <div className="pb-fq-answer" role="status">
        <span>{tr("playbooks.questionYourAnswer", answerText(question.answer))}</span>
        {question.actedAt
          ? <small className="pb-muted">{tr("playbooks.questionAgentActed")}</small>
          : <button type="button" className="ghost" disabled={busy} onClick={() => onUndo(question.id)} data-testid="playbook-question-undo"><AppIcon name="refresh" size={14} />{tr("playbooks.questionTakeBack")}</button>}
      </div>
      : <div className="pb-fq-options">
        {question.options.map((option, index) => <button key={option} type="button" className={index === 0 ? "primary" : "ghost"} disabled={busy} onClick={() => send({ option })} data-testid="playbook-question-option">{option}</button>)}
        {!writing && <button type="button" className="ghost pb-link" disabled={busy} onClick={() => setWriting(true)} data-testid="playbook-question-write">{tr("playbooks.questionOwnWords")}</button>}
      </div>}
    {!answered && writing && <form className="pb-fq-write" onSubmit={(event) => { event.preventDefault(); if (text.trim()) send({ text: text.trim() }); }}>
      <textarea rows={2} value={text} maxLength={1000} autoFocus aria-label={tr("playbooks.questionOwnWords")} placeholder={tr("playbooks.questionPlaceholder")} onChange={(event) => setText(event.target.value)} />
      <span className="pb-fq-write-actions">
        <button type="button" className="ghost" onClick={() => { setWriting(false); setText(""); }}>{tr("common.cancel")}</button>
        <button type="submit" className="primary" disabled={busy || !text.trim()}>{tr("playbooks.questionSend")}</button>
      </span>
    </form>}
  </article>;
}

// The top of the run: what waits on the founder, then answers they may still take back.
export function RunQuestions({ view, ...actions }) {
  const shown = (view.questions || []).filter((question) => !question.answer || !question.actedAt);
  if (!shown.length) return null;
  return <section className="pb-fqs" aria-label={tr("playbooks.questionsLabel")}>
    {shown.map((question) => <QuestionCard key={question.id} question={question} view={view} {...actions} />)}
  </section>;
}
