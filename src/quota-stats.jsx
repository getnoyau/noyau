// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Modal } from "./ui/modal.jsx";
import "./quota-stats.css";

const PROVIDER_TABS = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
const PRESETS = [["24h", "24 h"], ["7d", "7 j"], ["30d", "30 j"]];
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
  cli: tr("CLI interactive"),
  "sdk-cli": tr("Script ou SDK"),
  codex_exec: tr("codex exec"),
  "codex-tui": tr("Codex interactif"),
  codex_vscode: tr("Extension VS Code"),
}[entry] || entry || tr("Type inconnu"));

const reasonLabel = (reason) => ({
  ambiguous: tr("Plusieurs agents possibles dans ce dossier : non attribué"),
  scripted: tr("Lancé par un script, pas par un agent Noyau"),
  "orphan-subagent": tr("Sous-agent dont la conversation parente a disparu"),
  "no-agent": tr("Aucun agent Noyau connu dans ce dossier"),
}[reason] || "");

const estimateReason = (reason) => ({
  "no-quota": tr("relevé de quota absent"),
  "stale-quota": tr("relevé de quota trop ancien"),
  "window-young": tr("semaine trop récente"),
  "low-usage": tr("trop peu de limite consommée"),
  "no-tokens": tr("consommation pas encore mesurée"),
  "no-yield": tr("aucun rendement mesurable pour ce moteur"),
}[reason] || tr("rendement non fiable"));

function Figures({ row, withEstimate = false }) {
  return <dl className="qs-figures">
    <div><dt>{tr("neufs")}</dt><dd title={whole.format(row.fresh)}>{tokens(row.fresh)}</dd></div>
    <div><dt>{tr("lus en cache")}</dt><dd title={whole.format(row.cached)}>{tokens(row.cached)}</dd></div>
    <div><dt>{row.messages > 1 ? tr("réponses") : tr("réponse")}</dt><dd>{whole.format(row.messages)}</dd></div>
    {withEstimate && Number.isFinite(row.percent) && <div className="qs-estimate" title={tr("Estimation : part de la limite hebdo, calculée avec le rendement mesuré de la semaine")}><dt>{tr("limite hebdo, estimation")}</dt><dd>{estimateText(row.percent)}</dd></div>}
  </dl>;
}

function Bar({ row, scale, tone = "" }) {
  const subFresh = row.sub?.fresh || 0;
  const own = row.fresh - subFresh;
  return <div className={`qs-bar ${tone}`} role="img" aria-label={tr("{0} tokens neufs, dont {1} de sous-agents", tokens(row.fresh), tokens(subFresh))}>
    {own > 0 && <i className="qs-bar-own" style={{ width: `${shareOf(own, scale)}%` }}/>}
    {subFresh > 0 && <i className="qs-bar-sub" style={{ width: `${shareOf(subFresh, scale)}%` }}/>}
  </div>;
}

function SubagentList({ sub, codex }) {
  return <ul className="qs-detail">
    {sub.items.map((item, index) => <li key={index}>
      <div className="qs-detail-head"><span title={item.label || ""}>{item.label || tr("Sans description connue")}</span><b>{tokens(item.fresh)}</b></div>
      <div className="qs-mini"><i style={{ width: `${shareOf(item.fresh, sub.items[0].fresh)}%` }}/></div>
      <small>{[item.type, tr("{0} en cache", tokens(item.cached)), tr("{0} réponses", whole.format(item.messages))].filter(Boolean).join(" · ")}</small>
    </li>)}
    {sub.moreItems > 0 && <li className="qs-detail-more">{tr("et {0} autres, moins gourmands", sub.moreItems)}</li>}
    {codex && <li className="qs-detail-more">{tr("Parent lu dans la session Codex elle-même.")}</li>}
  </ul>;
}

