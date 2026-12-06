// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Modal } from "./ui/modal.jsx";
import "./quota-stats.css";

const PROVIDER_TABS = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
const DAY_UNIT = LOCALE.startsWith("fr") ? "j" : LOCALE.startsWith("de") ? "T" : "d";
const PRESETS = [["24h", "24 h"], ["7d", `7 ${DAY_UNIT}`], ["30d", `30 ${DAY_UNIT}`]];
const POLL_PENDING_MS = 5000;

const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(LOCALE);
const tokens = (value) => compact.format(value || 0);
const shareOf = (part, total) => (total > 0 ? (part / total) * 100 : 0);
const percentText = (value) => (value > 0 && value < 1 ? "< 1 %" : `${Math.round(value)} %`);
// Ordre de grandeur: une décimale n'a de sens que sous 10 %.
const estimateText = (value) => (value < 0.1 ? `< ${(0.1).toLocaleString(LOCALE)} %` : `≈ ${(value < 10 ? Math.round(value * 10) / 10 : Math.round(value)).toLocaleString(LOCALE)} %`);
const shortDate = (value) => new Date(value).toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
const dayInput = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shortPath = (value) => String(value || "").replace(/^\/home\/[^/]+/, "~");

const entryLabel = (entry) => ({
  cli: tr("quota.interactiveCli"),
  "sdk-cli": tr("quota.scriptSdk"),
  codex_exec: tr("quota.codexExec"),
  "codex-tui": tr("quota.interactiveCodex"),
  codex_vscode: tr("quota.vsCodeExtension"),
}[entry] || entry || tr("quota.unknownType"));

const reasonLabel = (reason) => ({
  ambiguous: tr("quota.severalAgentsPossibleFolderNot"),
  scripted: tr("quota.launchedScriptNotNoyauAgent"),
  "orphan-subagent": tr("quota.subagentWhoseParentConversationGone"),
  "no-agent": tr("quota.noKnownNoyauAgentFolder"),
}[reason] || "");

const estimateReason = (reason) => ({
  "no-quota": tr("quota.noQuotaReading"),
  "stale-quota": tr("common.quotaReadingTooOld"),
  "window-young": tr("quota.weekTooRecent"),
  "low-usage": tr("quota.tooLittleLimitUsed"),
  "no-tokens": tr("quota.usageNotMeasuredYet"),
  "no-yield": tr("quota.noMeasurableYieldEngine"),
}[reason] || tr("quota.unreliableYield"));

function Figures({ row, withEstimate = false }) {
  return <dl className="qs-figures">
    <div><dt>{tr("quota.newFreshTokens")}</dt><dd title={whole.format(row.fresh)}>{tokens(row.fresh)}</dd></div>
    <div><dt>{tr("quota.cacheReads2")}</dt><dd title={whole.format(row.cached)}>{tokens(row.cached)}</dd></div>
    <div><dt>{row.messages > 1 ? tr("quota.responses") : tr("quota.response")}</dt><dd>{whole.format(row.messages)}</dd></div>
    {withEstimate && Number.isFinite(row.percent) && <div className="qs-estimate" title={tr("quota.estimateShareWeeklyLimitComputed")}><dt>{tr("quota.weeklyLimitEstimate2")}</dt><dd>{estimateText(row.percent)}</dd></div>}
  </dl>;
}

function Bar({ row, scale, tone = "" }) {
  const subFresh = row.sub?.fresh || 0;
  const own = row.fresh - subFresh;
  return <div className={`qs-bar ${tone}`} role="img" aria-label={tr("quota.newTokensIncludingSubagents", tokens(row.fresh), tokens(subFresh))}>
    {own > 0 && <i className="qs-bar-own" style={{ width: `${shareOf(own, scale)}%` }}/>}
    {subFresh > 0 && <i className="qs-bar-sub" style={{ width: `${shareOf(subFresh, scale)}%` }}/>}
  </div>;
}

function SubagentList({ sub, codex }) {
  return <ul className="qs-detail">
    {sub.items.map((item, index) => <li key={index}>
      <div className="qs-detail-head"><span title={item.label || ""}>{item.label || tr("quota.noKnownDescription")}</span><b>{tokens(item.fresh)}</b></div>
      <div className="qs-mini"><i style={{ width: `${shareOf(item.fresh, sub.items[0].fresh)}%` }}/></div>
      <small>{[item.type, tr("quota.cached", tokens(item.cached)), tr("quota.replies", whole.format(item.messages))].filter(Boolean).join(" · ")}</small>
    </li>)}
    {sub.moreItems > 0 && <li className="qs-detail-more">{tr("quota.smallerOnes", sub.moreItems)}</li>}
    {codex && <li className="qs-detail-more">{tr("quota.parentReadCodexSessionItself")}</li>}
  </ul>;
}

