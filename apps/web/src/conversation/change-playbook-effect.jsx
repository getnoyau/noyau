// SPDX-License-Identifier: AGPL-3.0-only
// What starting a playbook does: the choices made, who starts working, when it comes back, and what it may publish alone.
import React from "react";
import { COMMENT_NETWORKS, MOST_BY_SPACING } from "../../../../packages/shared/comment-networks.js";
import { LANGUAGE, tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";

const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
const joined = (items) => new Intl.ListFormat(LANGUAGE).format(items);
const weekday = (day) => new Intl.DateTimeFormat(LANGUAGE, { weekday: "long", timeZone: "UTC" }).format(MONDAY + ((Number(day) + 6) % 7) * DAY_MS);

// The catalogue's own schedules in words; one it cannot say is shown as it is written.
export function scheduleText({ cron = "" } = {}) {
  const [minute, hours, monthDay, month, days] = cron.split(" ");
  if (!/^\d+$/.test(minute) || !/^\d+(,\d+)*$/.test(hours) || month !== "*") return cron;
  const times = joined(hours.split(",").map((hour) => `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`));
  if (monthDay === "*" && days === "*") return tr("changes.everyDay", times);
  if (monthDay === "*" && /^[0-6](,[0-6])*$/.test(days)) return tr("changes.everyWeek", joined(days.split(",").map(weekday)), times);
  return /^\d+$/.test(monthDay) && days === "*" ? tr("changes.everyMonth", monthDay, times) : cron;
}

export function PlaybookEffect({ effect }) {
  const { title, opens, missing, choices, agents, automations, warnings, publishing } = effect;
  const alone = publishing.flatMap(({ network, account, others, own }) => {
    const { label } = COMMENT_NETWORKS[network];
    return [...(others ? [[`${label} · ${account}`, tr("changes.othersAlone", Math.min(others, MOST_BY_SPACING), label)]] : []), ...(own ? [[`${label} · ${account}`, tr("changes.ownAlone", own, label)]] : [])];
  });
  return <section className="chg-part">
    <h3>{pick(title)}</h3>
    <dl className="chg-rows">
      {choices.map(({ question, answers }) => <div key={pick(question)}><dt>{pick(question)}</dt><dd>{joined(answers.map(pick))}</dd></div>)}
      {!opens && agents.map((agent) => <div key={pick(agent.title)}><dt>{tr("changes.agent", pick(agent.title))}</dt><dd>{agent.existing ? tr("changes.agentExisting", agent.existing) : tr("changes.agentNew")}</dd></div>)}
      {!opens && automations.map(({ name, trigger }) => <div key={pick(name)}><dt>{tr("changes.automation", pick(name))}</dt><dd>{scheduleText(trigger)}</dd></div>)}
    </dl>
    {opens ? <Banner tone="info" title={tr("changes.opensTitle")}>{tr("changes.opensBody")}{missing.length > 0 && ` ${tr("changes.opensMissing", joined(missing))}`}</Banner>
      : alone.length > 0 && <Banner tone="warning" title={tr("changes.publishingTitle")}>{alone.map(([account, text]) => <span key={text} className="chg-agree">{account}: {text}</span>)}</Banner>}
    {warnings.length > 0 && <div className="chg-effect">{warnings.map((warning) => <p key={pick(warning)}>{pick(warning)}</p>)}</div>}
  </section>;
}
