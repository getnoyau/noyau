// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { LOCALE, tr, trCount } from "./i18n.js";
import { estimateTitle } from "./price-estimate.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Modal } from "./ui/modal.jsx";
import "./usage.css";

const PERIODS = [["24h", "24 h"], ["7d", "7 j"], ["30d", "30 j"], ["90d", "90 j"]];
const TABS = [["cost", "Coût", "c"], ["tokens", "Jetons", "t"], ["limits", "Limites", "l"]];
const FIELDS = [["input", "En entrée"], ["output", "En sortie"], ["cacheWrite", "Écriture cache"], ["cacheRead", "Lecture cache"]];
const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(LOCALE);
const money = (value, digits = 2) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
const usd = (value) => (value === null || value === undefined ? "—" : value > 0 && value < 0.01 ? `< ${money(0.01)}` : money(value, value < 100 ? 2 : 0));
const tokens = (value) => compact.format(value || 0);
const modelName = (model) => model || tr("Modèle inconnu");
const editable = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function Bars({ days, field, format, approx = false }) {
  const max = Math.max(1, ...days.map((day) => day[field]));
  if (!days.length) return null;
  return <div className="nyu-bars" role="img" aria-label={tr("Évolution par jour")}>
    {days.map((day) => <div key={day.day} className="nyu-bar" title={`${new Date(`${day.day}T12:00:00`).toLocaleDateString(LOCALE, { day: "numeric", month: "short" })} · ${approx && day.estimated ? "≈ " : ""}${format(day[field])}${approx && day.estimated ? ` (${tr("dont des estimations")})` : ""}`}>
      <i style={{ height: `${Math.max(day[field] ? 3 : 0, (day[field] / max) * 100)}%` }}/>
    </div>)}
  </div>;
}

function PriceEditor({ row, models, override, onSave, onClose }) {
  const start = override && !override.mapTo ? override : row.price || {};
  const [mode, setMode] = useState(override?.mapTo ? "map" : "price");
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(([field]) => [field, start[field] ?? ""])));
  const [target, setTarget] = useState(override?.mapTo || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (body) => {
    setBusy(true); setError("");
    try { await onSave(row.model, body); onClose(); } catch (failure) { setError(failure.message || tr("Enregistrement impossible.")); } finally { setBusy(false); }
  };
  const submit = (event) => {
    event.preventDefault();
    save(mode === "map" ? { mapTo: target } : Object.fromEntries(FIELDS.map(([field]) => [field, Number(String(values[field]).replace(",", "."))])));
  };
  const targets = models.filter((item) => item.model && item.model !== row.model).map((item) => item.model);
  return <form className="nyu-editor" onSubmit={submit}>
    <div className="nyu-seg" role="radiogroup" aria-label={tr("Réglage")}>
      <button type="button" role="radio" aria-checked={mode === "price"} onClick={() => setMode("price")}>{tr("Prix personnalisé")}</button>
      <button type="button" role="radio" aria-checked={mode === "map"} onClick={() => setMode("map")}>{tr("Compter comme un autre modèle")}</button>
    </div>
    {mode === "price" ? <div className="nyu-fields">
      {FIELDS.map(([field, label]) => <label key={field}>{tr(label)}<span className="nyu-unit"><input inputMode="decimal" value={values[field]} onChange={(event) => setValues({ ...values, [field]: event.target.value })} required/><em>{tr("$ / M")}</em></span></label>)}
    </div> : <label className="nyu-map">{tr("Modèle cible")}
      <input list="nyu-targets" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="claude-opus-5-5" required/>
      <datalist id="nyu-targets">{targets.map((model) => <option key={model} value={model}/>)}</datalist>
      <small>{tr("Les jetons de {0} s'ajoutent à ceux du modèle cible et prennent son prix.", row.model)}</small>
    </label>}
    {error && <p className="nyu-error" role="alert">{error}</p>}
    <div className="nyu-actions">
      {override && <button type="button" className="ny-btn ny-btn--ghost nyu-quiet" disabled={busy} onClick={() => save({ reset: true })}>{tr("Revenir au prix public")}</button>}
      <button type="button" className="ny-btn" disabled={busy} onClick={onClose}>{tr("Annuler")}</button>
      <button type="submit" className="ny-btn ny-btn--primary" disabled={busy}>{tr("Enregistrer")}</button>
    </div>
  </form>;
}

