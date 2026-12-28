// SPDX-License-Identifier: AGPL-3.0-only
// Over every Noyau view while a comment is sent in the person's browser: which one, what comes next, and Stop.
import React, { useState } from "react";
import { tr } from "../../i18n.js";
import { useCommentAction } from "./use-comment-action.js";
import "../../screen-control/screen-control.css";

export function CommentActionBanner({ api, isEnabled }) {
  const { active, load } = useCommentAction(api, isEnabled);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  if (!active || active.isQuiet) return null;
  const stop = async () => {
    setIsBusy(true);
    setError("");
    try {
      await api(`/api/comment-actions/${encodeURIComponent(active.cardId)}/stop`, { method: "POST" });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsBusy(false);
      void load();
    }
  };
  const steps = { type: tr("comments.sendingType"), publish: tr("comments.sendingPublish") };
  const next = steps[active.step] || tr("comments.sendingIdle");
  return (
    <aside className="nyds-banner nyds-banner--comment is-agent" role="status" data-testid="comment-action-banner" data-pending={active.pendingStop ? "true" : "false"}>
      <span className="nyds-banner-dot" aria-hidden="true" />
      <span className="nyds-banner-text">
        <strong>{tr("comments.sendingTitle", active.networkLabel, active.account, active.projectName)}</strong>
        <small className={error ? "is-error" : ""}>{error || next}</small>
      </span>
      <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} aria-busy={isBusy} title={tr("comments.sendingStopHint")} onClick={stop} data-testid="comment-action-stop">{tr("comments.sendingStop")}</button>
    </aside>
  );
}
