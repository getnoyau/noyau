// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, LOCALE } from "./i18n.js";
import { missionParts, toggleMission } from "../shared/mission-text.js";

const LEVELS = ["eco", "normal", "max"];
const LEVEL_LABELS = { eco: () => tr("Économe"), normal: () => tr("Normal"), max: () => tr("Maximum") };
const CADENCES = [[24, () => tr("Chaque jour")], [168, () => tr("Chaque semaine")], ["hours", () => tr("Toutes les N heures")]];
const CLAUDE_MODEL = { eco: "haiku", normal: "sonnet", max: "opus" };
const CLAUDE_FAMILIES = ["haiku", "sonnet", "opus", "fable"];

export const MEASURE_REASONS = {
  pending: () => tr("première mesure en cours"),
  "scan-old": () => tr("relevé trop ancien"),
  "no-quota": () => tr("quota hebdo non relevé"),
  "stale-quota": () => tr("relevé de quota trop ancien"),
  "window-young": () => tr("semaine à peine commencée"),
  "low-usage": () => tr("trop peu de consommation cette semaine"),
  "no-tokens": () => tr("aucun token mesuré cette semaine"),
  turns: () => tr("trop peu de tours mesurés sur la machine"),
};

export const cadenceLabel = (hours) => (hours === 24 ? tr("chaque jour") : hours === 168 ? tr("chaque semaine") : tr("toutes les {0} h", hours));

export function emptyAutonomyForm() {
  return { enabled: false, level: "normal", text: "", cadenceHours: 24, budget: {}, watchIncidents: false };
}

export function autonomyFormFrom(settings) {
  const mission = settings?.mission;
  return { enabled: Boolean(settings?.enabled), level: settings?.level || "normal", text: mission?.text || "", cadenceHours: mission?.cadenceHours || 24, budget: mission?.budget || {}, watchIncidents: Boolean(mission?.watchIncidents) };
}

const budgetOf = (form, assistant) => form.budget?.[assistant] ?? 5;

// Mirroir du serveur pour griser les crans: c'est le serveur qui refuse.
export function levelsFor(restrictions, assistant) {
  const allowed = restrictions?.models?.[assistant];
  if (assistant !== "claude" || !allowed?.length) return LEVELS;
  return LEVELS.filter((level) => allowed.some((model) => model === CLAUDE_MODEL[level] || (CLAUDE_FAMILIES.find((family) => model.includes(family)) === CLAUDE_MODEL[level])));
}

export function autonomyPayload(form, assistant, restrictions) {
  const levels = levelsFor(restrictions, assistant);
  return {
    enabled: true,
    level: levels.includes(form.level) ? form.level : levels[0],
    ...(form.text.trim() ? { mission: { text: form.text.trim(), cadenceHours: form.cadenceHours, budget: form.budget, watchIncidents: form.watchIncidents } } : {}),
  };
}

