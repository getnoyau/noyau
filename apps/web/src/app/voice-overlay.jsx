// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { noyauAlert } from "../dialog-host.jsx";
import { stopAgentOrFail } from "../stop-agent.js";
import { LANGUAGE, tr } from "../i18n.js";
import { api } from "./api.js";
import { voiceCapture, voiceClient } from "./voice-capture.js";
import { commandExamples } from "./voice-examples.js";
import { updateVoiceFeed, useVoiceFeed } from "./voice-feed.js";
import { useOverlayPosition } from "./voice-overlay-position.js";
import { answerText, clearVoiceAnswer, useVoiceAnswer } from "./voice-answer.js";
import { useVoicePending } from "./voice-pending.js";
import { proposalFor } from "./voice-proposals/index.js";

// Word that sends the message, in the language being recognised (apps/server/dictation-commands.js), whatever the interface's.
const SEND_WORDS = { fr: "envoie", en: "send", es: "envía", de: "senden" };

// A voice action is told in one line: it must be recognizable at a glance.
// "Not what I meant": the sentence is marked in the local log, to become a test case; the card or line then goes.
export const flagUtterance = (id) => (id ? api(`/api/voice/utterances/${encodeURIComponent(id)}/mark`, { method: "POST" }).catch(() => {}) : Promise.resolve());

export function describeVoiceAction(action) {
  if (action.action === "open-agent") return tr("task.openAgent", action.name || "").trim();
  if (action.action === "open-project") return tr("app.openProject", action.name || "").trim();
  if (action.action === "view") return tr("common.open2", action.view);
  if (action.action === "send-agent") return tr("voice.to", action.name, action.text);
  if (action.action === "interrupt") return action.name ? tr("app.stop", action.name) : tr("app.stopCurrentTask");
  if (action.action === "optimize") return `${action.mode === "clear" ? tr("app.startsFresh") : tr("common.compact")} ${action.name}`;
  if (action.action === "restart") return tr("voice.restart", action.name);
  if (action.action === "dictate" && action.send) return action.text ? tr("app.sent", action.text) : tr("app.messageSent");
  if (action.action === "dictate") return tr("app.dictated", action.text);
  if (action.action === "mute") return tr("app.mute");
  if (action.action === "unmute") return tr("app.unmute");
  if (action.action === "stop-listening") return tr("app.stopListening");
  if (action.action === "new-agent") return tr("voice.newAgent", action.name || "");
  if (action.action === "confirm-request") return tr("voice.confirmAsked");
  if (action.action === "ask-which") return tr("voice.whichAsked");
  if (action.action === "confirm-answer") return tr(action.answer === "confirm" ? "voice.confirmed" : "voice.cancelled");
  if (action.action === "assistant-thinking") return tr("voice.thinking");
  if (action.action === "answer") return answerText(action);
  if (action.action === "unknown") return tr("app.notUnderstood", action.heard || action.target || "") + (action.isAside ? "" : ` ${tr("voice.tryExamples")}`);
  return action.action;
}

// Mic overlay: what Noyau hears, what it does with it, and how to stop, without leaving the current screen.
function VoiceMeter({ live }) {
  const [level, setLevel] = useState(0);
  useEffect(() => voiceCapture.onLevel(setLevel), []);
  // Server mic (no browser capture): no level, the bars just breathe.
  const idle = !voiceCapture.active;
  return (
    <span className={`voice-meter${idle ? " idle" : ""}${live ? " live" : ""}`} aria-hidden="true">
      {[0.55, 0.85, 1, 0.75, 0.5].map((weight, index) => <i key={index} style={idle ? { "--i": index } : { transform: `scaleY(${Math.max(0.18, Math.min(1, level * weight * 1.6))})` }} />)}
    </span>
  );
}

