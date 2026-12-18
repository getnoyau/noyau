// SPDX-License-Identifier: AGPL-3.0-only
// "Review this PR" in the PR Guide tab: another AI engine from your accounts posts one review of the head commit on GitHub.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";

const POLL_MS = 4000;

function statusLine(review, headOid) {
  if (!review) return "";
  const commit = String(review.head || "").slice(0, 7);
  if (review.state === "posted") return review.head && review.head !== headOid ? tr("prReview.postedOlder", commit) : tr("prReview.posted", commit);
  if (review.state === "unavailable" || review.state === "failed") return tr("prReview.failed", review.error || "");
  return "";
}

export function NoyauReviewCard({ api, url, pr }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef(null);
  const path = `${url}/noyau-review`;

  const refresh = useCallback(async () => {
    try {
      const value = await api(path);
      setState(value);
      clearTimeout(timer.current);
      if (value?.running) timer.current = setTimeout(() => void refresh(), POLL_MS);
    } catch (failure) { setError(failure.message); }
  }, [api, path]);
  useEffect(() => { void refresh(); return () => clearTimeout(timer.current); }, [refresh]);

  const start = async () => {
    setBusy(true); setError("");
    try {
      const value = await api(path, { method: "POST", body: "{}" });
      setState(value);
      if (value?.running) timer.current = setTimeout(() => void refresh(), POLL_MS);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  const running = Boolean(state?.running);
  const review = state?.review || null;
  const reviewedHead = review?.state === "posted" && review.head && review.head === pr.headOid;
  const line = running ? tr("prReview.running") : statusLine(review, pr.headOid);
  return (
    <div className="git-callout git-noyau-review" data-testid="noyau-review">
      <b>{tr("prReview.cardTitle")}</b>
      <p>{tr("prReview.cardText")}</p>
      {line && <p role="status" data-testid="noyau-review-status">{line}</p>}
      {error && <p className="git-error" role="alert">{error}</p>}
      <div className="git-callout-actions">
        <button type="button" className="git-button primary" disabled={busy || running || reviewedHead || pr.state !== "OPEN"} onClick={() => void start()} data-testid="noyau-review-start">
          {running || busy ? tr("prReview.reviewing") : reviewedHead ? tr("prReview.reviewed") : tr("prReview.start")}
        </button>
        {review?.state === "posted" && review.url && <a className="git-button" href={review.url} target="_blank" rel="noreferrer">{tr("prReview.open")}</a>}
      </div>
    </div>
  );
}
