// SPDX-License-Identifier: AGPL-3.0-only
// What a change of Useful comments does, network by network.
import React from "react";
import { MOST_BY_SPACING, COMMENT_NETWORKS, adviceDailyMax, OWN_ANSWER_ADVICE } from "../../../../packages/shared/comment-networks.js";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { MODE_LABEL } from "../views/comments/comment-texts.js";
import { consentKind, consentTexts, ownConsentKind } from "../views/comments/consent-box.jsx";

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

export function CommentsEffect({ effect }) {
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

export const startsPublishing = ({ networks, runStatus }) => runStatus === "active" && networks.some((item) => (item.asksOthers || item.asksOwn) && publishesAlone(item));
