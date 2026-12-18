// SPDX-License-Identifier: AGPL-3.0-only
// Bug-pattern pass in project settings: an agent lists the problems the last merged work repeats, with a test, lint rule
// or REVIEW.md line for each. Run once, or every two weeks (one automation per project, apps/server/bug-patterns.js).
import React, { useEffect, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import "./starter-pack.css";

const dateOf = (time) => new Date(time).toLocaleDateString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function lastRunText(run) {
  if (!run) return tr("bugPatterns.never");
  if (run.status === "ok") return tr("bugPatterns.lastRun", dateOf(run.at), run.thread?.name || "");
  return tr("bugPatterns.lastFailed", dateOf(run.at), run.error || run.status);
}

export function BugPatternPanel({ api, projectId }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const base = `/api/projects/${encodeURIComponent(projectId)}/bug-patterns`;

  useEffect(() => {
    let live = true;
    api(base).then((value) => live && setState(value), (failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [api, base]);

  async function act(kind, request) {
    setBusy(kind); setError("");
    try {
      const result = await request();
      setState((current) => ({ ...current, pass: result.pass }));
      if (result.run?.status === "error") setError(result.run.error);
    } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }

  if (!state) return error ? <p className="form-error" role="alert">{error}</p> : null;
  const pass = state.pass;
  return <div className="spk-panel" data-testid="bug-patterns">
    <p className="spk-note">{tr("bugPatterns.hint")}</p>
    <label className="spk-check">
      <input type="checkbox" checked={Boolean(pass?.scheduled)} disabled={Boolean(busy)}
        onChange={(event) => { const on = event.target.checked; act("schedule", () => api(`${base}/schedule`, { method: "PUT", body: JSON.stringify({ on }) })); }} />
      <span><strong>{tr("bugPatterns.schedule", state.everyDays)}</strong><small>{pass?.scheduled && pass.nextRunAt ? tr("bugPatterns.next", dateOf(pass.nextRunAt)) : tr("bugPatterns.scheduleHint")}</small></span>
    </label>
    <div className="spk-actions">
      <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => act("run", () => api(`${base}/run`, { method: "POST" }))} data-testid="bug-patterns-run">
        {busy === "run" ? tr("bugPatterns.starting") : tr("bugPatterns.run")}
      </button>
      <span className="spk-done" role="status">{lastRunText(pass?.lastRun)}</span>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
