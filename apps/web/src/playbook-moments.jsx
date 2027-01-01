// SPDX-License-Identifier: AGPL-3.0-only
// A run that needs the person only a few times: those moments first, with every value ready to copy, then what may wait.
import React, { useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { LANGUAGE, tr, trCount } from "./i18n.js";
import { Button } from "./ui/button.jsx";
import "./playbook-moments.css";

const COPIED_MS = 1600;
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
const list = (value) => (Array.isArray(value) ? value : []);
const isFinished = (step) => ["done", "skipped"].includes(step.state);

function CopyButton({ text, label }) {
  const [isCopied, setIsCopied] = useState(false);
  const copy = async () => { await writeClipboard(text); setIsCopied(true); setTimeout(() => setIsCopied(false), COPIED_MS); };
  return <Button size="sm" variant="ghost" icon={<AppIcon name={isCopied ? "check" : "copy"} size={14} />} aria-label={`${tr("common.copy")} ${label}`} onClick={copy}>{isCopied ? tr("common.copied") : tr("common.copy")}</Button>;
}

function PreparedValues({ step }) {
  const fields = list(step.prepare?.fields).map((field) => ({ ...field, values: list(step.prepared?.[field.id]) })).filter((field) => field.values.length);
  if (!fields.length) return null;
  return <dl className="pb-mo-values">
    {fields.map((field) => <div key={field.id} data-field={field.id}>
      <dt>{pick(field.label)}</dt>
      <dd>
        <p>{field.values[0]}</p>
        <CopyButton text={field.values[0]} label={pick(field.label)} />
      </dd>
      {field.values.length > 1 && <dd className="pb-mo-others"><small>{tr("playbooks.momentIfTaken")} {field.values.slice(1).join(", ")}</small></dd>}
    </div>)}
  </dl>;
}

function PreparedPicture({ api, path }) {
  const [picture, setPicture] = useState(null);
  const [error, setError] = useState("");
  const load = () => api(path).then(setPicture).catch((failure) => setError(failure.message));
  const source = picture && `data:${picture.mime};base64,${picture.data}`;
  return <div className="pb-mo-picture">
    {source ? <><img src={source} alt={tr("playbooks.momentPicture")} /><Button href={source} download={picture.name} icon={<AppIcon name="download" size={14} />}>{tr("common.download")}</Button></>
      : <Button icon={<AppIcon name="image" size={14} />} onClick={load}>{tr("playbooks.momentPicture")}</Button>}
    {error && <small role="alert">{error}</small>}
  </div>;
}

// Copies what the page will ask for, opens it, then says it is done.
function StepActions({ step, busy, onDone, children = null }) {
  const [hasOpened, setHasOpened] = useState(false);
  const clipboard = list(step.prepared?.[step.prepare?.clipboard])[0] || "";
  const asked = step.prepare?.answer;
  const [answer, setAnswer] = useState(null);
  const said = answer ?? (asked ? list(step.prepared?.[asked.field])[0] || "" : "");
  return <form className="pb-mo-actions" onSubmit={(event) => { event.preventDefault(); onDone(said.trim()); }}>
    {asked && hasOpened && <label className="pb-mo-answer"><span>{pick(asked.label)}</span><input value={said} required maxLength={100} autoComplete="off" spellCheck={false} autoCapitalize="off" onChange={(event) => setAnswer(event.target.value)} /></label>}
    <span className="pb-mo-buttons">
      {children}
      {step.url && <Button href={step.url} target="_blank" rel="noreferrer" variant={hasOpened ? "secondary" : "primary"} icon={<AppIcon name="external" size={14} />} data-testid="playbook-moment-open"
        onClick={() => { if (clipboard) void writeClipboard(clipboard); setHasOpened(true); }}>{clipboard ? tr("playbooks.momentCopyOpen") : tr("common.open")}</Button>}
      {(hasOpened || !step.url) && <Button type="submit" variant="primary" disabled={busy} data-testid="playbook-moment-done">{tr("playbooks.done")}</Button>}
    </span>
  </form>;
}

function MomentCard({ moment, index, step, view, ask, busy, onDone, onGoToAsk }) {
  const isMine = !moment.isDone && (moment.isReady || Boolean(ask));
  const state = moment.isDone ? tr("common.done") : isMine ? tr("playbooks.turn")
    : !view.launchedAt ? tr("playbooks.momentAfterStart") : moment.hand === "agent" ? tr("playbooks.momentAgentCalls") : tr("playbooks.momentPreparing");
  return <li className={`pb-mo-card${moment.isDone ? " is-done" : ""}${isMine ? " is-mine" : ""}`} data-moment={moment.id}>
    <header>
      <span className="pb-mo-number" aria-hidden="true">{moment.isDone ? <AppIcon name="check" size={14} /> : index + 1}</span>
      <div><h4>{pick(moment.title)}</h4><small>{moment.duration && !moment.isDone ? `${pick(moment.duration)} · ` : ""}<b>{state}</b></small></div>
    </header>
    {!moment.isDone && <p>{pick(moment.detail)}</p>}
    {ask && !moment.isDone && <div className="pb-mo-actions"><p className="pb-mo-ask">{ask.reason}</p><span className="pb-mo-buttons"><Button variant="primary" onClick={onGoToAsk} data-testid="playbook-moment-ask">{tr("playbooks.goThere")}</Button></span></div>}
    {moment.isReady && <>
      <PreparedValues step={step} />
      {pick(step.tips) && <details className="pb-mo-tips"><summary>{tr("playbooks.momentAnotherWay")}</summary><p>{pick(step.tips)}</p></details>}
      <StepActions step={step} busy={busy} onDone={(answer) => onDone(moment.id, answer)} />
    </>}
  </li>;
}

/** askOf(stepId): the agent's open browser request for that step, if any. */
export function Moments({ api, base, view, busy, askOf, onDone, onStep, onSkip, onGoToAsk }) {
  const stepOf = (id) => view.steps.find((step) => step.id === id);
  const left = view.moments.filter((moment) => !moment.isDone).length;
  const later = view.steps.filter((step) => step.later && !isFinished(step));
  return <section className="pb-moments" aria-label={tr("playbooks.momentsTitle")} data-testid="playbook-moments">
    <header>
      <h3>{left ? trCount(left, "playbooks.momentLeft", "playbooks.momentsLeft") : tr("playbooks.momentsNone")}</h3>
      {left > 0 && pick(view.momentsWhy) && <p>{pick(view.momentsWhy)}</p>}
      {left > 0 && view.updatedFrom && <p className="pb-mo-updated" data-testid="playbook-updated">{tr("playbooks.momentsUpdated")}</p>}
    </header>
    <ol>{view.moments.map((moment, index) => <MomentCard key={moment.id} moment={moment} index={index} step={stepOf(moment.step)} view={view} ask={askOf(moment.step)} busy={busy} onDone={onDone} onGoToAsk={onGoToAsk} />)}</ol>
    {later.map((step) => <details key={step.id} className="pb-mo-later" data-later={step.id}>
      <summary><span>{tr("playbooks.momentLater")}</span><b>{pick(step.title)}</b></summary>
      <div>
        <p>{pick(step.detail)}</p>
        <PreparedValues step={step} />
        {step.prepare?.file && view.launchedAt && <PreparedPicture api={api} path={`${base}/steps/${encodeURIComponent(step.id)}/file`} />}
        <StepActions step={step} busy={busy} onDone={() => onStep(step.id, "done")}><Button variant="ghost" disabled={busy} onClick={() => onSkip(step.id)}>{tr("playbooks.dontWantStep")}</Button></StepActions>
      </div>
    </details>)}
  </section>;
}

/** The agent's side of the run, folded: its steps, accesses and answers stay one tap away. */
export function AgentWork({ view, isOpen, onToggle, children }) {
  const mine = new Set(view.moments.map((moment) => moment.step));
  const steps = view.steps.filter((step) => !mine.has(step.id) && !step.later);
  return <section className="pb-mo-work">
    <button type="button" className="pb-mo-work-toggle" aria-expanded={isOpen} onClick={onToggle} data-testid="playbook-agent-work">
      <AppIcon name={isOpen ? "chevron-up" : "chevron-down"} size={14} /><b>{tr("playbooks.agentWork")}</b><small>{tr("playbooks.agentWorkDone", steps.filter(isFinished).length, steps.length)}</small>
    </button>
    {isOpen && <div className="pb-mo-work-body">{children}</div>}
  </section>;
}
