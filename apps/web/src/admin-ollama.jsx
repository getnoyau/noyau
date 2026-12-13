// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import "./admin-ollama.css";
import { LOCALE, tr } from "./i18n.js";
import { formatBytes } from "./admin-format.js";
import { keepsStoredKey } from "../../../packages/shared/stored-key.js";

// Administration > Ollama: status (and what to do), installed models, model install, then advanced settings (address, key).
// Self-contained: loads /api/admin/ollama itself; mounted in the admin center and in the full-screen panel.
function ConfirmButton({ label, confirmLabel, onConfirm, disabled, ariaLabel }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" className={`nyadm-danger${armed ? " confirm" : ""}`} aria-label={armed ? confirmLabel : ariaLabel || label} disabled={disabled} onBlur={() => setArmed(false)} onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); onConfirm(); }}>{armed ? confirmLabel : label}</button>;
}

function CopyCommand({ value, label = tr("common.copyCommand") }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); } };
  return <div className="nyadm-copy nyol-command"><code>{value}</code><button type="button" className="nyadm-ghost" onClick={copy} aria-label={label}>{done ? tr("common.copied") : tr("common.copy")}</button></div>;
}

const contextLabel = (value) => (value ? (value >= 1024 ? tr("admin.kTokens", Math.round(value / 1024)) : tr("admin.tokensTranslatedUnit", value)) : "");
const gigabytes = (value) => tr("common.gb", new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(value));

function StatusBlock({ data, busy, onRecheck, onEnable, onStart }) {
  const { status, config, installation } = data;
  if (status.reachable) {
    return <div className="nyol-state is-ok" role="status">
      <div className="nyol-state-text"><strong>{tr("admin.ollamaReady")}</strong><small>{tr("admin.version2", status.version || "?", config.baseUrl)}</small></div>
      <button type="button" className="nyadm-ghost" disabled={busy} onClick={onRecheck}>{tr("common.checkAgain")}</button>
      {!data.enabled && <div className="nyol-state-note">
        <p>{tr("admin.ollamaTurnedOffInstanceModels")}</p>
        <button type="button" className="nyadm-primary" disabled={busy} onClick={onEnable}>{tr("admin.turnOllama")}</button>
      </div>}
    </div>;
  }
  let title;
  let body;
  if (status.reason === "auth") {
    title = tr("admin.ollamaRefusesAccess");
    body = <p>{tr("admin.checkAccessKeyUnderAdvanced")}</p>;
  } else if (installation?.local) {
    title = tr("admin.ollamaIsntInstalledIsntResponding");
    // Buttons first; the equivalent command stays folded for experts.
    body = installation.installed
      ? <><p>{tr("admin.ollamaInstalledNotRunning")}</p>
        <div className="nyol-state-actions"><button type="button" className="nyadm-primary" disabled={busy} onClick={onStart}>{tr("admin.startOllama")}</button></div>
        {installation.start && <details className="nyol-manual"><summary>{tr("setup.installManually")}</summary><CopyCommand value={installation.start} /></details>}</>
      : <><p>{tr("admin.ollamaDownloadIntro")}</p>
        <div className="nyol-state-actions"><a className="nyadm-primary nyol-download" href={installation.download} target="_blank" rel="noreferrer">{tr("admin.downloadOllama")}</a></div>
        {installation.install && <details className="nyol-manual"><summary>{tr("setup.installManually")}</summary><CopyCommand value={installation.install} /></details>}</>;
  } else {
    title = status.reason === "timeout" ? tr("admin.ollamaTakingTooLongRespond") : tr("admin.ollamaIsntResponding");
    body = <p>{tr("admin.noResponseCheckOllamaServer", config.baseUrl)}</p>;
  }
  return <div className="nyol-state is-ko" role="status">
    <div className="nyol-state-text"><strong>{title}</strong></div>
    <button type="button" className="nyadm-primary" disabled={busy} onClick={onRecheck}>{busy ? tr("common.verifying") : tr("common.checkAgain")}</button>
    <div className="nyol-state-note">{body}</div>
  </div>;
}