function AgentRow({ row, rank, total, scale, provider }) {
  const [open, setOpen] = useState(false);
  const subShare = shareOf(row.sub.fresh, row.fresh);
  const allProbable = row.probableFresh > 0 && row.probableFresh >= row.fresh;
  const folder = row.cwd ? row.cwd.split("/").filter(Boolean).pop() : null;
  const name = row.name || (folder ? tr("quota.agentUnknownNameFolder", folder) : tr("quota.agentUnknownName", String(row.agentId).slice(-9)));
  return <article className="qs-row">
    <header>
      <span className="qs-rank">{rank}</span>
      <div className="qs-name"><strong title={row.cwd ? shortPath(row.cwd) : ""}>{name}</strong>{row.projectName && <small>{row.projectName}</small>}</div>
      {row.deleted && <span className="qs-tag">{tr("quota.deleted")}</span>}
      {allProbable && <span className="qs-tag probable" title={tr("quota.onlyKnownAgentFolderDate")}>{tr("quota.probable")}</span>}
      {row.probableFresh > 0 && !allProbable && <span className="qs-tag probable" title={tr("quota.onlyKnownAgentFolderDate")}>{tr("quota.probable2", tokens(row.probableFresh))}</span>}
      <b className="qs-share">{percentText(shareOf(row.fresh, total))}</b>
    </header>
    <Bar row={row} scale={scale}/>
    <Figures row={row} withEstimate/>
    {row.sub.fresh > 0 || row.sub.items.length ? <>
      <button type="button" className="qs-expand" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? "▾" : "▸"}</span>{tr("quota.subagentsAgent", percentText(subShare))}<em>{tr("quota.newTokens2", tokens(row.sub.fresh))}</em></button>
      {open && <SubagentList sub={row.sub} codex={provider === "codex"}/>}
    </> : null}
  </article>;
}

function OutsideRow({ outside, total, scale }) {
  const [open, setOpen] = useState(false);
  if (!outside.fresh && !outside.cached) return null;
  return <article className="qs-row muted">
    <header>
      <span className="qs-rank">—</span>
      <div className="qs-name"><strong>{tr("quota.outsideNoyauAgents")}</strong><small>{tr("quota.notTiedAgentNeverGuessed")}</small></div>
      <b className="qs-share">{percentText(shareOf(outside.fresh, total))}</b>
    </header>
    <Bar row={outside} scale={scale} tone="neutral"/>
    <Figures row={outside} withEstimate/>
    {outside.folders.length ? <>
      <button type="button" className="qs-expand" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? "▾" : "▸"}</span>{tr("quota.breakdownFolder", outside.folders.length)}</button>
      {open && <ul className="qs-detail">{outside.folders.map((folder, index) => <li key={index}>
        <div className="qs-detail-head"><span className="qs-path" title={folder.cwd || ""}>{folder.cwd ? shortPath(folder.cwd) : tr("quota.unknownFolder")}</span><b>{tokens(folder.fresh)}</b></div>
        <div className="qs-mini neutral"><i style={{ width: `${shareOf(folder.fresh, outside.folders[0].fresh)}%` }}/></div>
        <small>{[entryLabel(folder.entry), tr("quota.cached", tokens(folder.cached)), tr("quota.replies", whole.format(folder.messages)), folder.subFresh ? tr("quota.subagents2", tokens(folder.subFresh)) : null].filter(Boolean).join(" · ")}</small>
        <small className="qs-reason">{reasonLabel(folder.reason)}</small>
      </li>)}</ul>}
    </> : outside.foldersHidden ? <p className="qs-nosub">{tr("quota.foldersVisibleAdminProfileOnly")}</p> : null}
  </article>;
}

function PlainRow({ title, subtitle, row, total, scale }) {
  return <article className="qs-row muted">
    <header><span className="qs-rank">—</span><div className="qs-name"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</div><b className="qs-share">{percentText(shareOf(row.fresh, total))}</b></header>
    <Bar row={row} scale={scale} tone="neutral"/>
    <Figures row={row}/>
  </article>;
}

// Tout est classé sur la même échelle: ce qui n'est pas un agent ne doit pas se cacher en bas de liste.
function orderedRows(provider) {
  const items = provider.rows.map((row, index) => ({ type: "agent", row, rank: index + 1, fresh: row.fresh, cached: row.cached }));
  if (provider.hidden?.agents > 0) items.push({ type: "hidden", fresh: provider.hidden.fresh, cached: provider.hidden.cached });
  if (provider.outside.fresh > 0 || provider.outside.cached > 0) items.push({ type: "outside", fresh: provider.outside.fresh, cached: provider.outside.cached });
  if (provider.proxy.fresh > 0 || provider.proxy.cached > 0) items.push({ type: "proxy", fresh: provider.proxy.fresh, cached: provider.proxy.cached });
  return items.sort((a, b) => b.fresh - a.fresh || b.cached - a.cached);
}

