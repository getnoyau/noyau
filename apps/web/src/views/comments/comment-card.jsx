// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { AppIcon } from "../../app-icon.jsx";
import { writeClipboard } from "../../copy-text.js";
import { tr } from "../../i18n.js";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Chip } from "../../ui/chip.jsx";
import { Field, TextArea } from "../../ui/field.jsx";
import { ageOf, shortDate, waitText } from "./comment-texts.js";

const icon = (name) => <AppIcon name={name} size={14} />;

// One prepared comment. A person reads it, copies it, sends it on the site, then says what happened; or the agent sends it in browserAuto mode.
export function CommentCard({ card, networkLabel, onAction, onProblem }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState("");
  const act = async (name, method, path, body) => {
    setBusy(name);
    try { return await onAction(method, `/cards/${encodeURIComponent(card.id)}${path}`, body); } finally { setBusy(""); }
  };
  const copy = () => { void writeClipboard(card.text).then((isCopied) => { if (!isCopied) onProblem(tr("comments.copyFailed")); }); };
  const settle = (outcome) => act(outcome, "POST", "/outcome", { outcome });
  const isOpened = card.status === "opened";
  const isSending = card.status === "sending";
  return <Card as="article" className="cmt-card" aria-label={card.title} data-testid="comment-card">
    <div className="cmt-card-body">
      <p className="cmt-meta"><strong>{networkLabel}</strong>{card.mode === "browserAuto" && !card.fallbackCode && <Chip>{tr("comments.modeBrowserAuto")}</Chip>}<span>{card.community ? `r/${card.community} · ${card.author}` : card.author}</span><span>{ageOf(card.publishedAt)}</span></p>
      <h4><a href={card.url} target="_blank" rel="noreferrer">{card.title}</a></h4>
      <p className="cmt-why">{tr("comments.whyThisPost", card.reason, card.score)}</p>
      {draft === null ? <blockquote className="cmt-text">{card.text}</blockquote>
        : <Field label={tr("comments.commentLabel")}><TextArea rows={5} value={draft} onChange={(event) => setDraft(event.target.value)} /></Field>}
      {isSending && <p className="cmt-question" role="status">{tr("comments.sendingInBrowser", card.account)}</p>}
      {isOpened && <p className="cmt-question" role="status">{tr("comments.didYouSend", card.account)}</p>}
      {!isOpened && !isSending && card.fallbackDetail && <p className="cmt-wait">{icon("alert")}<span>{tr("comments.fallbackNotice", card.fallbackDetail)}</span></p>}
      {!isOpened && !isSending && card.wait && <p className="cmt-wait">{icon("clock")}<span>{waitText(card.wait)}</span></p>}
      {!isSending && <div className="cmt-actions">
        {draft !== null ? <>
          <Button variant="primary" busy={busy === "edit"} onClick={async () => { if (await act("edit", "PATCH", "", { text: draft })) setDraft(null); }}>{tr("common.save")}</Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>{tr("common.cancel")}</Button>
        </> : isOpened ? <>
          <Button variant="primary" icon={icon("check")} busy={busy === "sent"} disabled={Boolean(busy)} onClick={() => settle("sent")}>{tr("comments.iSentIt")}</Button>
          <Button busy={busy === "notSent"} disabled={Boolean(busy)} onClick={() => settle("notSent")}>{tr("comments.notSent")}</Button>
          <Button variant="ghost" busy={busy === "refused"} disabled={Boolean(busy)} onClick={() => settle("refused")}>{tr("comments.siteRefused")}</Button>
          <Button variant="ghost" icon={icon("copy")} href={card.url} target="_blank" rel="noreferrer" onClick={copy}>{tr("comments.copyAgain")}</Button>
        </> : <>
          {/* A real link, copied and opened within the tap itself: phones block a page opened later. */}
          {card.wait ? <Button variant="primary" icon={icon("copy")} disabled>{tr("comments.copyAndOpen")}</Button>
            : <Button variant="primary" icon={icon("copy")} href={card.url} target="_blank" rel="noreferrer" onClick={() => { copy(); void act("open", "POST", "/open"); }}>{tr("comments.copyAndOpen")}</Button>}
          <Button icon={icon("edit")} onClick={() => setDraft(card.text)}>{tr("common.edit")}</Button>
          <Button variant="ghost" busy={busy === "skip"} onClick={() => act("skip", "POST", "/skip")}>{tr("playbooks.skip")}</Button>
        </>}
        <small className="cmt-expiry">{tr("comments.expires", shortDate(card.expiresAt))}</small>
      </div>}
    </div>
  </Card>;
}