function AgentRow({ row, rank, total, scale, provider }) {
  const [open, setOpen] = useState(false);
  const subShare = shareOf(row.sub.fresh, row.fresh);
  const allProbable = row.probableFresh > 0 && row.probableFresh >= row.fresh;
  const folder = row.cwd ? row.cwd.split("/").filter(Boolean).pop() : null;
  const name = row.name || (folder ? tr("Agent sans nom connu, dossier {0}", folder) : tr("Agent sans nom connu ({0})", String(row.agentId).slice(-9)));
  return <article className="qs-row">
    <header>
      <span className="qs-rank">{rank}</span>
      <div className="qs-name"><strong title={row.cwd ? shortPath(row.cwd) : ""}>{name}</strong>{row.projectName && <small>{row.projectName}</small>}</div>
      {row.deleted && <span className="qs-tag">{tr("supprimé")}</span>}
      {allProbable && <span className="qs-tag probable" title={tr("Seul agent connu dans ce dossier à cette date, sans preuve écrite")}>{tr("probable")}</span>}
      {row.probableFresh > 0 && !allProbable && <span className="qs-tag probable" title={tr("Seul agent connu dans ce dossier à cette date, sans preuve écrite")}>{tr("dont {0} probable", tokens(row.probableFresh))}</span>}
      <b className="qs-share">{percentText(shareOf(row.fresh, total))}</b>
    </header>
    <Bar row={row} scale={scale}/>
    <Figures row={row} withEstimate/>
    {row.sub.fresh > 0 || row.sub.items.length ? <>
      <button type="button" className="qs-expand" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? "▾" : "▸"}</span>{tr("Sous-agents : {0} de cet agent", percentText(subShare))}<em>{tr("{0} tokens neufs", tokens(row.sub.fresh))}</em></button>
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
      <div className="qs-name"><strong>{tr("Hors agent Noyau")}</strong><small>{tr("Non rattaché à un agent, jamais deviné")}</small></div>
      <b className="qs-share">{percentText(shareOf(outside.fresh, total))}</b>
    </header>
    <Bar row={outside} scale={scale} tone="neutral"/>
    <Figures row={outside} withEstimate/>
    {outside.folders.length ? <>
      <button type="button" className="qs-expand" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? "▾" : "▸"}</span>{tr("Détail par dossier ({0})", outside.folders.length)}</button>
      {open && <ul className="qs-detail">{outside.folders.map((folder, index) => <li key={index}>
        <div className="qs-detail-head"><span className="qs-path" title={folder.cwd || ""}>{folder.cwd ? shortPath(folder.cwd) : tr("Dossier inconnu")}</span><b>{tokens(folder.fresh)}</b></div>
        <div className="qs-mini neutral"><i style={{ width: `${shareOf(folder.fresh, outside.folders[0].fresh)}%` }}/></div>
        <small>{[entryLabel(folder.entry), tr("{0} en cache", tokens(folder.cached)), tr("{0} réponses", whole.format(folder.messages)), folder.subFresh ? tr("{0} de sous-agents", tokens(folder.subFresh)) : null].filter(Boolean).join(" · ")}</small>
        <small className="qs-reason">{reasonLabel(folder.reason)}</small>
      </li>)}</ul>}
    </> : outside.foldersHidden ? <p className="qs-nosub">{tr("Dossiers visibles par le profil administrateur uniquement")}</p> : null}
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
    <figcaption>{tr("Tokens neufs par jour")}<span>{tr("pic {0}", tokens(peak))}</span></figcaption>
    <div className="qs-days-plot" role="img" aria-label={tr("Tokens neufs par jour")}>
      {days.map((day) => <div key={day.key} className="qs-day" title={`${shortDate(day.date)} : ${tr("{0} neufs", tokens(day.fresh))}, ${tr("{0} en cache", tokens(day.cached))}`}><i style={{ height: `${day.fresh ? Math.max(4, shareOf(day.fresh, peak)) : 0}%` }}/></div>)}
    </div>
    <div className="qs-days-axis"><span>{shortDate(days[0].date)}</span><span>{shortDate(days.at(-1).date)}</span></div>
  </figure>;
}

function AttributionBand({ attribution, total }) {
  if (!total) return null;
  const parts = [["certain", tr("attribué avec preuve"), attribution.certain], ["probable", tr("probable"), attribution.probable], ["outside", tr("hors agent"), attribution.outside], ["proxy", tr("llm-proxy"), attribution.proxy]].filter(([, , value]) => value > 0);
  return <div className="qs-attribution">
    <div className="qs-attribution-bar" role="img" aria-label={parts.map(([, label, value]) => `${label} ${percentText(shareOf(value, total))}`).join(", ")}>{parts.map(([key, , value]) => <i key={key} className={key} style={{ width: `${shareOf(value, total)}%` }}/>)}</div>
    <ul>{parts.map(([key, label, value]) => <li key={key}><i className={key}/>{label} <b>{percentText(shareOf(value, total))}</b></li>)}</ul>
  </div>;
}

