// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks for a change of its project's settings: what the server says it does, and one tap to allow it.
import React from "react";
import { MOST_BY_SPACING, COMMENT_NETWORKS, adviceDailyMax, OWN_ANSWER_ADVICE } from "../../../../packages/shared/comment-networks.js";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { MODE_LABEL } from "../views/comments/comment-texts.js";
import { consentKind, consentTexts, ownConsentKind } from "../views/comments/consent-box.jsx";
import { useArmed } from "../views/comments/use-armed.js";
import "./change-request-card.css";

// Ways of sending where nobody presses Send.
const ALONE = ["auto", "browserAuto"];
const wayOf = (isOn, mode) => (isOn ? MODE_LABEL[mode] : tr("common.off"));
const publishesAlone = ({ after }) => (after.isOn && ALONE.includes(after.mode)) || (after.ownAnswersOn && ALONE.includes(after.ownMode));

function Moved({ before, after }) {
  if (before === after || !before) return <dd>{after}</dd>;
  return <dd><s aria-label={tr("changes.before", before)}>{before}</s> <AppIcon name="chevron" size={12} /> <strong>{after}</strong></dd>;
}

// The full text of what this tap allows, as the settings window writes it beside its box.
function Consent({ network, kind }) {
  const { tone = "info", title, body, check } = consentTexts(kind, { id: network, label: COMMENT_NETWORKS[network].label });
  return <Banner tone={tone} title={title || tr("changes.yourAgreement")}>{body}{body && " "}<strong className="chg-agree">{check}</strong></Banner>;
}

function NetworkChange({ item, runStatus }) {
  const { network, before, after } = item;
  const { label } = COMMENT_NETWORKS[network];
  const showsOwn = after.ownAnswersOn || before.ownAnswersOn || after.ownMode !== before.ownMode || after.ownDailyMax !== before.ownDailyMax;
  const showsOthers = after.isOn || before.isOn || after.mode !== before.mode || after.dailyMax !== before.dailyMax || !showsOwn;
  const rows = [
    ["account", tr("common.account"), before.account, after.account || tr("common.none")],
    ...(showsOthers ? [["others", tr("comments.othersCommentsToggle"), wayOf(before.isOn, before.mode), wayOf(after.isOn, after.mode)], ["daily", tr("comments.mostPerDay"), before.dailyMax, after.dailyMax]] : []),
    ...(showsOwn ? [["own", tr("comments.ownAnswersToggle"), wayOf(before.ownAnswersOn, before.ownMode), wayOf(after.ownAnswersOn, after.ownMode)], ["ownDaily", tr("comments.ownMostPerDay"), before.ownDailyMax, after.ownDailyMax]] : []),
  ];
  const alone = [
    ...(after.isOn && ALONE.includes(after.mode) ? [tr("changes.othersAlone", Math.min(after.dailyMax, MOST_BY_SPACING), label)] : []),
    ...(after.ownAnswersOn && ALONE.includes(after.ownMode) ? [tr("changes.ownAlone", after.ownDailyMax, label)] : []),
  ];
  const advice = after.isOn && after.dailyMax > adviceDailyMax(network) ? adviceDailyMax(network) : after.ownAnswersOn && after.ownDailyMax > OWN_ANSWER_ADVICE ? OWN_ANSWER_ADVICE : null;
  return <section className="chg-part">
    <h3>{label}</h3>
    <dl className="chg-rows">{rows.map(([key, name, from, to]) => <div key={key}><dt>{name}</dt><Moved before={from} after={to} /></div>)}</dl>
    {!item.isAccountVerified && <p className="chg-note">{tr("comments.accountFoundUnverifiedHint")}</p>}
    <div className="chg-effect">
      {alone.length ? alone.map((text) => <p key={text}><strong>{text}</strong></p>) : <p>{tr("changes.nothingAlone", label)}</p>}
      {alone.length > 0 && runStatus !== "active" && <p>{tr(runStatus === "paused" ? "changes.playbookPaused" : "changes.playbookOff")}</p>}
      {advice && <p>{tr("comments.dailyAdvice", advice)}</p>}
      {item.needsApi && <p>{tr("comments.dialogNoApi", label)}</p>}
    </div>
    {item.asksOthers && <Consent network={network} kind={consentKind(after.mode)} />}
    {item.asksOwn && <Consent network={network} kind={ownConsentKind(after.ownMode)} />}
  </section>;
}

function CommentsEffect({ effect }) {
  return <>
    {effect.networks.map((item) => <NetworkChange key={item.network} item={item} runStatus={effect.runStatus} />)}
    {effect.topics && <section className="chg-part">
      <h3>{tr("comments.subjects")}</h3>
      <dl className="chg-rows">
        <div><dt>{tr("changes.now")}</dt><dd>{effect.topics.before.join(", ") || tr("common.none")}</dd></div>
        <div><dt>{tr("changes.after")}</dt><dd><strong>{effect.topics.after.join(", ") || tr("common.none")}</strong></dd></div>
      </dl>
    </section>}
  </>;
}

// Mounted again for each new effect, so that a tap meant for the old one does nothing.
export function ChangeRequestCard({ request, isBusy = false, error = "", onDecide, onClose }) {
  const isArmed = useArmed();
  const { agent, project, effect, status, digest } = request;
  const title = tr("changes.commentsTitle", agent.name);
  const hasFailed = status === "failed";
  const asks = effect.networks.some((item) => item.asksOthers || item.asksOwn);
  const publishes = asks && effect.runStatus === "active" && effect.networks.some(publishesAlone);
  return (
    <section className="agent-chat-secret-card chg-card" aria-label={title} data-testid="change-request-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="settings" size={15} /><strong>{title}</strong></span>
        <span className="agent-chat-secret-badge">{tr(hasFailed ? "changes.failed" : "changes.badge")}</span>
      </div>
      {request.isOutdated && !hasFailed && <Banner tone="warning" title={tr("changes.outdatedTitle")}>{tr("changes.outdatedBody")}</Banner>}
      {request.isUnprompted && !hasFailed && <Banner tone="warning" title={tr("changes.unpromptedTitle")}>{tr("changes.unpromptedBody", agent.name)}</Banner>}
      <dl className="chg-rows">
        <div><dt>{tr("changes.askedBy")}</dt><dd>{agent.name}</dd></div>
        <div><dt>{tr("common.project")}</dt><dd>{project.name}</dd></div>
      </dl>
      <CommentsEffect effect={effect} />
      {(error || request.error) && <p className="agent-chat-secret-error" role="alert">{error || tr(request.error)}</p>}
      <div className="chg-actions">
        {hasFailed ? <Button variant="ghost" onClick={() => onClose(request.id)}>{tr("common.close")}</Button> : <>
          <Button variant="ghost" disabled={isBusy} onClick={() => onDecide(request, false)}>{tr("chromeExtension.refuse")}</Button>
          <Button variant="primary" disabled={isBusy || !isArmed} onClick={() => onDecide(request, true, { body: { digest } })}>{isBusy ? tr("common.working") : tr(publishes ? "changes.allowAndPublish" : "connect.allow")}</Button>
        </>}
      </div>
    </section>
  );
}
