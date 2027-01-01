// SPDX-License-Identifier: AGPL-3.0-only
// What adding accounts to Social, or removing some, does in this project.
import React from "react";
import { PROVEN_SOCIAL_ORIGINS, SOCIAL_NETWORKS, SOCIAL_SERVICES } from "../../../../packages/shared/social-accounts.js";
import { LOCALE, tr, trCount, trPlural } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";

const nameOf = ({ network, handle }) => `${handle.includes("/") ? handle : `@${handle}`} (${SOCIAL_NETWORKS[network]})`;
const dayText = (day) => new Date(day).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function Added({ item }) {
  const { origin, paidBy, publishesBy } = item;
  const warnings = [
    ...(PROVEN_SOCIAL_ORIGINS.includes(origin) ? [] : [tr(["folder", "agents"].includes(origin) ? "changes.socialFromProject" : "changes.socialUnproven")]),
    ...(paidBy ? [tr("changes.socialPaid", SOCIAL_SERVICES[paidBy])] : []),
  ];
  return <section className="chg-part">
    <h3>{nameOf(item)}</h3>
    <div className="chg-effect">
      <p>{tr("changes.socialAdded", nameOf(item))}</p>
      {publishesBy && <p>{tr("changes.socialPublishes", SOCIAL_SERVICES[publishesBy] || tr("changes.socialSomeService"))}</p>}
    </div>
    {warnings.map((text) => <Banner key={text} tone="warning">{text}</Banner>)}
  </section>;
}

function Removed({ item }) {
  const { figuresSince, typedDays, plannedPosts, comments } = item;
  return <section className="chg-part">
    <h3>{nameOf(item)}</h3>
    <Banner tone="warning" title={tr("changes.socialRemoved", nameOf(item))}>
      <strong className="chg-agree">{figuresSince ? tr("changes.socialFigures", dayText(figuresSince)) : tr("changes.socialNoFigures")}{typedDays > 0 && ` ${trCount(typedDays, "changes.socialTypedDay", "changes.socialTypedDays")}`}</strong>
      {tr("changes.socialUntouched")}
    </Banner>
    {plannedPosts > 0 && <Banner tone="warning">{trCount(plannedPosts, "changes.socialPlannedPost", "changes.socialPlannedPosts")}</Banner>}
    {comments && <div className="chg-effect"><p>{tr("changes.socialComments")}</p></div>}
  </section>;
}

export function SocialEffect({ effect: { add, remove } }) {
  return <>
    {add.map((item) => <Added key={nameOf(item)} item={item} />)}
    {remove.map((item) => <Removed key={nameOf(item)} item={item} />)}
  </>;
}

export function socialAllowLabel({ add, remove }) {
  if (add.length && remove.length) return tr("changes.apply");
  return add.length ? trPlural(add.length, "changes.addAccount", "changes.addAccounts") : trPlural(remove.length, "changes.removeAccount", "changes.removeAccounts");
}