function ProviderNotes({ provider, id, proxy }) {
  const requests = proxy?.requests?.[id];
  const notes = {
    claude: [tr("Sous-agents : fichiers subagents de chaque conversation, description lue dans leur fiche."), tr("llm-proxy lance Claude sans enregistrer de session : sa consommation réelle n'est pas mesurable.")],
    codex: [tr("Sous-agents : Codex écrit le parent dans chaque session lancée par un autre, le lien est donc fiable."), tr("llm-proxy lance codex exec en mode éphémère : aucune trace locale, consommation non mesurable.")],
    antigravity: [tr("Mesure réelle, réponse par réponse, lue dans les bases locales d'Antigravity."), tr("Les appels de llm-proxy sont reconnus à leur dossier de travail et comptés à part."), tr("Antigravity ne garde que ses 500 dernières conversations environ (constaté) : l'historique complet démarre avec ce suivi, qui les relève avant leur effacement.")],
  }[id];
  return <ul className="qs-notes">
    <li>{tr("Un agent sans bouton Sous-agents n'en a eu aucun sur la période.")}</li>
    {notes.map((note) => <li key={note}>{note}</li>)}
    {id !== "antigravity" && requests?.count > 0 && <li>{tr("llm-proxy a tout de même envoyé {0} requêtes à ce moteur sur la période (le proxy ne garde que ses 5 dernières heures).", requests.count)}</li>}
    {!provider.estimate?.available && <li>{tr("% de limite hebdo non affiché : {0}.", estimateReason(provider.estimate?.reason))}</li>}
    {provider.estimate?.available && <li>{provider.estimate.source === "previous" ? tr("% de limite hebdo : estimation avec le rendement enregistré de la semaine précédente.") : tr("% de limite hebdo : estimation avec le rendement mesuré cette semaine, prudente car le poids du cache n'est pas publié.")}</li>}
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
    api(`/api/quota-stats?${query}`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message || tr("Stats indisponibles")); });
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
  const coverage = data?.status === "ok" ? PROVIDER_TABS.map(([id, label]) => (data.providers[id].firstDataAt ? tr("{0} depuis le {1}", label, shortDate(data.providers[id].firstDataAt)) : tr("{0} : aucune donnée", label))).join(" · ") : "";
  const rangeInvalid = period === "custom" && (!range.from || !range.to || range.from > range.to);

  return <Modal onClose={onClose} size="lg" phone="full" className="quota-stats-modal" bodyClassName="qs-body" title={tr("Qui consomme quoi")} titleId="qs-title">
    <div className="qs-controls">
      <div className="qs-segment" role="group" aria-label={tr("Période")}>
        {PRESETS.map(([id, label]) => <button type="button" key={id} className={period === id ? "active" : ""} onClick={() => setPeriod(id)}>{label}</button>)}
        <button type="button" className={period === "custom" ? "active" : ""} onClick={() => setPeriod("custom")}>{tr("Dates")}</button>
      </div>
      {period === "custom" && <div className="qs-dates">
        <label>{tr("Du")}<input type="date" max={today} value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })}/></label>
        <label>{tr("au")}<input type="date" max={today} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })}/></label>
      </div>}
    </div>
    {error && !rangeInvalid && <p className="qs-message error">{error}</p>}
    {rangeInvalid && <p className="qs-message error">{tr("La date de début doit précéder la date de fin.")}</p>}
    {!data && !error && <NoyauLoading size={36} label={tr("Chargement…")}/>}
    {data?.status === "pending" && <p className="qs-message">{data.progress?.total ? tr("Premier calcul en cours : {0} fichiers sur {1}. Il tourne en arrière-plan.", data.progress.done, data.progress.total) : tr("Premier calcul en attente. Il tourne en arrière-plan.")}</p>}
    {provider && <>
      <p className="qs-coverage"><b>{tr("Données réelles :")}</b> {coverage} · {tr("Précision à l'heure, calculé à {0}.", new Date(data.scannedAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))}</p>
      <div className="qs-tabs" role="tablist">
        {PROVIDER_TABS.map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}><span>{label}</span><b>{tokens(data.providers[id].totals.fresh)}</b></button>)}
      </div>
      <div className="qs-summary">
        <div className="qs-kpis">
          <div><span>{tr("Tokens neufs")}</span><strong>{tokens(provider.totals.fresh)}</strong></div>
          <div><span>{tr("Lus en cache")}</span><strong>{tokens(provider.totals.cached)}</strong></div>
          <div><span>{tr("Réponses")}</span><strong>{whole.format(provider.totals.messages)}</strong></div>
          {provider.estimate?.available
            ? <div><span>{tr("Limite hebdo, estimation")}</span><strong>{estimateText(provider.estimate.percent)}</strong></div>
            : <div title={estimateReason(provider.estimate?.reason)}><span>{tr("Limite hebdo")}</span><strong>—</strong></div>}
        </div>
        <DailyBars daily={provider.daily} from={data.from} to={data.to}/>
      </div>
      <AttributionBand attribution={provider.attribution} total={total}/>
      <div className="qs-legend">
        <span><i className="own"/>{tr("Agent")}</span><span><i className="sub"/>{tr("Ses sous-agents")}</span>
        <p>{tr("Classement sur les tokens neufs (entrée hors cache, écriture en cache et sortie). Les tokens lus en cache sont affichés à part : ils pèsent bien moins sur la limite.")}</p>
      </div>
      <div className="qs-rows">
        {orderedRows(provider).map((item) => {
          if (item.type === "agent") return <AgentRow key={item.row.agentId} row={item.row} rank={item.rank} total={total} scale={scale} provider={tab}/>;
          if (item.type === "hidden") return <PlainRow key="hidden" title={tr("Autres agents ({0})", provider.hidden.agents)} subtitle={tr("Non visibles par ce profil")} row={provider.hidden} total={total} scale={scale}/>;
          if (item.type === "outside") return <OutsideRow key="outside" outside={provider.outside} total={total} scale={scale}/>;
          return <PlainRow key="proxy" title="llm-proxy" subtitle={tr("{0} conversations, compté à part", whole.format(provider.proxy.conversations))} row={provider.proxy} total={total} scale={scale}/>;
        })}
        {!total && !provider.totals.cached && <p className="qs-message">{tr("Aucune consommation mesurée sur cette période pour ce moteur.")}</p>}
      </div>
      <ProviderNotes provider={provider} id={tab} proxy={data.proxy}/>
    </>}
  </Modal>;
}