export function VoiceOverlay({ voice, sessions, onVoice, onOpenAgent }) {
  const feed = useVoiceFeed();
  const [folded, setFolded] = useState(false);
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState("live");
  const [viewportTop, setViewportTop] = useState(0);
  const panel = useRef(null);
  const placement = useOverlayPosition(panel, Boolean(voice?.listening), folded);
  useEffect(() => voiceCapture.onStatus(setLink), []);
  // iOS pans the page up when the keyboard opens: a fixed top sheet would slide out of sight, so it follows the visible area.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !voice?.listening) return undefined;
    const follow = () => setViewportTop(Math.max(0, Math.round(viewport.offsetTop)));
    follow();
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    return () => { viewport.removeEventListener("resize", follow); viewport.removeEventListener("scroll", follow); };
  }, [voice?.listening]);
  if (!voice?.listening) return null;
  const heardLanguage = SEND_WORDS[voice.language] ? voice.language : LANGUAGE;
  const target = sessions.find((session) => session.id === voice.dictation) || null;
  const working = target ? [] : sessions.filter((session) => session.agentStatus?.state === "working").slice(0, 3);
  const heard = feed.partial || "";

  async function interrupt(session) {
    setBusy(session.id);
    try {
      await stopAgentOrFail(api, session);
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <aside ref={panel} className={`voice-overlay${folded ? " folded" : ""}${target ? " dictation" : ""}${placement.position ? " placed" : ""}${placement.dragging ? " dragging" : ""}`} style={placement.position ? { left: placement.position.x, top: placement.position.y } : viewportTop ? { "--voice-overlay-shift": `${viewportTop}px` } : undefined} role="status" aria-live="polite" aria-label={target ? tr("app.dictating", target.name) : tr("app.voiceControl")}>
      <header>
        <span className="voice-overlay-handle" role="button" tabIndex={0} aria-label={tr("voice.movePanel")} title={tr("voice.movePanelHint")} {...placement.handleProps}><AppIcon name="grip" size={16}/></span>
        <VoiceMeter live={Boolean(feed.partial)} />
        <div className="voice-overlay-title">
          <strong>{target ? tr("app.dictating", target.name) : tr("app.voiceControl")}</strong>
          {!folded && <small>{target ? tr("voice.toAgentHint", target.name) : tr("voice.toNoyauHint")}</small>}
        </div>
        <button type="button" className="voice-overlay-icon" onClick={() => setFolded((value) => !value)} aria-label={folded ? tr("app.expand") : tr("app.collapseFold")} title={folded ? tr("app.expand") : tr("app.collapseFold")}><AppIcon name={folded ? "expand" : "minimize"} size={15}/></button>
        <button type="button" className="voice-overlay-off" onClick={() => onVoice(false)}><AppIcon name="stop" size={13}/>{tr("common.muteMic")}</button>
      </header>
      {!folded && (
        <div className="voice-overlay-body">
          <p className={`voice-overlay-heard${heard ? " live" : ""}`}>{link === "reconnecting" ? tr("app.micLinkLostReconnecting") : heard || tr("app.listening")}</p>
          {target && <small className="voice-overlay-hint">{heardLanguage !== LANGUAGE && `${tr("app.listeningInLanguage", new Intl.DisplayNames([LANGUAGE], { type: "language" }).of(heardLanguage))} `}{tr("app.sayEndSend", SEND_WORDS[heardLanguage])}</small>}
          {feed.events.length > 0 && (
            <ul className="voice-overlay-events">
              {feed.events.slice(0, 3).map((event) => <li key={event.key} className={event.sent ? "sent" : event.isMissed ? "missed" : undefined}><AppIcon name={event.isMissed ? "alert" : "check"} size={13}/><span>{event.label}</span>{event.utteranceId && !event.flagged && <button type="button" className="voice-overlay-flag" onClick={() => { flagUtterance(event.utteranceId); updateVoiceFeed((current) => ({ ...current, events: current.events.map((item) => (item.key === event.key ? { ...item, flagged: true } : item)) })); }}>{tr("voice.notWhatIMeant")}</button>}</li>)}
            </ul>
          )}
          {!target && (
            <div className="voice-overlay-examples">
              <small id="voice-examples">{tr("app.voiceCommandExamples")}</small>
              <ul aria-labelledby="voice-examples" lang="fr">
                {commandExamples(sessions).map((example) => <li key={example}>{example}</li>)}
              </ul>
            </div>
          )}
          {working.length > 0 && (
            <div className="voice-overlay-tasks">
              {working.map((session) => (
                <div key={session.id} className="voice-overlay-task">
                  <button type="button" className="voice-overlay-agent" onClick={() => onOpenAgent(session.id)}>
                    <i aria-hidden="true" /><strong>{session.name}</strong><span className="ny-sr-only">{tr("common.working2")}</span>
                  </button>
                  <button type="button" className="voice-overlay-stop" disabled={busy === session.id} onClick={() => interrupt(session)}>{busy === session.id ? "…" : tr("common.stopVerb")}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

// The assistant's answer to a request the command table does not know: thinking first, then the text (or an honest "could not").
export function VoiceAnswerCard() {
  const card = useVoiceAnswer();
  if (!card) return null;
  const isThinking = card.state === "thinking";
  return (
    <aside className="voice-card voice-answer" role="status" aria-live="polite" aria-busy={isThinking} data-testid="voice-answer">
      <small className="voice-card-hint">{card.heard}</small>
      {isThinking
        ? <strong>{tr("voice.thinking")}</strong>
        : <p className="voice-answer-text">{card.text}</p>}
      {!isThinking && card.sources?.length > 0 && <ul className="voice-answer-sources" aria-label={tr("voice.sources")}>{card.sources.map((source) => <li key={source}>{source}</li>)}</ul>}
      <div className="voice-card-actions">
        {!isThinking && <button type="button" className="ny-btn ny-btn--ghost voice-card-flag" onClick={() => { flagUtterance(card.utteranceId); clearVoiceAnswer(card.id); }}>{tr("voice.notWhatIMeant")}</button>}
        <button type="button" className="ny-btn ny-btn--ghost" onClick={() => clearVoiceAnswer(card.id)}>{tr("common.close")}</button>
      </div>
    </aside>
  );
}

// A proposal card: its rows, the fields the person may change (project, engine...), and Confirm unless the proposal is blocked.
// Optional per kind (voice-proposals/<kind>.js): fields(values) -> [{ key, label, options: [{ value, label }] }]; values.blocked = text shown instead of Confirm.
function ProposalCard({ pending, answer }) {
  const kind = proposalFor(pending.proposal.kind);
  const [edits, setEdits] = useState({});
  const values = { ...pending.proposal.values, ...edits };
  const rows = kind ? kind.rows(values) : [];
  const fields = kind?.fields ? kind.fields(values) : [];
  const blocked = pending.proposal.values?.blocked;
  return (
    <aside className="voice-card" role="alertdialog" aria-labelledby="voice-card-title" data-testid="voice-card">
      <strong id="voice-card-title">{kind ? kind.title(values) : tr("voice.cannotDo")}</strong>
      <dl className="voice-card-values">
        {rows.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}
      </dl>
      {fields.length > 0 && (
        <div className="voice-card-fields">
          {fields.map((field) => (
            <label key={field.key}>
              <span>{field.label}</span>
              <select value={values[field.key] ?? ""} onChange={(event) => setEdits((current) => ({ ...current, [field.key]: event.target.value }))}>
                {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      {blocked ? <small className="voice-card-hint" role="alert">{blocked}</small> : <small className="voice-card-hint">{tr("voice.sayYesOrNo")}</small>}
      <div className="voice-card-actions">
        <button type="button" className="ny-btn ny-btn--ghost voice-card-flag" onClick={() => { flagUtterance(pending.utteranceId); answer({ answer: "cancel" }); }}>{tr("voice.notWhatIMeant")}</button>
        <button type="button" className="ny-btn ny-btn--ghost" onClick={() => answer({ answer: "cancel" })}>{tr("common.cancel")}</button>
        {!blocked && <button type="button" className="ny-btn ny-btn--primary" onClick={() => answer({ answer: "confirm", ...(Object.keys(edits).length ? { values: edits } : {}) })}>{tr("voice.confirm")}</button>}
      </div>
    </aside>
  );
}

// What Noyau understood and is about to do, with its values: nothing is created before "Confirm" (or "yes" said aloud).
export function VoiceConfirmCard() {
  const pending = useVoicePending();
  if (!pending) return null;
  const answer = (body) => api("/api/voice/pending", { method: "POST", body: JSON.stringify({ id: pending.id, client: voiceClient, ...body }) }).catch((error) => noyauAlert(error.message));
  if (pending.kind === "choice") {
    return (
      <aside className="voice-card" role="alertdialog" aria-labelledby="voice-card-title" data-testid="voice-card">
        <strong id="voice-card-title">{tr("voice.whichOne")}</strong>
        <small className="voice-card-hint">{tr("voice.saySecondOrName")}</small>
        <ul className="voice-card-choices">
          {pending.choices.map((choice, index) => <li key={choice.label}><button type="button" className="ny-btn" onClick={() => answer({ answer: "choose", index })}>{choice.label}</button></li>)}
        </ul>
        <div className="voice-card-actions">
          <button type="button" className="ny-btn ny-btn--ghost voice-card-flag" onClick={() => { flagUtterance(pending.utteranceId); answer({ answer: "cancel" }); }}>{tr("voice.notWhatIMeant")}</button>
          <button type="button" className="ny-btn ny-btn--ghost" onClick={() => answer({ answer: "cancel" })}>{tr("common.cancel")}</button>
        </div>
      </aside>
    );
  }
  return <ProposalCard key={pending.id} pending={pending} answer={answer} />;
}
