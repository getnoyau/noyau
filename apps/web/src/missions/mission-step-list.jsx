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

function ProofChips({ proof }) {
  const { test, commit, capture } = proof;
  if (!test && !commit && !capture) return null;
  return (
    <span className="nyms-proofs">
      {test && <span className="nyms-proof" title={test}><em>{tr("tracking.proofTest")}</em><code>{test}</code></span>}
      {commit && <span className="nyms-proof" title={commit}><em>{tr("tracking.proofCommit")}</em><code>{commit.slice(0, 8)}</code></span>}
      {capture && <span className="nyms-proof" title={capture}><em>{tr("tracking.proofCapture")}</em>{capture.startsWith("https://") ? <a href={capture} target="_blank" rel="noreferrer">{tr("projects.open")}</a> : <code>{capture}</code>}</span>}
    </span>
  );
}

export function MissionStepList({ steps }) {
  return (
    <ol className="nyms-steps">
      {steps.map((step) => (
        <li key={step.id} className={`nyms-step is-${step.status}`}>
          <span className="nyms-mark" aria-hidden="true">{step.status === "done" && <AppIcon name="check" size={10} />}</span>
          <span className="nyms-step-main">
            <strong>{step.title}</strong>
            {step.note && <small>{step.note}</small>}
            {step.proof && <ProofChips proof={step.proof} />}
          </span>
          <span className="nyms-status">{STATUS[step.status]?.()}</span>
        </li>
      ))}
    </ol>
  );
}