function HardwareLine({ data }) {
  const { gpu, vram, ramGb, mode } = data;
  if (mode === "gpu" && gpu?.unified) return <p className="nyol-hint">{tr("admin.appleChipAboutUsableUnified", gigabytes(vram))}</p>;
  if (mode === "gpu") return <p className="nyol-hint">{tr("admin.graphicsCardVramModelsFit", gpu?.name || { nvidia: "NVIDIA", amd: "AMD", intel: "Intel" }[gpu?.kind] || "", gigabytes(vram))}</p>;
  const why = gpu?.kind === "intel"
    ? tr("admin.intelGraphicsDetectedOllamaDoesnt")
    : tr("admin.noGraphicsCardRecognizedOllama");
  return <p className="nyol-hint">{why} {ramGb ? tr("admin.referenceRamModelsMarkedFits", gigabytes(ramGb)) : ""}</p>;
}

function SuggestionList({ data, onPick, selected }) {
  const [all, setAll] = useState(false);
  const list = all ? data.suggestions : data.suggestions.slice(0, 3);
  const memory = data.mode === "gpu" ? tr("admin.vramRecommended") : tr("admin.memoryRecommended");
  return <div className="nyol-suggestions">
    <ul aria-label={tr("admin.recommendedCodingModels")}>
      {list.map((model) => <li key={model.name}>
        <button type="button" className={`nyol-suggestion${selected === model.name ? " selected" : ""}`} disabled={model.installed} onClick={() => onPick(model.name)} aria-label={tr("admin.choose", model.name)}>
          <span className="nyol-suggestion-name"><strong>{model.name}</strong>
            {model.installed ? <em className="nyadm-chip">{tr("common.installed")}</em> : model.fits === true ? <em className="nyadm-chip accent">{tr("admin.fits")}</em> : model.fits === false ? <em className="nyadm-chip nyol-heavy">{tr("admin.tooHeavy")}</em> : null}
          </span>
          <small>{tr(model.note)}</small>
          <small>{tr("admin.download", gigabytes(model.size))} · {tr(memory, gigabytes(model.vram))}</small>
        </button>
      </li>)}
    </ul>
    {data.suggestions.length > 3 && <button type="button" className="nyadm-ghost nyol-more" onClick={() => setAll(!all)}>{all ? tr("admin.fewerModels") : tr("admin.seeAllModels", data.suggestions.length)}</button>}
  </div>;
}