function ModelTable({ data, view, onSave }) {
  const [editing, setEditing] = useState(null);
  const total = view === "cost" ? data.totals.cost : data.totals.input + data.totals.output + data.totals.cacheWrite + data.totals.cacheRead;
  return <div className="nyu-table" role="table" aria-label={tr("Par modèle")}>
    <div className="nyu-row nyu-head" role="row">
      <span role="columnheader">{tr("Modèle")}</span>
      {FIELDS.map(([field, label]) => <span role="columnheader" key={field}>{tr(label)}</span>)}
      <span role="columnheader">{view === "cost" ? tr("Coût") : tr("Part")}</span>
    </div>
    {data.models.map((row) => {
      const key = `${row.provider}/${row.model}`;
      const own = row.input + row.output + row.cacheWrite + row.cacheRead;
      const share = total ? ((view === "cost" ? row.cost || 0 : own) / total) * 100 : 0;
      return <React.Fragment key={key}>
        <div className="nyu-row" role="row">
          <span role="cell" className="nyu-model">
            <b>{modelName(row.model)}</b>
            <small>{PROVIDERS[row.provider] || row.provider}{row.aliases.length ? ` · ${tr("regroupe {0}", row.aliases.join(", "))}` : ""}{row.priceSource === "custom" ? ` · ${tr("prix personnalisé")}` : ""}{row.estimate ? ` · ${estimateTitle(row.estimate)}` : ""}</small>
            <i className="nyu-share" style={{ width: `${share}%` }}/>
          </span>
          {FIELDS.map(([field, label]) => <span role="cell" key={field} className="nyu-num" data-label={tr(label)}>{tokens(row[field])}</span>)}
          <span role="cell" className="nyu-num nyu-last">
            {view === "cost" ? (row.cost === null
              ? (data.canEditPrices ? <button type="button" className="nyu-link" onClick={() => setEditing(key)}>{tr("Fixer un prix")}</button> : <em>{tr("sans prix")}</em>)
              : <>{row.estimate ? <span className="nyu-estimate" title={estimateTitle(row.estimate)} aria-label={`${usd(row.cost)}, ${estimateTitle(row.estimate)}`}>≈ {usd(row.cost)}</span> : usd(row.cost)}{data.canEditPrices && <button type="button" className="nyu-icon" aria-label={tr("Régler le prix de {0}", modelName(row.model))} onClick={() => setEditing(editing === key ? null : key)}>⋯</button>}</>)
              : `${Math.round(share)} %`}
          </span>
        </div>
        {editing === key && <PriceEditor row={row} models={data.models} override={data.overrides?.[row.model] || data.overrides?.[row.aliases[0]]} onSave={onSave} onClose={() => setEditing(null)}/>}
      </React.Fragment>;
    })}
    {data.unsplit.map((row) => <div className="nyu-row nyu-unsplit" role="row" key={`u-${row.provider}`}>
      <span role="cell" className="nyu-model"><b>{tr("Non ventilé")}</b><small>{tr("{0} · relevés antérieurs au détail par modèle", PROVIDERS[row.provider] || row.provider)}</small></span>
      <span role="cell" className="nyu-num nyu-span">{tr("{0} neufs · {1} en cache", tokens(row.fresh), tokens(row.cached))}</span>
      <span role="cell" className="nyu-num nyu-last">—</span>
    </div>)}
  </div>;
}

