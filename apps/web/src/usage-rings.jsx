// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { LOCALE, tr } from "./i18n.js";
import { PlanBadge } from "./plan-badge.jsx";
import { useCodexAccountRows } from "./quota-board.jsx";
import { useQuotaState } from "./quota-store.js";
import { quotaTone } from "./quota-tone.js";
// Kept in the first stylesheet, at its place in the cascade: the dialog itself loads on demand.
import "./quota-stats.css";
import { QuotaStatsDialog } from "./usage-dialogs.js";
import { useDismiss } from "./use-dismiss.js";
import { usePersona } from "./use-persona.js";
import { quotaAccounts, tightestWindow, hasReading } from "./app/quotas.js";
import "./usage-rings.css";

const PHONE = "(max-width: 759px)";
const DAY_MS = 86_400_000;
const TREND_DAYS = 7;
const TREND_TTL_MS = 5 * 60_000;
const ENGINE_COLOR = { claude: "var(--orange, #e8844a)", codex: "var(--ny-text)", antigravity: "var(--blue, #5b8def)" };
const ENGINE_NAME = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

const percentOf = (window) => Math.max(0, Math.min(100, Math.round(Number(window.remainingPercent))));

// Length of a window in minutes, from the reading or its label ("5 h", "7 j", "7 d").
export function windowMinutes(window) {
  if (Number.isFinite(window?.windowMinutes)) return window.windowMinutes;
  const label = String(window?.label || "");
  const hours = /(\d+)\s*h/i.exec(label);
  if (hours) return Number(hours[1]) * 60;
  const days = /(\d+)\s*(j|d|t)\b/i.exec(label);
  return days ? Number(days[1]) * 1440 : null;
}

export function windowName(window, technical = true) {
  const minutes = windowMinutes(window);
  if (minutes === 300) return tr(technical ? "usage.fiveHour" : "usage.fiveHourPlain");
  if (minutes === 10_080) return tr(technical ? "usage.sevenDay" : "usage.sevenDayPlain");
  if (minutes === 1440) return tr(technical ? "usage.daily" : "usage.dailyPlain");
  return String(window?.label || "");
}

function resetText(value, now = Date.now()) {
  const at = Date.parse(value || "");
  if (!Number.isFinite(at)) return "";
  if (at <= now) return tr("app.renewed");
  const format = at - now < DAY_MS ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" };
  return new Intl.DateTimeFormat(LOCALE, format).format(new Date(at));
}

function Ring({ percent, provider, size = 22, stroke = 2.5 }) {
  const radius = (size - stroke) / 2;
  const tone = percent === null ? "unknown" : quotaTone(percent);
  return (
    <span className={`nyq-ring is-${tone}`} style={{ width: size, height: size }} aria-hidden="true">
      <svg className="nyq-ring-dial" viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <circle className="nyq-ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke}/>
        {percent !== null && <circle className="nyq-ring-arc" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} pathLength="100" strokeDasharray={`${Math.max(percent, 0.5)} 100`}/>}
      </svg>
      {hasEngineLogo(provider) && <EngineLogo id={provider} size={Math.round(size * 0.46)}/>}
    </span>
  );
}

// Tokens per day over the last week, per engine, from the usage statistics.
const trendCache = { at: 0, value: null };
function useTrend(api, open) {
  const [trend, setTrend] = useState(trendCache.value);
  useEffect(() => {
    if (!open || !api) return undefined;
    if (trendCache.value && Date.now() - trendCache.at < TREND_TTL_MS) { setTrend(trendCache.value); return undefined; }
    let alive = true;
    api("/api/quota-stats?period=7d", { quiet: true }).then((data) => {
      if (data?.status !== "ok" && !data?.providers) return;
      trendCache.at = Date.now(); trendCache.value = data;
      if (alive) setTrend(data);
    }).catch(() => {});
    return () => { alive = false; };
  }, [api, open]);
  return trend;
}

export function trendSeries(daily = {}, now = new Date()) {
  const days = [];
  for (let offset = TREND_DAYS - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    days.push(daily[key]?.fresh || 0);
  }
  return days;
}

