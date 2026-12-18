// SPDX-License-Identifier: AGPL-3.0-only
// "Run 3 times" on a playbook's page: the launch brief goes to one of the owner's engines three times, without acting,
// and each plan is checked. Constant success (pass^3) says the playbook leads an agent the right way every time.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const POLL_MS = 4000;
const TRIALS = 3;
const list = (value) => (Array.isArray(value) ? value : []);

function Outcome({ record }) {
  if (record.status === "running") {
    return <p className="pb-rh-status" role="status"><span className="pb-rh-spin"><AppIcon name="spinner" size={14} /></span>{tr("playbooks.rehearsalRunning", record.done, record.trials)}</p>;
  }
  if (record.status === "failed" || record.status === "interrupted") {
    return <p className="pb-error" role="alert">{record.status === "interrupted" ? tr("playbooks.rehearsalInterrupted") : tr("playbooks.rehearsalFailed", record.error || "")}</p>;
  }
  const constant = Boolean(record.summary?.constant);
  return <div className="pb-rh-result">
    <strong className="pb-rh-score">{tr("playbooks.rehearsalScore", record.passed, record.trials)}</strong>
    <span className={`pb-rh-badge ${constant ? "is-constant" : "is-flaky"}`}>{constant ? tr("playbooks.rehearsalConstant", record.trials) : tr("playbooks.rehearsalNotConstant", record.trials)}</span>
    <small className="pb-muted">{tr("playbooks.rehearsalEngine", record.engine)}</small>
  </div>;
}

function Failures({ failures }) {
  if (!failures.length) return null;
  return <ul className="pb-plain pb-rh-failures">{failures.map((failure) => <li key={failure.trial}>
    <details>
      <summary>{tr("playbooks.rehearsalTrialFailed", failure.trial)}</summary>
      <ul className="pb-rh-checks">{list(failure.checks).map((check, index) => <li key={index}><b>{check.name}</b> — {check.detail}</li>)}</ul>
      {list(failure.transcript).map((entry, index) => <div key={index} className="pb-rh-transcript">
        <small className="pb-muted">{entry.role}</small>
        <pre>{entry.reply}</pre>
      </div>)}
    </details>
  </li>)}</ul>;
}

export default function RehearsalPanel({ api, card, projectId }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const base = projectId ? `/api/projects/${encodeURIComponent(projectId)}/playbooks/evals/${encodeURIComponent(card.id)}` : null;
  const load = useCallback(async () => {
    if (!base) return;
    const reply = await api(base);
    setRecord(reply.eval || null);
  }, [api, base]);

  useEffect(() => { setRecord(null); setError(""); load().catch(() => {}); }, [load]);
  useEffect(() => {
    if (record?.status !== "running") return undefined;
    const timer = setInterval(() => load().catch(() => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [record?.status, load]);

  const start = async () => {
    setStarting(true); setError("");
    try {
      const reply = await api(base, { method: "POST", body: JSON.stringify({ trials: TRIALS }) });
      setRecord(reply.eval || null);
    } catch (failure) { setError(failure.message); }
    finally { setStarting(false); }
  };

  if (card.form) return null;
  const running = record?.status === "running";
  return <section className="pb-panel wide pb-rehearsal" aria-labelledby="pb-rehearsal-title">
    <div className="pb-rh-head">
      <div>
        <h3 id="pb-rehearsal-title">{tr("playbooks.rehearsalTitle")}</h3>
        <p className="pb-muted">{tr("playbooks.rehearsalExplain")}</p>
      </div>
      <button type="button" className="ghost" disabled={!projectId || running || starting} onClick={start}>
        <AppIcon name="refresh" size={14} />{running || starting ? tr("playbooks.rehearsalStarting") : tr("playbooks.rehearsalRun", TRIALS)}
      </button>
    </div>
    {error && <p className="pb-error" role="alert">{error}</p>}
    {record && <Outcome record={record} />}
    {record && <Failures failures={list(record.failures)} />}
  </section>;
}
