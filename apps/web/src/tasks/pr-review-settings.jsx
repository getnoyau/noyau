// SPDX-License-Identifier: AGPL-3.0-only
// Project setting "@noyau on GitHub": on/off, reviewer engine, quota hint and the webhook to add on the repository.
// Only the owner of the project's GitHub account gets the controls (the server answers eligible: false to anyone else).
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { writeClipboard } from "../copy-text.js";
import "./pr-review-settings.css";

function CopyField({ label, value, testId }) {
  const [copied, setCopied] = useState("");
  const copy = async () => {
    const done = await writeClipboard(String(value)).catch(() => false);
    setCopied(done ? "copied" : "failed");
    setTimeout(() => setCopied(""), 2000);
  };
  return (
    <div className="pr-review-field">
      <span>{label}</span>
      <div className="pr-review-copy">
        <code data-testid={testId}>{value}</code>
        <button type="button" className="ghost" onClick={() => void copy()}>{copied === "copied" ? tr("common.copied") : copied === "failed" ? tr("common.copyRefused") : tr("common.copy")}</button>
      </div>
    </div>
  );
}

export function PrReviewSettings({ api, project }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/projects/${encodeURIComponent(project.id)}/pr-review`;

  useEffect(() => {
    let live = true;
    api(path).then((value) => { if (live) setState(value); }, (failure) => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [api, path]);

  const send = async (url, options, previous = null) => {
    setBusy(true); setError("");
    try { setState(await api(url, options)); } catch (failure) { setError(failure.message); if (previous) setState(previous); } finally { setBusy(false); }
  };
  // The switch moves at once; a refusal puts it back.
  const save = (change) => {
    const previous = state;
    setState((current) => ({ ...current, settings: { ...current.settings, ...change } }));
    return send(path, { method: "PUT", body: JSON.stringify(change) }, previous);
  };

  if (!state) return error ? <p className="task-settings-error">{error}</p> : null;
  if (!state.eligible) return <p className="task-settings-hint" data-testid="pr-review-settings">{tr("prReview.notOwner")}</p>;
  const { settings, engines, webhook } = state;
  const available = engines.map((engine) => engine.label).join(", ");
  return (
    <div className="pr-review-settings" data-testid="pr-review-settings">
      <label className="task-settings-check">
        <input type="checkbox" checked={settings.enabled} disabled={busy} onChange={(event) => void save({ enabled: event.target.checked })} data-testid="pr-review-enabled"/>
        <span>{tr("prReview.enable")}</span>
      </label>
      <p className="task-settings-hint">{tr("prReview.enableHint")}</p>
      {settings.enabled && (
        <>
          <label>
            <span>{tr("prReview.reviewer")}</span>
            <select value={settings.engine || ""} disabled={busy} onChange={(event) => void save({ engine: event.target.value || null })} data-testid="pr-review-engine">
              <option value="">{tr("prReview.anyEngine")}</option>
              <option value="claude">Claude</option>
              <option value="codex">Codex</option>
              <option value="antigravity">Antigravity</option>
            </select>
          </label>
          <p className="task-settings-hint" data-testid="pr-review-quota">{available ? tr("prReview.quotaHint", available) : tr("prReview.quotaNone")}</p>
          <span className="pr-review-title">{tr("prReview.webhookTitle")}</span>
          <p className="task-settings-hint">{tr("prReview.webhookSteps", state.repo)}</p>
          <CopyField label={tr("prReview.payloadUrl")} value={`${window.location.origin}${webhook.path}`} testId="pr-review-url"/>
          {webhook.secret && <CopyField label={tr("prReview.secret")} value={webhook.secret} testId="pr-review-secret"/>}
          <div className="pr-review-actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => void send(`${path}/secret`, { method: "POST" })}>{tr("prReview.newSecret")}</button>
          </div>
        </>
      )}
      {error && <p className="task-settings-error" role="alert">{error}</p>}
    </div>
  );
}
