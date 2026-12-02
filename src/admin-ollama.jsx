// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import "./admin-ollama.css";
import { LOCALE, tr } from "./i18n.js";
import { formatBytes } from "./admin-format.js";

// Administration > Ollama : état (et quoi faire), modèles installés, installation d'un modèle, puis réglages avancés (adresse, clé).
// Autonome : charge /api/admin/ollama lui-même ; monté dans le centre d'administration et dans le panneau plein écran.
function ConfirmButton({ label, confirmLabel, onConfirm, disabled, ariaLabel }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" className={`nyadm-danger${armed ? " confirm" : ""}`} aria-label={armed ? confirmLabel : ariaLabel || label} disabled={disabled} onBlur={() => setArmed(false)} onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); onConfirm(); }}>{armed ? confirmLabel : label}</button>;
}

function CopyCommand({ value, label = tr("Copier la commande") }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); } };
  return <div className="nyadm-copy nyol-command"><code>{value}</code><button type="button" className="nyadm-ghost" onClick={copy} aria-label={label}>{done ? tr("Copié") : tr("Copier")}</button></div>;
}

const contextLabel = (value) => (value ? (value >= 1024 ? tr("{0} k jetons", Math.round(value / 1024)) : tr("{0} jetons", value)) : "");
const gigabytes = (value) => tr("{0} Go", new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(value));

function StatusBlock({ data, busy, onRecheck, onEnable }) {
  const { status, config, installation } = data;
  if (status.reachable) {
    return <div className="nyol-state is-ok" role="status">
      <div className="nyol-state-text"><strong>{tr("Ollama est prêt")}</strong><small>{tr("Version {0} · {1}", status.version || "?", config.baseUrl)}</small></div>
      <button type="button" className="nyadm-ghost" disabled={busy} onClick={onRecheck}>{tr("Revérifier")}</button>
      {!data.enabled && <div className="nyol-state-note">
        <p>{tr("Ollama est désactivé pour cette instance : ses modèles ne sont proposés ni à OpenCode ni à la passerelle.")}</p>
        <button type="button" className="nyadm-primary" disabled={busy} onClick={onEnable}>{tr("Activer Ollama")}</button>
      </div>}
    </div>;
  }
  let title;
  let body;
  if (status.reason === "auth") {
    title = tr("Ollama refuse l'accès");
    body = <p>{tr("Vérifie la clé d'accès dans Avancé, en bas de ce panneau.")}</p>;
  } else if (installation?.local) {
    title = tr("Ollama n'est pas installé ou ne répond pas");
    body = installation.installed
      ? <><p>{tr("Ollama est installé sur ce PC mais ne tourne pas. Démarre-le avec cette commande, puis revérifie :")}</p>{installation.start && <CopyCommand value={installation.start} />}</>
      : <><p>{tr("Installe-le avec cette commande dans un terminal du PC qui héberge Noyau (elle demande le mot de passe administrateur), puis revérifie :")}</p>
        {installation.install && <CopyCommand value={installation.install} />}
        <p className="nyol-faint">{tr("Autre système ou installation à la main :")} <a href={installation.download} target="_blank" rel="noreferrer">ollama.com/download</a></p></>;
  } else {
    title = status.reason === "timeout" ? tr("Ollama met trop de temps à répondre") : tr("Ollama ne répond pas");
    body = <p>{tr("Aucune réponse de {0}. Vérifie que le serveur Ollama est démarré, ou corrige l'adresse dans Avancé.", config.baseUrl)}</p>;
  }
  return <div className="nyol-state is-ko" role="status">
    <div className="nyol-state-text"><strong>{title}</strong></div>
    <button type="button" className="nyadm-primary" disabled={busy} onClick={onRecheck}>{busy ? tr("Vérification…") : tr("Revérifier")}</button>
    <div className="nyol-state-note">{body}</div>
  </div>;
}

function HardwareLine({ data }) {
  const { gpu, vram, ramGb, mode } = data;
  if (mode === "gpu" && gpu?.unified) return <p className="nyol-hint">{tr("Puce Apple : environ {0} de mémoire unifiée utilisable. Les modèles qui tiennent dedans sont en tête.", gigabytes(vram))}</p>;
  if (mode === "gpu") return <p className="nyol-hint">{tr("Carte graphique {0} : {1} de VRAM. Les modèles qui tiennent dedans sont en tête.", gpu?.name || { nvidia: "NVIDIA", amd: "AMD", intel: "Intel" }[gpu?.kind] || "", gigabytes(vram))}</p>;
  const why = gpu?.kind === "intel"
    ? tr("Carte Intel détectée : Ollama ne s'en sert pas et tournera sur le processeur, plus lentement.")
    : tr("Aucune carte graphique reconnue : Ollama tournera sur le processeur, plus lentement. Carte NVIDIA : installe son pilote (nvidia-smi). Carte AMD : installe ROCm (rocm-smi).");
  return <p className="nyol-hint">{why} {ramGb ? tr("Repère : {0} de RAM, les modèles marqués « Tient » restent fluides.", gigabytes(ramGb)) : ""}</p>;
}