function Trend({ data, providers, technical }) {
  const series = providers.map((provider) => ({ provider, points: trendSeries(data?.providers?.[provider]?.daily) })).filter((entry) => entry.points.some(Boolean));
  if (!series.length) return null;
  const max = Math.max(...series.flatMap((entry) => entry.points), 1);
  const width = 300;
  const height = 56;
  const x = (index) => 4 + (index * (width - 8)) / (TREND_DAYS - 1);
  const y = (value) => height - 4 - (value / max) * (height - 10);
  const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
  const summary = series.map((entry) => `${ENGINE_NAME[entry.provider] || entry.provider}: ${compact.format(entry.points.reduce((sum, value) => sum + value, 0))}`).join(", ");
  return (
    <section className="nyq-trend" aria-label={tr("usage.trend")}>
      <header><b>{tr("usage.trend")}</b><small>{tr(technical ? "usage.trendTokens" : "usage.trendPlain")}</small></header>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${tr("usage.trend")}: ${summary}`}>
        <line className="nyq-trend-base" x1="4" x2={width - 4} y1={height - 4} y2={height - 4}/>
        {series.map((entry) => (
          <g key={entry.provider} style={{ "--series": ENGINE_COLOR[entry.provider] || "var(--ny-accent)" }}>
            <polyline points={entry.points.map((value, index) => `${x(index)},${y(value)}`).join(" ")}/>
            <circle cx={x(TREND_DAYS - 1)} cy={y(entry.points.at(-1))} r="2.6"/>
          </g>
        ))}
      </svg>
      {series.length > 1 && <ul className="nyq-legend">{series.map((entry) => <li key={entry.provider} style={{ "--series": ENGINE_COLOR[entry.provider] || "var(--ny-accent)" }}><i/>{ENGINE_NAME[entry.provider] || entry.provider}<b>{compact.format(entry.points.reduce((sum, value) => sum + value, 0))}</b></li>)}</ul>}
    </section>
  );
}

function AccountRow({ row, technical }) {
  const tight = tightestWindow(row.windows);
  const windows = row.windows.filter(hasReading);
  return (
    <li className={`nyq-account${row.isOld ? " is-old" : ""}${row.isReading ? " is-reading" : ""}`}>
      <Ring percent={tight ? percentOf(tight) : null} provider={row.provider} size={30} stroke={3}/>
      <div className="nyq-account-main">
        <div className="nyq-account-head">
          <b title={row.name}>{row.name}</b>
          <PlanBadge plan={row.plan} provider={row.provider}/>
          {tight && <span className={`nyq-left is-${quotaTone(percentOf(tight))}`}>{tr("usage.left", percentOf(tight))}</span>}
        </div>
        {windows.length ? windows.map((window) => {
          const percent = percentOf(window);
          const reset = resetText(window.resetsAt);
          return (
            <div className={`nyq-window is-${quotaTone(percent)}`} key={`${window.label}-${window.windowMinutes || ""}`}>
              <span>{windowName(window, technical)}</span>
              <small>{reset && tr(technical ? "usage.resets" : "usage.resetsPlain", reset)}</small>
              <b className="nyq-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={`${windowName(window, technical)}: ${tr("usage.left", percent)}`}><em style={{ width: `${percent}%` }}/></b>
            </div>
          );
        }) : <p className="nyq-empty">{row.empty || tr("common.noReadingYet")}</p>}
        {row.notice && <p className="nyq-empty">{row.notice}</p>}
      </div>
    </li>
  );
}

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(PHONE);
    if (!media) return undefined;
    const sync = () => setPhone(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return phone;
}

// Top bar: one ring per engine account (its tightest window); the popover lists every window, its reset and the week's trend.
export function UsageRings({ api }) {
  const { quotas, assistants, primaryProfile, refresh } = useQuotaState();
  const { technical } = usePersona();
  const codexAccounts = useCodexAccountRows(api, primaryProfile);
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const anchor = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const rows = useMemo(() => (quotas ? quotaAccounts(quotas, { codexAccounts, installed: (provider) => !assistants || assistants[provider] !== false }) : []), [quotas, assistants, codexAccounts]);
  const read = rows.map((row) => ({ row, tight: tightestWindow(row.windows) })).filter((entry) => entry.tight);
  const trend = useTrend(api, open);
  useDismiss(open, () => setOpen(false), anchor, panel);
  if (!read.length) return null;
  const lowest = read.reduce((low, entry) => (Number(entry.tight.remainingPercent) < Number(low.tight.remainingPercent) ? entry : low));
  const lowestPercent = percentOf(lowest.tight);
  const label = tr("usage.buttonLabel", lowestPercent, lowest.row.name, windowName(lowest.tight, technical));
  const title = tr(technical ? "usage.title" : "usage.titlePlain");
  const reload = async () => { if (!refresh) return; setRefreshing(true); try { await refresh(); } catch { /* reading kept */ } finally { setRefreshing(false); } };
  const providers = [...new Set(read.map((entry) => entry.row.provider))];
  const popover = open && (
    <div ref={panel} id={panelId} className={`nyq-panel${phone ? " is-sheet" : ""}`} role="dialog" aria-label={title}>
      <header className="nyq-head">
        <b>{title}</b>
        {refresh && <button type="button" className={`nyq-icon${refreshing ? " is-busy" : ""}`} disabled={refreshing} aria-label={tr("app.refreshQuotas")} title={tr("app.refreshQuotas")} onClick={reload}><AppIcon name="refresh" size={14}/></button>}
        {phone && <button type="button" className="nyq-icon" aria-label={tr("common.close")} onClick={() => setOpen(false)}><AppIcon name="close" size={15}/></button>}
      </header>
      <ul className="nyq-accounts">{rows.map((row) => <AccountRow key={row.key} row={row} technical={technical}/>)}</ul>
      <Trend data={trend} providers={providers} technical={technical}/>
      <footer className="nyq-foot"><button type="button" className="nyq-link" onClick={() => { setOpen(false); setStatsOpen(true); }}>{tr("common.seeDetailedStats")}<AppIcon name="chevron" size={13}/></button></footer>
    </div>
  );
  return (
    <div className="nyq-anchor" ref={anchor}>
      <button type="button" className="ghost nyq-trigger" aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        {(phone ? [lowest] : read).map(({ row, tight }) => <Ring key={row.key} percent={percentOf(tight)} provider={row.provider}/>)}
        <span className={`nyq-percent is-${quotaTone(lowestPercent)}`}>{lowestPercent}%</span>
      </button>
      {popover && (phone ? createPortal(<div className="nyq-layer"><div className="nyq-scrim" aria-hidden="true"/>{popover}</div>, document.body) : popover)}
      {statsOpen && <QuotaStatsDialog api={api} onClose={() => setStatsOpen(false)}/>}
    </div>
  );
}
