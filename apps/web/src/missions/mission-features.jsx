// SPDX-License-Identifier: AGPL-3.0-only
// Features still to do on a mission, each with who it waits for, and the answer card of a feature blocked on a question.
import React, { useState } from "react";
import { tr } from "../i18n.js";
import { api } from "../app/api.js";
import { Button } from "../ui/button.jsx";
import { featureState } from "./missions-model.js";

const STATE = { waiting: () => tr("missions.featureWaiting"), working: () => tr("missions.featureWorking"), stalled: () => tr("missions.featureStalled"), review: () => tr("tracking.statusReview") };
const featurePath = (mission, feature) => `/api/projects/${encodeURIComponent(mission.projectId)}/tracking/${encodeURIComponent(mission.boardId)}/features/${encodeURIComponent(feature.id)}`;

function AnswerCard({ mission, feature, onAnswered }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (answer) => {
    const value = String(answer || "").trim();
    if (!value || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api(`${featurePath(mission, feature)}/answer`, { method: "POST", body: JSON.stringify({ answer: value }) });
      onAnswered(feature.id);
    } catch { setFailed(true); setBusy(false); }
  };
  const choices = feature.question.choices || [];
  return (
    <div className="mission-answer" data-testid="mission-answer-card">
      <p className="mission-answer-question">{feature.question.text}</p>
      {choices.length > 0 && (
        <div className="mission-answer-choices">
          {choices.map((choice) => <Button key={choice} size="sm" variant="secondary" disabled={busy} onClick={() => send(choice)}>{choice}</Button>)}
        </div>
      )}
      <form className="mission-answer-form" onSubmit={(event) => { event.preventDefault(); void send(text); }}>
        <input value={text} onChange={(event) => setText(event.target.value)} maxLength={500} placeholder={tr(choices.length ? "missions.answerOther" : "missions.answerPlaceholder")} aria-label={tr("missions.answerLabel")} />
        <Button type="submit" size="sm" variant="primary" busy={busy} disabled={!text.trim()}>{tr("missions.answerSend")}</Button>
      </form>
      {failed && <small className="mission-answer-error" role="alert">{tr("missions.answerFailed")}</small>}
    </div>
  );
}

// Its merge closes a feature in review by itself; the founder closes the ones no merge will.
function CloseButton({ mission, feature, onClosed }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api(`${featurePath(mission, feature)}/close`, { method: "POST" });
      onClosed(feature.id);
    } catch { setFailed(true); setBusy(false); }
  };
  return (
    <>
      <Button size="sm" variant="secondary" busy={busy} aria-label={`${tr("missions.closeFeature")}: ${feature.title}`} onClick={close}>{tr("missions.closeFeature")}</Button>
      {failed && <small className="mission-answer-error" role="alert">{tr("missions.closeFailed")}</small>}
    </>
  );
}

export function MissionFeatures({ mission, readOnly = false, onChanged }) {
  const [settled, setSettled] = useState([]);
  const settle = (id) => { setSettled((list) => [...list, id]); onChanged?.(); };
  const open = (mission.features || []).filter((feature) => feature.status !== "done" && !settled.includes(feature.id));
  if (!open.length) return null;
  return (
    <ul className="mission-features" data-testid="mission-features">
      {open.map((feature) => {
        const state = featureState(feature);
        return (
          <li key={feature.id} className="mission-feature" data-state={state || "planned"}>
            <span className="mission-feature-title">{feature.title}</span>
            {state && <span className="mission-feature-state" data-testid="mission-feature-state">{state === "stalled" && feature.status === "blocked" ? tr("missions.statusBlocked") : STATE[state]()}</span>}
            {feature.question?.text && !readOnly && <AnswerCard mission={mission} feature={feature} onAnswered={settle} />}
            {feature.question?.text && readOnly && <div className="mission-answer"><p className="mission-answer-question">{feature.question.text}</p><small>{tr("missions.readOnly")}</small></div>}
            {state === "review" && !readOnly && <CloseButton mission={mission} feature={feature} onClosed={settle} />}
          </li>
        );
      })}
    </ul>
  );
}