// Options d'un agent existant: restriction d'abord, le niveau choisi doit être valide une fois celle-ci en place.
export async function saveAgentControls(sessionId, { autonomy, restrictions, assistant, saved }, request) {
  const url = `/api/sessions/${encodeURIComponent(sessionId)}`;
  if (JSON.stringify(restrictions || null) !== JSON.stringify(saved?.restrictions || null)) await request(`${url}/restrictions`, { method: "PUT", body: JSON.stringify({ restrictions: restrictions || null }) });
  if (assistant !== "claude" && assistant !== "codex") return;
  if (!autonomy.enabled) {
    if (saved?.enabled) await request(`${url}/autonomy`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    return;
  }
  const payload = autonomyPayload(autonomy, assistant, restrictions);
  // Agent déjà autonome sans mission saisie: on efface explicitement une mission retirée.
  if (!payload.mission && saved?.mission?.text) payload.mission = { text: "" };
  await request(`${url}/autonomy`, { method: "PATCH", body: JSON.stringify(payload) });
}

export function ForecastLine({ estimate, assistantName }) {
  if (!estimate || estimate.status === "pending") return <p className="autonomy-forecast muted">{tr("Estimation en cours de calcul…")}</p>;
  if (estimate.status === "unavailable") return null;
  if (estimate.status === "insufficient") return <p className="autonomy-forecast muted">{tr("Estimation : données insuffisantes ({0})", MEASURE_REASONS[estimate.reason]?.() || estimate.reason)}</p>;
  const base = estimate.base.kind === "agent"
    ? (estimate.base.samples > 1 ? tr("moyenne des {0} derniers cycles de cet agent", estimate.base.samples) : tr("mesuré sur le dernier cycle de cet agent"))
    : estimate.base.scope === "level"
      ? tr("médiane de {0} tours récents de ce niveau sur cette machine", estimate.base.samples)
      : tr("médiane de {0} tours récents sur cette machine, tous niveaux", estimate.base.samples);
  const over = estimate.cap !== null && estimate.cap !== undefined && estimate.percent > estimate.cap;
  const detail = [
    tr("{0} tokens par cycle ({1}) × {2} cycles par semaine × marge de prudence ×{3}.", estimate.tokensPerCycle.toLocaleString(LOCALE), base, estimate.cyclesPerWeek, estimate.margin),
    estimate.yieldSource === "previous" ? tr("Rendement tokens/% : dernier relevé fiable enregistré.") : tr("Rendement tokens/% : mesuré sur cette semaine."),
    tr("La marge est un choix de prudence, pas une mesure. Le rendement n’est pas pondéré par modèle."),
  ].join("\n");
  return <p className={`autonomy-forecast${over ? " over" : ""}`} title={detail}>
    <b>{tr("Estimation")}</b> {tr("~{0} % de la limite hebdo{1}", estimate.percent, assistantName ? ` ${assistantName}` : "")} · <small>{base}</small>
    {over && <span className="autonomy-forecast-warn"> · {tr("Le plafond de {0} % arrêtera les cycles avant la fin de la semaine.", estimate.cap)}</span>}
  </p>;
}

function useForecast({ api, assistant, level, cadenceHours, budget, sessionId, enabled }) {
  const [estimate, setEstimate] = useState({ status: "pending" });
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let timer = null;
    const query = new URLSearchParams({ assistant, level, cadenceHours: String(cadenceHours), budget: String(budget), ...(sessionId ? { sessionId } : {}) });
    const load = () => api(`/api/autonomy/estimate?${query}`).then((result) => {
      if (!active) return;
      setEstimate(result.estimate);
      // Premier scan parti en tâche de fond: on repasse lire le cache, la requête n'attend jamais.
      if (result.estimate?.status === "pending") timer = setTimeout(load, 4000);
    }).catch(() => { if (active) setEstimate({ status: "unavailable" }); });
    load();
    return () => { active = false; clearTimeout(timer); };
  }, [api, assistant, level, cadenceHours, budget, sessionId, enabled]);
  return estimate;
}