function PullRow({ pull, onCancel, onDismiss }) {
  const running = pull.state === "running";
  const label = running ? (pull.percent == null ? tr("common.preparing") : tr("admin.of", pull.percent, formatBytes(pull.completed, LOCALE, tr), formatBytes(pull.total, LOCALE, tr)))
    : pull.state === "done" ? tr("common.installed") : pull.state === "cancelled" ? tr("admin.canceled") : `${tr("admin.failed")}${pull.error ? ` : ${pull.error}` : ""}`;
  return <div className={`nyol-pull is-${pull.state}`} role="status" aria-label={tr("admin.downloading", pull.name)}>
    <div className="nyol-pull-head"><strong>{pull.name}</strong><span>{label}</span>
      {running ? <button type="button" className="nyadm-ghost" onClick={() => onCancel(pull.name)}>{tr("common.cancel")}</button> : <button type="button" className="nyadm-ghost" onClick={() => onDismiss(pull.name)}>{tr("common.hide")}</button>}
    </div>
    {running && <progress max={100} value={pull.percent ?? undefined} aria-label={tr("admin.progressProgression")} />}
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
  const keyKept = keepsStoredKey(data.config.baseUrl, url.trim() || (data.config.custom ? "" : data.config.baseUrl));
  const open = data.config.custom || data.config.hasKey || data.status.reason === "auth";
  return <details className="nyol-advanced" open={open || undefined}>
    <summary>{tr("admin.advancedAddressAccessKey")}</summary>
    <form onSubmit={save}>
      <label><span>{tr("admin.ollamaAddress")}</span><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={tr("admin.computerDefault", "http://127.0.0.1:11434")} /></label>
      <label><span>{tr("admin.accessKeyIfOllamaBehind")}</span><input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder={data.config.hasKey ? (keyKept ? tr("admin.keySavedLeaveEmptyKeep") : tr("common.keyAgainNewAddress")) : tr("admin.noneFeminine")} /></label>
      <div className="nyol-actions">
        {data.config.hasKey && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => call("/api/admin/ollama", { apiKey: "" }, "PUT")}>{tr("admin.removeKey")}</button>}
        <button type="submit" className="nyadm-ghost" disabled={busy}>{tr("common.save")}</button>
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
  // Live progress: re-read every second while a download is running.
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
  return <section className="panel nyadm-card nyol" id="admin-ollama" aria-label={tr("admin.ollama")}>
    <header className="nyadm-head"><div><strong>{tr("admin.ollama")}</strong><p>{tr("admin.localModelsUsableOpencodeModel")}</p></div></header>
    {!data && (error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="list" count={3} />)}
    {data?.status && <div className="nyol-body">
      <StatusBlock data={data} busy={busy} onRecheck={recheck} onStart={() => call("/api/admin/ollama/start", {})} onEnable={async () => { if (await call("/api/admin/engines/ollama", { enabled: true }, "PUT")) window.dispatchEvent(new CustomEvent("noyau:engines-changed", { detail: { from: "ollama" } })); }} />
      {error && <p className="nyadm-error" role="alert">{error}</p>}

      {ready && <section className="nyol-block" aria-labelledby="nyol-models-title">
        <h3 id="nyol-models-title">{tr("admin.installedModels")}{data.models.length ? <span className="nyol-count">{data.models.length}</span> : null}</h3>
        {data.modelsError && <p className="nyadm-error" role="alert">{data.modelsError}</p>}
        {!data.models.length && !data.modelsError && <p className="nyol-empty">{tr("admin.noModelInstalledYetPick")}</p>}
        {data.models.length > 0 && <div className="nyol-models" role="table" aria-label={tr("admin.installedModels")}>
          <div className="nyol-model nyol-model-head" role="row"><span role="columnheader">{tr("common.model")}</span><span role="columnheader">{tr("common.size")}</span><span role="columnheader">{tr("admin.family")}</span><span role="columnheader">{tr("admin.quantization")}</span><span role="columnheader">{tr("common.context")}</span><span role="columnheader"><span className="nyol-sr">{tr("common.actions")}</span></span></div>
          {data.models.map((model) => <div className="nyol-model" role="row" key={model.name}>
            <span role="cell"><strong>{model.name}</strong>{model.parameterSize && <small> {model.parameterSize}</small>}</span>
            <span role="cell">{formatBytes(model.size, LOCALE, tr)}</span>
            <span role="cell">{model.family || "—"}</span>
            <span role="cell">{model.quantization || "—"}</span>
            <span role="cell">{contextLabel(model.contextLength) || "—"}</span>
            <span role="cell"><ConfirmButton label={tr("common.delete")} ariaLabel={tr("common.delete2", model.name)} confirmLabel={tr("common.confirmDeletion")} disabled={busy} onConfirm={() => call("/api/admin/ollama/remove", { name: model.name })} /></span>
          </div>)}
        </div>}
      </section>}

      {ready && <section className="nyol-block" aria-labelledby="nyol-install-title">
        <h3 id="nyol-install-title">{tr("admin.installModel")}</h3>
        <HardwareLine data={data} />
        <form className="nyol-install" onSubmit={pull}>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={tr("admin.modelNameEGQwen2")} aria-label={tr("admin.modelName")} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button type="submit" className="nyadm-primary" disabled={busy || !name.trim()}>{tr("common.download")}</button>
        </form>
        <SuggestionList data={data} selected={name.trim()} onPick={setName} />

        {data.pulls.map((item) => <PullRow key={item.name} pull={item} onCancel={(model) => call("/api/admin/ollama/pull/cancel", { name: model })} onDismiss={(model) => call("/api/admin/ollama/pull/dismiss", { name: model })} />)}
      </section>}

      <Advanced data={data} busy={busy} call={call} />
    </div>}
  </section>;
}

export default OllamaPanel;
