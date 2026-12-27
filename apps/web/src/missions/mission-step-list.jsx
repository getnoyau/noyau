// SPDX-License-Identifier: AGPL-3.0-only
// Steps of a mission with their status and proofs: the strip above the conversation and the mission board show the same list.
import React from "react";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import "./mission-strip.css";

const STATUS = {
  planned: () => tr("tracking.statusPlanned"),
  inProgress: () => tr("tracking.statusInProgress"),
  review: () => tr("tracking.statusReview"),
  done: () => tr("tracking.statusDone"),
  blocked: () => tr("tracking.statusBlocked"),
  waiting: () => tr("missionStrip.waiting"),
};

// Plain profiles read that a step was proven, without the command or the commit behind it.
function ProofChips({ proof, plain }) {
  const { test, commit, capture } = proof;
  if (!test && !commit && !capture) return null;
  if (plain) {
    return (
      <span className="nyms-proofs">
        {test && <span className="nyms-proof"><em>{tr("missions.proofTested")}</em></span>}
        {commit && <span className="nyms-proof"><em>{tr("missions.proofSaved")}</em></span>}
        {capture && <span className="nyms-proof"><em>{tr("missions.proofPicture")}</em>{capture.startsWith("https://") && <a href={capture} target="_blank" rel="noreferrer">{tr("projects.open")}</a>}</span>}
      </span>
    );
  }
  return (
    <span className="nyms-proofs">
      {test && <span className="nyms-proof" title={test}><em>{tr("tracking.proofTest")}</em><code>{test}</code></span>}
      {commit && <span className="nyms-proof" title={commit}><em>{tr("tracking.proofCommit")}</em><code>{commit.slice(0, 8)}</code></span>}
      {capture && <span className="nyms-proof" title={capture}><em>{tr("tracking.proofCapture")}</em>{capture.startsWith("https://") ? <a href={capture} target="_blank" rel="noreferrer">{tr("projects.open")}</a> : <code>{capture}</code>}</span>}
    </span>
  );
}

export function MissionStepList({ steps, plain = false, inProgressLabel = null }) {
  return (
    <ol className="nyms-steps">
      {steps.map((step) => (
        <li key={step.id} className={`nyms-step is-${step.status}`}>
          <span className="nyms-mark" aria-hidden="true">{step.status === "done" && <AppIcon name="check" size={10} />}</span>
          <span className="nyms-step-main">
            <strong>{step.title}</strong>
            {step.note && <small>{step.note}</small>}
            {step.proof && <ProofChips proof={step.proof} plain={plain} />}
          </span>
          <span className="nyms-status">{step.status === "inProgress" && inProgressLabel ? inProgressLabel : STATUS[step.status]?.()}</span>
        </li>
      ))}
    </ol>
  );
}