function DailyBars({ daily, from, to }) {
  const days = useMemo(() => {
    const list = [];
    const cursor = new Date(from);
    cursor.setHours(12, 0, 0, 0);
    for (let guard = 0; cursor.getTime() < new Date(to).getTime() + 43_200_000 && guard < 400; guard += 1) {
      const key = dayInput(cursor);
      list.push({ key, fresh: daily[key]?.fresh || 0, cached: daily[key]?.cached || 0, date: new Date(cursor) });
      cursor.setDate(cursor.getDate() + 1);
    }
    return list;
  }, [daily, from, to]);
  if (days.length < 2) return null;
  const peak = Math.max(1, ...days.map((day) => day.fresh));
  return <figure className="qs-days">
    <figcaption>{tr("quota.newTokensPerDay")}<span>{tr("quota.peak", tokens(peak))}</span></figcaption>
    <div className="qs-days-plot" role="img" aria-label={tr("quota.newTokensPerDay")}>
      {days.map((day) => <div key={day.key} className="qs-day" title={`${shortDate(day.date)} : ${tr("quota.new", tokens(day.fresh))}, ${tr("quota.cached", tokens(day.cached))}`}><i style={{ height: `${day.fresh ? Math.max(4, shareOf(day.fresh, peak)) : 0}%` }}/></div>)}
    </div>
    <div className="qs-days-axis"><span>{shortDate(days[0].date)}</span><span>{shortDate(days.at(-1).date)}</span></div>
  </figure>;
}

function AttributionBand({ attribution, total }) {
  if (!total) return null;
  const parts = [["certain", tr("quota.attributedProof"), attribution.certain], ["probable", tr("quota.probable"), attribution.probable], ["outside", tr("quota.outsideAgents"), attribution.outside], ["proxy", tr("quota.llmProxy"), attribution.proxy]].filter(([, , value]) => value > 0);
  return <div className="qs-attribution">
    <div className="qs-attribution-bar" role="img" aria-label={parts.map(([, label, value]) => `${label} ${percentText(shareOf(value, total))}`).join(", ")}>{parts.map(([key, , value]) => <i key={key} className={key} style={{ width: `${shareOf(value, total)}%` }}/>)}</div>
    <ul>{parts.map(([key, label, value]) => <li key={key}><i className={key}/>{label} <b>{percentText(shareOf(value, total))}</b></li>)}</ul>
  </div>;
}

function ProviderNotes({ provider, id, proxy }) {
  const requests = proxy?.requests?.[id];
  const notes = {
    claude: [tr("quota.subagentsEachConversationsSubagentsFiles"), tr("quota.llmProxyRunsClaudeWithout")],
    codex: [tr("quota.subagentsCodexWritesParentInto"), tr("quota.llmProxyRunsCodexExec")],
    antigravity: [tr("quota.realMeasurementResponseResponseRead"), tr("quota.llmProxyCallsRecognizedTheir"), tr("quota.antigravityKeepsOnlyAboutLast")],
  }[id];
  return <ul className="qs-notes">
    <li>{tr("quota.agentNoSubagentsButtonHad")}</li>
    {notes.map((note) => <li key={note}>{note}</li>)}
    {id !== "antigravity" && requests?.count > 0 && <li>{tr("quota.llmProxyStillSentRequests", requests.count)}</li>}
    {!provider.estimate?.available && <li>{tr("quota.weeklyLimitNotShown", estimateReason(provider.estimate?.reason))}</li>}
    {provider.estimate?.available && <li>{provider.estimate.source === "previous" ? tr("quota.weeklyLimitEstimateYieldSaved") : tr("quota.weeklyLimitEstimateWeeksMeasured")}</li>}
  </ul>;
}