function Limits({ quotas }) {
  const rows = (quotas || []).filter((item) => item.windows?.length);
  if (!rows.length) return <p className="nyu-message">{tr("Aucun relevé de limite pour l'instant.")}</p>;
  return <div className="nyu-limits">
    {rows.map((account) => <section key={account.name} className="nyu-account">
      <h3>{account.name}{account.notice && <small>{account.notice}</small>}</h3>
      {account.windows.map((item) => {
        const left = Number.isFinite(item.remainingPercent) ? Math.max(0, Math.min(100, item.remainingPercent)) : null;
        const reset = Date.parse(item.resetsAt || "");
        return <div className="nyu-window" key={item.label}>
          <span>{item.label}</span>
          <div className="nyu-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={left ?? undefined} aria-label={tr("{0}, {1}", account.name, item.label)}><i className={left !== null && left < 15 ? "low" : ""} style={{ width: `${left ?? 0}%` }}/></div>
          <b>{left === null ? "—" : tr("{0} % restants", left)}</b>
          <small>{Number.isFinite(reset) ? tr("renouvelé {0}", new Date(reset).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" })) : ""}</small>
        </div>;
      })}
    </section>)}
  </div>;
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
    api(`/api/usage?period=${period}`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message || tr("Usage indisponible")); });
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

  const savePrice = async (model, body) => {
    await api(`/api/usage/prices/${encodeURIComponent(model)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setTick((value) => value + 1);
  };
  const ok = data?.status === "ok" ? data : null;
  const tokenDays = useMemo(() => ok?.days || [], [ok]);
  const totalTokens = ok ? ok.totals.input + ok.totals.output + ok.totals.cacheWrite + ok.totals.cacheRead : 0;

  return <Modal onClose={onClose} size="xl" phone="full" className="usage-modal" bodyClassName="nyu-body" title={tr("Coûts, jetons et limites")} titleId="nyu-title">
    <div className="nyu-controls">
      <div className="nyu-seg" role="tablist" aria-label={tr("Vue")}>
        {TABS.map(([id, label, key]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => setTab(id)} title={tr("Raccourci : {0}", key.toUpperCase())}>{tr(label)}</button>)}
      </div>
      {tab !== "limits" && <div className="nyu-seg" role="group" aria-label={tr("Période")}>
        {PERIODS.map(([id, label], index) => <button type="button" key={id} aria-pressed={period === id} onClick={() => setPeriod(id)} title={tr("Ctrl+Maj+{0}", index + 1)}>{label}</button>)}
      </div>}
      {onByAgent && <button type="button" className="nyu-link" onClick={onByAgent}>{tr("Par agent →")}</button>}
    </div>
    {tab === "limits" ? <Limits quotas={quotas}/> : <>
      {error && <p className="nyu-message nyu-error">{error}</p>}
      {!data && !error && <NoyauLoading size={36} label={tr("Chargement…")}/>}
      {data?.status === "pending" && <p className="nyu-message">{tr("Premier calcul en cours. Il tourne en arrière-plan.")}</p>}
      {ok && <>
        <div className="nyu-kpis">
          {tab === "cost" ? <>
            <div><span>{tr("Coût équivalent API")}</span><strong title={ok.totals.estimated ? trCount(ok.totals.estimated, "Contient des estimations : {1} pour {0} modèle sans tarif connu", "Contient des estimations : {1} pour {0} modèles sans tarif connu", usd(ok.totals.estimatedCost)) : undefined}>{ok.totals.estimated ? "≈ " : ""}{usd(ok.totals.cost)}</strong>{ok.totals.estimated > 0 && <small className="nyu-estimate-note">{tr("dont {0} estimés", usd(ok.totals.estimatedCost))}</small>}</div>
            <div><span>{tr("Taux de cache")}</span><strong>{ok.totals.cacheHitRate === null ? "—" : `${Math.round(ok.totals.cacheHitRate * 100)} %`}</strong></div>
            <div><span>{tr("Réponses")}</span><strong>{whole.format(ok.totals.messages)}</strong></div>
            <div><span>{tr("Modèles au prix estimé")}</span><strong>{ok.totals.estimated}</strong></div>
          </> : FIELDS.map(([field, label]) => <div key={field}><span>{tr(label)}</span><strong>{tokens(ok.totals[field])}</strong></div>)}
        </div>
        <Bars days={tokenDays} field={tab === "cost" ? "cost" : "tokens"} format={tab === "cost" ? usd : tokens} approx={tab === "cost"}/>
        {ok.models.length || ok.unsplit.length ? <ModelTable data={ok} view={tab} onSave={savePrice}/> : <p className="nyu-message">{tr("Aucune consommation sur cette période.")}</p>}
        <p className="nyu-note">{tab === "cost"
          ? tr("Estimation au tarif API public, pas la facture d'un abonnement. Écriture cache comptée au tarif 5 minutes. Calculé à {0}.", new Date(ok.scannedAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))
          : tr("{0} jetons sur la période, cache compris. Historique conservé sans limite de durée.", tokens(totalTokens))}</p>
      </>}
    </>}
  </Modal>;
}
