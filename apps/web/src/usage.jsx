// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { LOCALE, tr, trCount, trKey } from "./i18n.js";
import { RefusedSaves, useRefusedSaves, useStillOpen } from "./ui/refused-saves.jsx";
import { estimateTitle } from "./price-estimate.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Modal } from "./ui/modal.jsx";
import "./usage.css";

const PERIODS = [["24h", "24 h"], ["7d", "7 j"], ["30d", "30 j"], ["90d", "90 j"]];
const TABS = [["cost", "Cost", "c"], ["tokens", "Tokens", "t"], ["limits", "Limits", "l"]];
const FIELDS = [["input", trKey("api.input")], ["output", trKey("api.output")], ["cacheWrite", trKey("api.cacheWrite")], ["cacheRead", trKey("api.cacheRead")]];
const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const PROVIDER_COLORS = { claude: "#d97757", codex: "#10b981", antigravity: "#6366f1", other: "var(--ny-accent)" };

const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(LOCALE);
const money = (value, digits = 2) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
const usd = (value) => (value === null || value === undefined ? "—" : value > 0 && value < 0.01 ? `< ${money(0.01)}` : money(value, value < 100 ? 2 : 0));
const tokens = (value) => compact.format(value || 0);
const modelName = (model) => model || tr("usage.unknownModel");
const editable = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function formatCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ${mins % 60 ? `${mins % 60}` : ""}`.trim();
  const days = Math.floor(hours / 24);
  return `${days} d ${hours % 24 ? `${hours % 24} h` : ""}`.trim();
}

function windowDurationMs(label) {
  const text = String(label || "").toLowerCase();
  if (/5\s*h|session/.test(text)) return 5 * 3600_000;
  if (/7\s*[dj]|week|semaine/.test(text)) return 7 * 86400_000;
  if (/30\s*[dj]|month|mois/.test(text)) return 30 * 86400_000;
  return null;
}

function ProviderShareBar({ models, view, format }) {
  const byProvider = useMemo(() => {
    const map = new Map();
    for (const row of models || []) {
      const key = PROVIDER_COLORS[row.provider] ? row.provider : "other";
      const val = view === "cost" ? (row.cost || 0) : (row.input + row.output + row.cacheWrite + row.cacheRead);
      map.set(key, (map.get(key) || 0) + val);
    }
    const entries = [...map.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, [, v]) => sum + v, 0);
    return { entries, total };
  }, [models, view]);
  if (!byProvider.entries.length || !byProvider.total) return null;
  return (
    <div className="nyu-provider-share">
      <div className="nyu-share-track" role="img" aria-label={tr("usage.shareByProvider")}>
        {byProvider.entries.map(([key, value]) => (
          <span key={key} style={{ width: `${(value / byProvider.total) * 100}%`, background: PROVIDER_COLORS[key] || PROVIDER_COLORS.other }} />
        ))}
      </div>
      <div className="nyu-share-legend">
        {byProvider.entries.map(([key, value]) => {
          const pct = Math.round((value / byProvider.total) * 100);
          return (
            <span key={key} className="nyu-legend-item">
              <i style={{ background: PROVIDER_COLORS[key] || PROVIDER_COLORS.other }} />
              <b>{PROVIDERS[key] || key}</b>
              <em>{format(value)} · {pct}%</em>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Bars({ days, field, format, approx = false }) {
  const [hovered, setHovered] = useState(null);
  if (!days.length) return null;
  const values = days.map((day) => Number(day[field]) || 0);
  const max = Math.max(1, ...values);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  const avgPct = Math.min(100, (avg / max) * 100);
  const activeDay = hovered != null ? days[hovered] : null;
  const fmtDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
  const tickIndices = days.length <= 3
    ? days.map((_, i) => i)
    : [0, Math.floor((days.length - 1) / 2), days.length - 1];

  return (
    <div className="nyu-chart-card">
      <div className="nyu-chart-head">
        <span className="nyu-chart-title">{tr("usage.dailyTrend")}</span>
        <span className="nyu-chart-readout">
          {activeDay ? (
            <>
              <b>{fmtDay(activeDay.day)}</b>
              {" · "}
              <span>{approx && activeDay.estimated ? "≈ " : ""}{format(activeDay[field])}</span>
            </>
          ) : (
            <span className="nyu-chart-avg">{tr("usage.averagePeak", format(avg), format(max))}</span>
          )}
        </span>
      </div>
      <div className="nyu-chart-body">
        <div className="nyu-chart-yaxis" aria-hidden="true">
          <span>{format(max)}</span>
          <span>{format(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="nyu-chart-plot" onMouseLeave={() => setHovered(null)}>
          <div className="nyu-chart-grid" aria-hidden="true">
            <span /><span /><span />
          </div>
          {avg > 0 && (
            <div className="nyu-chart-avg-line" style={{ bottom: `${avgPct}%` }} aria-hidden="true" />
          )}
          <div className="nyu-bars" role="img" aria-label={tr("usage.dailyTrend")}>
            {days.map((day, index) => {
              const val = Number(day[field]) || 0;
              const pct = val ? Math.max(3, (val / max) * 100) : 0;
              return (
                <div
                  key={day.day}
                  className={`nyu-bar${hovered === index ? " is-active" : ""}`}
                  onMouseEnter={() => setHovered(index)}
                  title={`${fmtDay(day.day)} · ${approx && day.estimated ? "≈ " : ""}${format(val)}`}
                >
                  <i style={{ height: `${pct}%` }} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="nyu-chart-xaxis" aria-hidden="true">
        {tickIndices.map((idx) => <span key={days[idx].day}>{fmtDay(days[idx].day)}</span>)}
      </div>
    </div>
  );
}

function PriceEditor({ row, models, override, onSave, onClose, refused }) {
  const stillOpen = useStillOpen();
  const start = override && !override.mapTo ? override : row.price || {};
  const [mode, setMode] = useState(override?.mapTo ? "map" : "price");
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(([field]) => [field, start[field] ?? ""])));
  const [target, setTarget] = useState(override?.mapTo || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (body) => {
    setBusy(true); setError("");
    try { await onSave(row.model, body); refused.settle(row.model); onClose(); } catch (failure) {
      const reason = failure.message || tr("common.couldNotSave");
      if (stillOpen.current) setError(reason); else refused.add({ id: row.model, name: modelName(row.model), reason });
    } finally { setBusy(false); }
  };
  const submit = (event) => {
    event.preventDefault();
    save(mode === "map" ? { mapTo: target } : Object.fromEntries(FIELDS.map(([field]) => [field, Number(String(values[field]).replace(",", "."))])));
  };
  const targets = models.filter((item) => item.model && item.model !== row.model).map((item) => item.model);
  return <form className="nyu-editor" onSubmit={submit}>
    <div className="nyu-seg" role="radiogroup" aria-label={tr("usage.setting")}>
      <button type="button" role="radio" aria-checked={mode === "price"} onClick={() => setMode("price")}>{tr("usage.customPrice")}</button>
      <button type="button" role="radio" aria-checked={mode === "map"} onClick={() => setMode("map")}>{tr("usage.countAnotherModel")}</button>
    </div>
    {mode === "price" ? <div className="nyu-fields">
      {FIELDS.map(([field, label]) => <label key={field}>{tr(label)}<span className="nyu-unit"><input inputMode="decimal" value={values[field]} onChange={(event) => setValues({ ...values, [field]: event.target.value })} required/><em>{tr("usage.m")}</em></span></label>)}
    </div> : <label className="nyu-map">{tr("usage.targetModel")}
      <input list="nyu-targets" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="claude-opus-5-6" required/>
      <datalist id="nyu-targets">{targets.map((model) => <option key={model} value={model}/>)}</datalist>
      <small>{tr("usage.tokensAddedTargetModelUse", row.model)}</small>
    </label>}
    {error && <p className="nyu-error" role="alert">{error}</p>}
    <div className="nyu-actions">
      {override && <button type="button" className="ny-btn ny-btn--ghost nyu-quiet" disabled={busy} onClick={() => save({ reset: true })}>{tr("usage.backPublicPrice")}</button>}
      <button type="button" className="ny-btn" disabled={busy} onClick={onClose}>{tr("common.cancel")}</button>
      <button type="submit" className="ny-btn ny-btn--primary" disabled={busy}>{tr("common.save")}</button>
    </div>
  </form>;
}

function ModelTable({ data, view, onSave, refused }) {
  const [editing, setEditing] = useState(null);
  const total = view === "cost" ? data.totals.cost : data.totals.input + data.totals.output + data.totals.cacheWrite + data.totals.cacheRead;
  return <div className="nyu-table" role="table" aria-label={tr("usage.model")}>
    <div className="nyu-row nyu-head" role="row">
      <span role="columnheader">{tr("common.model")}</span>
      {FIELDS.map(([field, label]) => <span role="columnheader" key={field}>{tr(label)}</span>)}
      <span role="columnheader">{view === "cost" ? tr("common.cost") : tr("usage.shareShareOfTotal")}</span>
    </div>
    {data.models.map((row) => {
      const key = `${row.provider}/${row.model}`;
      const own = row.input + row.output + row.cacheWrite + row.cacheRead;
      const share = total ? ((view === "cost" ? row.cost || 0 : own) / total) * 100 : 0;
      return <React.Fragment key={key}>
        <div className="nyu-row" role="row">
          <span role="cell" className="nyu-model">
            <b>{modelName(row.model)}</b>
            <small>{PROVIDERS[row.provider] || row.provider}{row.aliases.length ? ` · ${tr("usage.includes", row.aliases.join(", "))}` : ""}{row.priceSource === "custom" ? ` · ${tr("usage.customPrice2")}` : ""}{row.estimate ? ` · ${estimateTitle(row.estimate)}` : ""}</small>
            <i className="nyu-share" style={{ width: `${share}%` }}/>
          </span>
          {FIELDS.map(([field, label]) => <span role="cell" key={field} className="nyu-num" data-label={tr(label)}>{tokens(row[field])}</span>)}
          <span role="cell" className="nyu-num nyu-last">
            {view === "cost" ? (row.cost === null
              ? (data.canEditPrices ? <button type="button" className="nyu-link" onClick={() => setEditing(key)}>{tr("usage.setPrice")}</button> : <em>{tr("usage.noPrice")}</em>)
              : <>{row.estimate ? <span className="nyu-estimate" title={estimateTitle(row.estimate)} aria-label={`${usd(row.cost)}, ${estimateTitle(row.estimate)}`}>≈ {usd(row.cost)}</span> : usd(row.cost)}{data.canEditPrices && <button type="button" className="nyu-icon" aria-label={tr("usage.setPrice2", modelName(row.model))} onClick={() => setEditing(editing === key ? null : key)}>⋯</button>}</>)
              : `${Math.round(share)} %`}
          </span>
        </div>
        {editing === key && <PriceEditor row={row} refused={refused} models={data.models} override={data.overrides?.[row.model] || data.overrides?.[row.aliases[0]]} onSave={onSave} onClose={() => setEditing((current) => (current === key ? null : current))}/>}
      </React.Fragment>;
    })}
    {data.unsplit.map((row) => <div className="nyu-row nyu-unsplit" role="row" key={`u-${row.provider}`}>
      <span role="cell" className="nyu-model"><b>{tr("usage.notSplit")}</b><small>{tr("usage.recordsOlderThanPerModel", PROVIDERS[row.provider] || row.provider)}</small></span>
      <span role="cell" className="nyu-num nyu-span">{tr("usage.freshCached", tokens(row.fresh), tokens(row.cached))}</span>
      <span role="cell" className="nyu-num nyu-last">—</span>
    </div>)}
  </div>;
}

function QuotaGauge({ percent }) {
  const size = 54;
  const stroke = 5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const offset = circumference * (1 - clamped / 100);
  const tone = !Number.isFinite(percent) ? "muted" : clamped < 15 ? "low" : clamped < 35 ? "mid" : "ok";
  return (
    <div className={`nyu-gauge tone-${tone}`} aria-hidden="true">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle className="nyu-gauge-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} />
        {Number.isFinite(percent) && (
          <circle
            className="nyu-gauge-fill"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={stroke}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        )}
      </svg>
      <span>{Number.isFinite(percent) ? `${Math.round(clamped)}%` : "—"}</span>
    </div>
  );
}

function Limits({ quotas }) {
  const rows = (quotas || []).filter((item) => item.windows?.length);
  if (!rows.length) return <p className="nyu-message">{tr("usage.noLimitReadingsYet")}</p>;
  const now = Date.now();
  const allWindows = rows.flatMap((account) => account.windows.map((w) => ({ ...w, account: account.name })));
  const knownLeft = allWindows.filter((w) => Number.isFinite(w.remainingPercent));
  const lowest = knownLeft.length ? knownLeft.reduce((a, b) => (b.remainingPercent < a.remainingPercent ? b : a)) : null;
  const nextReset = allWindows
    .map((w) => ({ ...w, at: Date.parse(w.resetsAt || "") }))
    .filter((w) => Number.isFinite(w.at) && w.at > now)
    .sort((a, b) => a.at - b.at)[0] || null;

  return (
    <div className="nyu-limits-wrap">
      <div className="nyu-kpis nyu-limits-summary">
        <div>
          <span>{tr("admin.accounts")}</span>
          <strong>{rows.length}</strong>
        </div>
        <div>
          <span>{tr("usage.lowestWindow")}</span>
          <strong>{lowest ? `${Math.round(lowest.remainingPercent)}%` : "—"}</strong>
          {lowest && <small className="nyu-estimate-note">{lowest.account} · {lowest.label}</small>}
        </div>
        <div>
          <span>{tr("usage.nextReset")}</span>
          <strong>{nextReset ? formatCountdown(nextReset.at - now) : "—"}</strong>
          {nextReset && <small className="nyu-estimate-note">{nextReset.account} · {nextReset.label}</small>}
        </div>
        <div>
          <span>{tr("usage.activeWindows")}</span>
          <strong>{knownLeft.length}</strong>
        </div>
      </div>
      <div className="nyu-limits">
        {rows.map((account) => (
          <section key={account.name} className="nyu-account">
            <header className="nyu-account-head">
              <h3>{account.name}{account.notice && <small>{account.notice}</small>}</h3>
              {account.plan && <span className="nyu-plan-pill">{account.plan}</span>}
            </header>
            <div className="nyu-window-list">
              {account.windows.map((item) => {
                const left = Number.isFinite(item.remainingPercent) ? Math.max(0, Math.min(100, item.remainingPercent)) : null;
                const reset = Date.parse(item.resetsAt || "");
                const duration = windowDurationMs(item.label);
                // Pace marker: expected % remaining if usage were perfectly linear across the window.
                const paceLeft = duration && Number.isFinite(reset) && reset > now
                  ? Math.max(0, Math.min(100, ((reset - now) / duration) * 100))
                  : null;
                const tone = left === null ? "muted" : left < 15 ? "low" : left < 35 ? "mid" : "ok";
                return (
                  <div className="nyu-window-card" key={item.label}>
                    <QuotaGauge percent={left} />
                    <div className="nyu-window-info">
                      <div className="nyu-window-top">
                        <strong>{item.label}</strong>
                        <span>{left === null ? "—" : tr("common.left", Math.round(left))}</span>
                      </div>
                      <div className="nyu-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={left ?? undefined} aria-label={tr("usage.text", account.name, item.label)}>
                        <i className={`tone-${tone}`} style={{ width: `${left ?? 0}%` }} />
                        {paceLeft !== null && <b className="nyu-pace-tick" style={{ left: `${paceLeft}%` }} title={tr("usage.paceMarker")} />}
                      </div>
                      <small>
                        {Number.isFinite(reset)
                          ? `${tr("usage.resets", new Date(reset).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" }))}${reset > now ? ` (${formatCountdown(reset - now)})` : ""}`
                          : ""}
                      </small>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function UsageDialog({ api, onClose, quotas, onByAgent }) {
  const [period, setPeriod] = useState(() => { try { return localStorage.getItem("noyau:usage-period") || "7d"; } catch { return "7d"; } });
  const [tab, setTab] = useState("cost");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    try { localStorage.setItem("noyau:usage-period", period); } catch { /* stockage indisponible */ }
    setError("");
    api(`/api/usage?period=${period}`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message || tr("usage.usageUnavailable")); });
    return () => { active = false; };
  }, [api, period, tick]);

  useEffect(() => {
    if (data?.status !== "pending") return undefined;
    const timer = setTimeout(() => setTick((value) => value + 1), 5000);
    return () => clearTimeout(timer);
  }, [data]);

  useEffect(() => {
    const onKey = (event) => {
      if (editable(event.target)) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && /^Digit[1-4]$/.test(event.code)) { event.preventDefault(); setPeriod(PERIODS[Number(event.code.slice(5)) - 1][0]); return; }
      if (mod || event.altKey) return;
      const match = TABS.find(([, , key]) => key === event.key.toLowerCase());
      if (match) setTab(match[0]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refused = useRefusedSaves();
  const savePrice = async (model, body) => {
    await api(`/api/usage/prices/${encodeURIComponent(model)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setTick((value) => value + 1);
  };
  const ok = data?.status === "ok" ? data : null;
  const tokenDays = useMemo(() => ok?.days || [], [ok]);
  const totalTokens = ok ? ok.totals.input + ok.totals.output + ok.totals.cacheWrite + ok.totals.cacheRead : 0;

  return <Modal onClose={onClose} size="xl" phone="full" className="usage-modal" bodyClassName="nyu-body" title={tr("usage.costsTokensLimits")} titleId="nyu-title">
    <RefusedSaves saves={refused} />
    <div className="nyu-controls">
      <div className="nyu-seg" role="tablist" aria-label={tr("usage.viewViewMode")}>
        {TABS.map(([id, label, key]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => setTab(id)} title={tr("usage.shortcut", key.toUpperCase())}>{tr(label)}</button>)}
      </div>
      {tab !== "limits" && <div className="nyu-seg" role="group" aria-label={tr("common.period")}>
        {PERIODS.map(([id, label], index) => <button type="button" key={id} aria-pressed={period === id} onClick={() => setPeriod(id)} title={tr("usage.ctrlShift", index + 1)}>{label}</button>)}
      </div>}
      {onByAgent && <button type="button" className="nyu-link" onClick={onByAgent}>{tr("usage.agent")}</button>}
    </div>
    {tab === "limits" ? <Limits quotas={quotas}/> : <>
      {error && <p className="nyu-message nyu-error">{error}</p>}
      {!data && !error && <NoyauLoading size={36} label={tr("common.loading")}/>}
      {data?.status === "pending" && <p className="nyu-message">{tr("usage.firstCalculationRunningBackground")}</p>}
      {ok && <>
        <div className="nyu-kpis">
          {tab === "cost" ? <>
            <div><span>{tr("common.apiEquivalentCost")}</span><strong title={ok.totals.estimated ? trCount(ok.totals.estimated, "usage.includesEstimatesModelNoKnown", "usage.includesEstimatesModelsNoKnown", usd(ok.totals.estimatedCost)) : undefined}>{ok.totals.estimated ? "≈ " : ""}{usd(ok.totals.cost)}</strong>{ok.totals.estimated > 0 && <small className="nyu-estimate-note">{tr("usage.inclEstimated", usd(ok.totals.estimatedCost))}</small>}</div>
            <div><span>{tr("usage.cacheHitRate")}</span><strong>{ok.totals.cacheHitRate === null ? "—" : `${Math.round(ok.totals.cacheHitRate * 100)} %`}</strong></div>
            <div><span>{tr("common.responses")}</span><strong>{whole.format(ok.totals.messages)}</strong></div>
            <div><span>{tr("usage.modelsEstimatedPrice")}</span><strong>{ok.totals.estimated}</strong></div>
          </> : FIELDS.map(([field, label]) => <div key={field}><span>{tr(label)}</span><strong>{tokens(ok.totals[field])}</strong></div>)}
        </div>
        <ProviderShareBar models={ok.models} view={tab} format={tab === "cost" ? usd : tokens} />
        <Bars days={tokenDays} field={tab === "cost" ? "cost" : "tokens"} format={tab === "cost" ? usd : tokens} approx={tab === "cost"}/>
        {ok.models.length || ok.unsplit.length ? <ModelTable data={ok} view={tab} onSave={savePrice} refused={refused}/> : <p className="nyu-message">{tr("usage.noUsagePeriod")}</p>}
        <p className="nyu-note">{tab === "cost"
          ? tr("usage.estimatePublicApiRatesNot", new Date(ok.scannedAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))
          : tr("usage.tokensPeriodCacheIncludedHistory", tokens(totalTokens))}</p>
      </>}
    </>}
  </Modal>;
}