function SuggestionList({ data, onPick, selected }) {
  const [all, setAll] = useState(false);
  const list = all ? data.suggestions : data.suggestions.slice(0, 3);
  const memory = data.mode === "gpu" ? tr("{0} de VRAM conseillés") : tr("{0} de mémoire conseillés");
  return <div className="nyol-suggestions">
    <ul aria-label={tr("Modèles de code conseillés")}>
      {list.map((model) => <li key={model.name}>
        <button type="button" className={`nyol-suggestion${selected === model.name ? " selected" : ""}`} disabled={model.installed} onClick={() => onPick(model.name)} aria-label={tr("Choisir {0}", model.name)}>
          <span className="nyol-suggestion-name"><strong>{model.name}</strong>
            {model.installed ? <em className="nyadm-chip">{tr("Installé")}</em> : model.fits === true ? <em className="nyadm-chip accent">{tr("Tient")}</em> : model.fits === false ? <em className="nyadm-chip nyol-heavy">{tr("Trop lourd")}</em> : null}
          </span>
          <small>{tr(model.note)}</small>
          <small>{tr("{0} à télécharger", gigabytes(model.size))} · {tr(memory, gigabytes(model.vram))}</small>
        </button>
      </li>)}
    </ul>
    {data.suggestions.length > 3 && <button type="button" className="nyadm-ghost nyol-more" onClick={() => setAll(!all)}>{all ? tr("Moins de modèles") : tr("Voir les {0} modèles", data.suggestions.length)}</button>}
  </div>;
}

function PullRow({ pull, onCancel, onDismiss }) {
  const running = pull.state === "running";
  const label = running ? (pull.percent == null ? tr("Préparation…") : tr("{0} % · {1} sur {2}", pull.percent, formatBytes(pull.completed, LOCALE, tr), formatBytes(pull.total, LOCALE, tr)))
    : pull.state === "done" ? tr("Installé") : pull.state === "cancelled" ? tr("Annulé") : `${tr("Échec")}${pull.error ? ` : ${pull.error}` : ""}`;
  return <div className={`nyol-pull is-${pull.state}`} role="status" aria-label={tr("Téléchargement de {0}", pull.name)}>
    <div className="nyol-pull-head"><strong>{pull.name}</strong><span>{label}</span>
      {running ? <button type="button" className="nyadm-ghost" onClick={() => onCancel(pull.name)}>{tr("Annuler")}</button> : <button type="button" className="nyadm-ghost" onClick={() => onDismiss(pull.name)}>{tr("Masquer")}</button>}
    </div>
    {running && <progress max={100} value={pull.percent ?? undefined} aria-label={tr("Progression")} />}
  </div>;
}

function Advanced({ data, busy, call }) {
  const [url, setUrl] = useState(data.config.custom ? data.config.baseUrl : "");
  const [key, setKey] = useState("");
  useEffect(() => { setUrl(data.config.custom ? data.config.baseUrl : ""); }, [data.config.baseUrl, data.config.custom]);
  const save = async (event) => {
    event.preventDefault();
    const body = { baseUrl: url };
    if (key) body.apiKey = key;
    if (await call("/api/admin/ollama", body, "PUT")) setKey("");
  };
  const open = data.config.custom || data.config.hasKey || data.status.reason === "auth";
  return <details className="nyol-advanced" open={open || undefined}>
    <summary>{tr("Avancé : adresse et clé d'accès")}</summary>
    <form onSubmit={save}>
      <label><span>{tr("Adresse d'Ollama")}</span><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={tr("Sur ce PC par défaut ({0})", "http://127.0.0.1:11434")} /></label>
      <label><span>{tr("Clé d'accès (si ton Ollama est derrière un proxy)")}</span><input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder={data.config.hasKey ? tr("Clé enregistrée, laisser vide pour la garder") : tr("Aucune")} /></label>
      <div className="nyol-actions">
        {data.config.hasKey && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => call("/api/admin/ollama", { apiKey: "" }, "PUT")}>{tr("Retirer la clé")}</button>}
        <button type="submit" className="nyadm-ghost" disabled={busy}>{tr("Enregistrer")}</button>
      </div>
    </form>
  </details>;
}

