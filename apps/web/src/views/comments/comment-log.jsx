// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { tr } from "../../i18n.js";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Chip } from "../../ui/chip.jsx";
import { REFUSAL_LABEL, STATUS_LABEL, STATUS_TONE, shortDate } from "./comment-texts.js";

const PAGE = 10;
// The most the server sends at once: the CSV export has the rest.
const MOST = 100;

// Everything already decided, kept 12 months. version: changes when a card is settled, so the list is read again.
export function CommentLog({ api, base, labels, version }) {
  const [log, setLog] = useState(null);
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState("");
  const read = useCallback(() => api(`${base}/log?limit=${shown}`).then((reply) => { setLog(reply); setError(""); }).catch((failure) => setError(failure.message)), [api, base, shown]);
  useEffect(() => { void read(); }, [read, version]);
  if (!log?.total && !error) return null;
  return <Card title={tr("comments.log")} description={tr("comments.logHelp")} data-testid="comment-log" actions={<Button size="sm" href={`${base}/log.csv`} download="comments.csv">{tr("comments.exportCsv")}</Button>}>
    {error && <p className="cmt-section cmt-error" role="alert">{error}</p>}
    <ul className="cmt-log">{(log?.items || []).map((card) => <li key={card.id}>
      <p className="cmt-meta"><Chip tone={STATUS_TONE[card.status] || "neutral"}>{STATUS_LABEL[card.status]}</Chip><strong>{labels[card.network]}</strong><span>{card.author}</span><span>{shortDate(card.decidedAt)}</span>{card.commentUrl && <a href={card.commentUrl} target="_blank" rel="noreferrer">{tr("comments.viewComment")}</a>}</p>
      <a href={card.url} target="_blank" rel="noreferrer">{card.title}</a>
      <p className="cmt-log-text">{card.text}</p>
      {card.status === "refused" && <p className="cmt-why">{REFUSAL_LABEL[card.code] || card.detail}</p>}
    </li>)}</ul>
    {log?.total > shown && shown < MOST && <div className="cmt-section"><Button block variant="ghost" onClick={() => setShown(Math.min(MOST, shown + 20))}>{tr("missionBrowser.showMore")}</Button></div>}
  </Card>;
}