// The server answers { pending: true } while the LLM works, so no browser connection stays held.
function MissionSuggestions({ api, sessionId, name, description, projectId, text, onChange }) {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  async function load() {
    setBusy(true);
    setError("");
    const body = JSON.stringify({ sessionId, name, description, projectId, nonce: Date.now() });
    try {
      for (let delay = 2000; delay <= 16000 && live.current; delay *= 1.3) {
        const result = await api("/api/agent/mission-suggestions", { method: "POST", body });
        if (!result?.pending) { if (live.current) setItems(result.suggestions || []); return; }
        await new Promise((resolve) => { setTimeout(resolve, delay); });
      }
      if (live.current) setError(tr("Les suggestions tardent trop. Réessaie."));
    } catch (reason) {
      if (live.current) setError(reason.message);
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return <div className="mission-suggest">
    <button type="button" className="mission-suggest-btn" disabled={busy || (!sessionId && !projectId && !name?.trim())} onClick={load} title={tr("D’après le nom de l’agent, son projet et sa conversation")}>
      <AppIcon name="robot" size={15}/>{busy ? tr("Recherche de missions…") : items ? tr("Autres suggestions") : tr("Suggérer des missions")}
    </button>
    {error && <p className="form-error">{error}</p>}
    {items?.length > 0 && <div className="mission-suggest-list">{items.map((item) => {
      const added = missionParts(text).includes(item.mission);
      return <div className={`mission-suggest-card${added ? " added" : ""}`} key={item.title}>
        <div>
          <strong>{item.title}</strong>
          <span>{item.mission}</span>
          {item.why && <small>{item.why}</small>}
        </div>
        <button type="button" aria-pressed={added} aria-label={added ? tr("Retirer {0}", item.title) : tr("Ajouter {0}", item.title)} title={added ? tr("Retirer de la mission") : tr("Ajouter à la mission")} onClick={() => {
          const next = toggleMission(text, item.mission);
          if (next === null) { setError(tr("Mission trop longue : retire d’abord un élément.")); return; }
          setError("");
          onChange(next);
        }}>{added ? "✓" : <AppIcon name="plus" size={16}/>}</button>
      </div>;
    })}</div>}
  </div>;
}

export function AutonomyFields({ value, onChange, assistant, restrictions, hasProject, api, sessionId = null, wasEnabled = false, yolo = true, agentName = "", agentDescription = "", projectId = null }) {
  const set = (change) => onChange({ ...value, ...change });
  const levels = levelsFor(restrictions, assistant);
  const level = levels.includes(value.level) ? value.level : levels[0];
  const cap = budgetOf(value, assistant);
  const hasMission = value.enabled && Boolean(value.text.trim());
  const estimate = useForecast({ api, assistant, level, cadenceHours: value.cadenceHours, budget: cap, sessionId, enabled: hasMission });
  const preset = value.cadenceHours === 24 || value.cadenceHours === 168 ? value.cadenceHours : "hours";
  const assistantName = assistant === "claude" ? "Claude" : "Codex";
  return <div className="mission-fields">
    <label className="checkbox-option"><input type="checkbox" checked={value.enabled} onChange={(event) => set({ enabled: event.target.checked })} /><span><strong>{tr("Agent autonome")}</strong><small>{tr("Lui donner une mission permanente, sans consommer de tokens entre deux cycles")}</small></span></label>
    {wasEnabled && !value.enabled && <p className="form-hint">{tr("Désactiver garde la mission et le journal : tu pourras réactiver.")}</p>}
    {hasMission && !yolo && <p className="form-hint">{tr("Sans toutes les permissions, une mission s’arrête à chaque demande d’autorisation.")}</p>}
    {value.enabled && <div className="mission-panel">
      <label htmlFor="mission-text">{tr("Mission")}</label>
      <MissionSuggestions api={api} sessionId={sessionId} name={agentName} description={agentDescription} projectId={projectId} text={value.text} onChange={(text) => set({ text })}/>
      <textarea id="mission-text" rows={3} maxLength={4000} value={value.text} onChange={(event) => set({ text: event.target.value })} placeholder={tr("Ex. Gère les backlinks de monsite.fr : observe, analyse les résultats, propose des tests et un plan SEO.")}/>
      {hasMission && !hasProject && <p className="form-error">{tr("Une mission doit être rattachée à un projet : ses décisions et son suivi y vivent.")}</p>}
      {!value.text.trim() && <p className="form-hint">{tr("Sans mission, l’agent reste actif et réagit seul aux incidents de ce que tu lui rattaches.")}</p>}
      {hasMission && <>
        <div className="mission-row">
          <label className="mission-field"><span>{tr("Rythme")}</span>
            <select value={preset} onChange={(event) => set({ cadenceHours: event.target.value === "hours" ? 6 : Number(event.target.value) })}>{CADENCES.map(([id, label]) => <option value={id} key={id}>{label()}</option>)}</select>
          </label>
          {preset === "hours" && <label className="mission-field"><span>{tr("Heures")}</span><input type="number" min="1" max="720" value={value.cadenceHours} onChange={(event) => set({ cadenceHours: Number(event.target.value) || 1 })}/></label>}
          <label className="mission-field"><span>{tr("Niveau")}</span>
            <select value={level} onChange={(event) => set({ level: event.target.value })}>{levels.map((id) => <option value={id} key={id}>{LEVEL_LABELS[id]()}</option>)}</select>
          </label>
          <label className="mission-field" title={tr("Conso mesurée de l’agent sur la semaine. Atteint : plus aucun cycle et une notification ; le tour en cours n’est pas coupé. Sans mesure possible, aucun cycle ne part.")}><span>{tr("Plafond hebdo {0} (%)", assistantName)}</span>
            <input type="number" min="0.1" max="100" step="0.1" value={cap} onChange={(event) => set({ budget: { ...value.budget, [assistant]: Number(event.target.value) || 0.1 } })}/>
          </label>
        </div>
        <ForecastLine estimate={estimate} assistantName={assistantName}/>
        <label className="checkbox-option"><input type="checkbox" checked={value.watchIncidents} onChange={(event) => set({ watchIncidents: event.target.checked })} /><span><strong>{tr("Surveiller aussi les incidents")}</strong><small>{tr("Le réveille si un module ou un service du projet échoue, sous le même plafond")}</small></span></label>
        <p className="form-hint" title={tr("La consigne et les restrictions passent par Noyau. Un agent avec toutes les permissions peut techniquement passer outre : il a un terminal et le jeton d’accès local.")}>{tr("Toute action visible de l’extérieur lui est soumise à ton Go par consigne : ce n’est pas un blocage technique si l’agent a toutes les permissions.")}</p>
      </>}
    </div>}
  </div>;
}

export function RestrictionFields({ value, onChange, assistant, api }) {
  const [catalog, setCatalog] = useState(null);
  useEffect(() => {
    let active = true;
    api("/api/autonomy/catalog").then((result) => { if (active) setCatalog(result.engines); }).catch(() => { if (active) setCatalog([]); });
    return () => { active = false; };
  }, [api]);
  if (!catalog) return null;
  const restricted = Boolean(value);
  const engines = value?.engines || [];
  const models = value?.models || {};
  const toggleEngine = (id) => {
    const next = engines.includes(id) ? engines.filter((item) => item !== id) : [...engines, id];
    if (!next.length) return;
    onChange({ engines: next, models });
  };
  const toggleModel = (engine, model, all) => {
    const current = models[engine]?.length ? models[engine] : all;
    const next = current.includes(model) ? current.filter((item) => item !== model) : [...current, model];
    if (!next.length) return;
    const { [engine]: _dropped, ...rest } = models;
    onChange({ engines, models: next.length === all.length ? rest : { ...rest, [engine]: next } });
  };
  return <div className="restriction-fields">
    <label className="checkbox-option"><input type="checkbox" checked={restricted} onChange={(event) => onChange(event.target.checked ? { engines: [assistant], models: {} } : null)} /><span><strong>{tr("Limiter les moteurs et modèles")}</strong><small>{tr("Refusé côté serveur sur toutes les relances, et hérité par les agents qu’il crée")}</small></span></label>
    {restricted && catalog.map((engine) => <div className="restriction-engine" key={engine.id}>
      <label className="checkbox-inline"><input type="checkbox" checked={engines.includes(engine.id)} disabled={engine.id === assistant && engines.includes(engine.id)} onChange={() => toggleEngine(engine.id)}/>{engine.label}</label>
      {engines.includes(engine.id) && engine.models.length > 0 && <div className="restriction-models" role="group" aria-label={tr("Modèles {0} autorisés", engine.label)}>
        {engine.models.map((model) => <label className="checkbox-inline" key={model}><input type="checkbox" checked={!models[engine.id]?.length || models[engine.id].includes(model)} onChange={() => toggleModel(engine.id, model, engine.models)}/>{model}</label>)}
      </div>}
    </div>)}
    {restricted && <p className="form-hint" title={tr("Noyau refuse tout lancement interdit, mais il ne contrôle pas ce que fait un agent dans son propre terminal.")}>{tr("Limite : un agent avec toutes les permissions peut techniquement appeler une autre IA depuis son terminal ou changer de modèle avec /model.")}</p>}
  </div>;
}