export function OllamaPanel({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const mounted = useRef(true);
  const load = useCallback(async (refresh = false) => {
    try { const next = await api(`/api/admin/ollama${refresh ? "?refresh=1" : ""}`); if (mounted.current) { setData(next); setError(""); } } catch (failure) { if (mounted.current) setError(failure.message); }
  }, [api]);
  useCachedSync("/api/admin/ollama", (next) => { setData(next); setError(""); });
  useEffect(() => { mounted.current = true; void load(true); return () => { mounted.current = false; }; }, [load]);
  useEffect(() => { const sync = () => { void load(); }; window.addEventListener("noyau:engines-changed", sync); return () => window.removeEventListener("noyau:engines-changed", sync); }, [load]);
  const running = Boolean(data?.pulls?.some((pull) => pull.state === "running"));
  // Progression en direct : relecture chaque seconde tant qu'un téléchargement tourne.
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => { void load(); }, 1000);
    return () => clearInterval(timer);
  }, [running, load]);
  const call = async (path, body, method = "POST") => {
    setBusy(true); setError("");
    try { await api(path, { method, body: JSON.stringify(body) }); await load(true); return true; } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  };
  const recheck = async () => { setBusy(true); await load(true); setBusy(false); };
  const pull = async (event) => {
    event.preventDefault();
    if (name.trim() && await call("/api/admin/ollama/pull", { name: name.trim() })) setName("");
  };

  const ready = Boolean(data?.status?.reachable);
  return <section className="panel nyadm-card nyol" id="admin-ollama" aria-label={tr("Ollama")}>
    <header className="nyadm-head"><div><strong>{tr("Ollama")}</strong><p>{tr("Modèles locaux, utilisables par OpenCode et par la passerelle de modèles.")}</p></div></header>
    {!data && (error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="list" count={3} />)}
    {data?.status && <div className="nyol-body">
      <StatusBlock data={data} busy={busy} onRecheck={recheck} onEnable={async () => { if (await call("/api/admin/engines/ollama", { enabled: true }, "PUT")) window.dispatchEvent(new CustomEvent("noyau:engines-changed", { detail: { from: "ollama" } })); }} />
      {error && <p className="nyadm-error" role="alert">{error}</p>}

      {ready && <section className="nyol-block" aria-labelledby="nyol-models-title">
        <h3 id="nyol-models-title">{tr("Modèles installés")}{data.models.length ? <span className="nyol-count">{data.models.length}</span> : null}</h3>
        {data.modelsError && <p className="nyadm-error" role="alert">{data.modelsError}</p>}
        {!data.models.length && !data.modelsError && <p className="nyol-empty">{tr("Aucun modèle installé pour l'instant. Choisis-en un ci-dessous.")}</p>}
        {data.models.length > 0 && <div className="nyol-models" role="table" aria-label={tr("Modèles installés")}>
          <div className="nyol-model nyol-model-head" role="row"><span role="columnheader">{tr("Modèle")}</span><span role="columnheader">{tr("Taille")}</span><span role="columnheader">{tr("Famille")}</span><span role="columnheader">{tr("Quantification")}</span><span role="columnheader">{tr("Contexte")}</span><span role="columnheader"><span className="nyol-sr">{tr("Actions")}</span></span></div>
          {data.models.map((model) => <div className="nyol-model" role="row" key={model.name}>
            <span role="cell"><strong>{model.name}</strong>{model.parameterSize && <small> {model.parameterSize}</small>}</span>
            <span role="cell">{formatBytes(model.size, LOCALE, tr)}</span>
            <span role="cell">{model.family || "—"}</span>
            <span role="cell">{model.quantization || "—"}</span>
            <span role="cell">{contextLabel(model.contextLength) || "—"}</span>
            <span role="cell"><ConfirmButton label={tr("Supprimer")} ariaLabel={tr("Supprimer {0}", model.name)} confirmLabel={tr("Confirmer la suppression")} disabled={busy} onConfirm={() => call("/api/admin/ollama/remove", { name: model.name })} /></span>
          </div>)}
        </div>}
      </section>}

      {ready && <section className="nyol-block" aria-labelledby="nyol-install-title">
        <h3 id="nyol-install-title">{tr("Installer un modèle")}</h3>
        <HardwareLine data={data} />
        <form className="nyol-install" onSubmit={pull}>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={tr("Nom du modèle, ex. qwen2.5-coder:7b")} aria-label={tr("Nom du modèle")} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button type="submit" className="nyadm-primary" disabled={busy || !name.trim()}>{tr("Télécharger")}</button>
        </form>
        <SuggestionList data={data} selected={name.trim()} onPick={setName} />
        <div className="nyol-command-block"><small>{tr("Commande équivalente, à lancer dans un terminal :")}</small><CopyCommand value={`${data.pullPrefix || "ollama pull"} ${name.trim() || tr("<modèle>")}`} /></div>
        {data.pulls.map((item) => <PullRow key={item.name} pull={item} onCancel={(model) => call("/api/admin/ollama/pull/cancel", { name: model })} onDismiss={(model) => call("/api/admin/ollama/pull/dismiss", { name: model })} />)}
      </section>}

      <Advanced data={data} busy={busy} call={call} />
    </div>}
  </section>;
}

export default OllamaPanel;