export function QuotaStatsDialog({ api, onClose }) {
  const [period, setPeriod] = useState("7d");
  const today = dayInput(new Date());
  const [range, setRange] = useState(() => ({ from: dayInput(new Date(Date.now() - 6 * 86_400_000)), to: today }));
  const [tab, setTab] = useState("claude");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const query = period === "custom" ? `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}` : `period=${period}`;
    setError("");
    api(`/api/quota-stats?${query}`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message || tr("quota.statsUnavailable")); });
    return () => { active = false; };
  }, [api, period, range.from, range.to, tick]);

  useEffect(() => {
    if (data?.status !== "pending") return undefined;
    const timer = setTimeout(() => setTick((value) => value + 1), POLL_PENDING_MS);
    return () => clearTimeout(timer);
  }, [data]);

  const provider = data?.status === "ok" ? data.providers[tab] : null;
  const total = provider?.totals.fresh || 0;
  const scale = provider ? Math.max(1, ...provider.rows.map((row) => row.fresh), provider.outside.fresh, provider.proxy.fresh, provider.hidden?.fresh || 0) : 1;
  const coverage = data?.status === "ok" ? PROVIDER_TABS.map(([id, label]) => (data.providers[id].firstDataAt ? tr("quota.since", label, shortDate(data.providers[id].firstDataAt)) : tr("quota.noData", label))).join(" · ") : "";
  const rangeInvalid = period === "custom" && (!range.from || !range.to || range.from > range.to);

  return <Modal onClose={onClose} size="lg" phone="full" className="quota-stats-modal" bodyClassName="qs-body" title={tr("quota.whoUsesWhat")} titleId="qs-title">
    <div className="qs-controls">
      <div className="qs-segment" role="group" aria-label={tr("common.period")}>
        {PRESETS.map(([id, label]) => <button type="button" key={id} className={period === id ? "active" : ""} onClick={() => setPeriod(id)}>{label}</button>)}
        <button type="button" className={period === "custom" ? "active" : ""} onClick={() => setPeriod("custom")}>{tr("quota.dates")}</button>
      </div>
      {period === "custom" && <div className="qs-dates">
        <label>{tr("quota.from")}<input type="date" max={today} value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })}/></label>
        <label>{tr("quota.to")}<input type="date" max={today} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })}/></label>
      </div>}
    </div>
    {error && !rangeInvalid && <p className="qs-message error">{error}</p>}
    {rangeInvalid && <p className="qs-message error">{tr("quota.startDateMustComeBefore")}</p>}
    {!data && !error && <NoyauLoading size={36} label={tr("common.loading")}/>}
    {data?.status === "pending" && <p className="qs-message">{data.progress?.total ? tr("quota.firstCalculationRunningFilesRuns", data.progress.done, data.progress.total) : tr("quota.firstCalculationPendingRunsBackground")}</p>}
    {provider && <>
      <p className="qs-coverage"><b>{tr("quota.realData")}</b> {coverage} · {tr("quota.hourlyPrecisionComputed", new Date(data.scannedAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))}</p>
      <div className="qs-tabs" role="tablist">
        {PROVIDER_TABS.map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}><span>{label}</span><b>{tokens(data.providers[id].totals.fresh)}</b></button>)}
      </div>
      <div className="qs-summary">
        <div className="qs-kpis">
          <div><span>{tr("quota.newTokens")}</span><strong>{tokens(provider.totals.fresh)}</strong></div>
          <div><span>{tr("quota.cacheReads")}</span><strong>{tokens(provider.totals.cached)}</strong></div>
          <div><span>{tr("common.responses")}</span><strong>{whole.format(provider.totals.messages)}</strong></div>
          {provider.estimate?.available
            ? <div><span>{tr("quota.weeklyLimitEstimate")}</span><strong>{estimateText(provider.estimate.percent)}</strong></div>
            : <div title={estimateReason(provider.estimate?.reason)}><span>{tr("quota.weeklyLimit")}</span><strong>—</strong></div>}
        </div>
        <DailyBars daily={provider.daily} from={data.from} to={data.to}/>
      </div>
      <AttributionBand attribution={provider.attribution} total={total}/>
      <div className="qs-legend">
        <span><i className="own"/>{tr("common.agent")}</span><span><i className="sub"/>{tr("quota.subagents")}</span>
        <p>{tr("quota.rankedNewTokensNonCached")}</p>
      </div>
      <div className="qs-rows">
        {orderedRows(provider).map((item) => {
          if (item.type === "agent") return <AgentRow key={item.row.agentId} row={item.row} rank={item.rank} total={total} scale={scale} provider={tab}/>;
          if (item.type === "hidden") return <PlainRow key="hidden" title={tr("quota.otherAgents", provider.hidden.agents)} subtitle={tr("quota.notVisibleProfile")} row={provider.hidden} total={total} scale={scale}/>;
          if (item.type === "outside") return <OutsideRow key="outside" outside={provider.outside} total={total} scale={scale}/>;
          return <PlainRow key="proxy" title="llm-proxy" subtitle={tr("quota.conversationsCountedSeparately", whole.format(provider.proxy.conversations))} row={provider.proxy} total={total} scale={scale}/>;
        })}
        {!total && !provider.totals.cached && <p className="qs-message">{tr("quota.noUsageMeasuredEnginePeriod")}</p>}
      </div>
      <ProviderNotes provider={provider} id={tab} proxy={data.proxy}/>
    </>}
  </Modal>;
}
