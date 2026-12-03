// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { LOCALE, tr, trCount, trPlural } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { ModuleTracker } from "../module-tracker.jsx";
import { normalizeProjectLayout, tabShown, tabModuleId, setTabShown } from "../../shared/project-layout.js";
import { projectStats, groupProjectModules } from "../../shared/project-modules.js";
import { ModuleTabToggle, ProjectLayoutEditor } from "../project-layout-editor.jsx";
import { ProjectTeams, ProjectChat, TeamLaunchDialog } from "../project-chat.jsx";
import { ThreadMenu } from "../threads/thread-menu.jsx";
import { RemoteAccessDialog } from "../remote-access.jsx";
import { AgentIcon, LazyViewLoading, ProjectFilesSection, ProjectIcon, ShareDialog, activeProfileId, api, assistantMeta, cachedView, confirmAction, profileCacheKey, renderTeamGroups, storeView } from "../main.jsx";

const ChannelChat = React.lazy(() => import("../channel-chat.jsx"));

const ProjectTracking = React.lazy(() => import("../project-tracking.jsx"));

const VaultView = React.lazy(() => import("../vault-view.jsx"));

function euro(value) {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value) || 0);
}

// Action labels come from module manifests: the icon only hints at what they do, the label stays in the tooltip.
function moduleActionIcon(label) {
  const text = String(label || "").toLocaleLowerCase("fr");
  if (/kill|arr[eê]t|\boff\b|rejeter|stop/.test(text)) return "stop";
  if (/build|t[eé]l[eé]charg|import|export/.test(text)) return "download";
  if (/journal|log|cron|terminal|test/.test(text)) return "terminal";
  if (/red[eé]marr|recharg|synchron|actualis|rafra[iî]ch|v[eé]rifi|valider|audit|[eé]valuer/.test(text)) return "refresh";
  if (/aper[cç]u|statut|[eé]tat|vue d|sant[eé]|rapport|file|liste|voir/.test(text)) return "eye";
  if (/mode|mix|on\/off|maintenance|\bon\b/.test(text)) return "settings";
  if (/lancer|jouer|proposer|approuver|suivant|scraper|pr[eé]parer/.test(text)) return "arrowUp";
  return "task";
}

function ModuleSchedule({ moduleId, schedule, onSave }) {
  const [time, setTime] = useState(schedule.time);
  const [saving, setSaving] = useState(false);
  useEffect(() => setTime(schedule.time), [schedule.time]);
  async function save() {
    setSaving(true);
    try {
      await onSave(moduleId, schedule.id, time);
    } finally {
      setSaving(false);
    }
  }
  const nextRun = schedule.nextRun?.match(/\d{4}-\d{2}-\d{2} (\d{2}:\d{2})/)?.[1];
  return <label className="module-schedule"><span><strong>{schedule.label}</strong><small>{schedule.active ? `Prochain ${nextRun || time}` : tr("Timer arrêté")}</small></span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /><button onClick={save} disabled={saving || time === schedule.time}>{saving ? "…" : "OK"}</button></label>;
}

// Tableau lecture seule fourni par le module (cartes, images locales, liens https).
function ModuleBoard({ module }) {
  const board = module.board;
  if (!board) return null;
  if (board.availability !== "ready") return <small className="module-run">{board.availability === "waiting" ? tr("Tableau pas encore généré — lancer l'action du module.") : tr("Tableau illisible.")}</small>;
  const media = (image) => `/api/modules/${encodeURIComponent(module.id)}/board/media/${encodeURIComponent(image.file)}${image.version ? `?v=${encodeURIComponent(image.version)}` : ""}`;
  return (
    <div className="module-board">
      {(board.title || board.summary) && <header>{board.title && <strong>{board.title}</strong>}{board.summary && <small>{board.summary}</small>}</header>}
      {board.sections.map((section, index) => (
        <section key={`${section.title}-${index}`}>
          {section.title && <h4>{section.title}</h4>}
          {section.note && <p className="module-board-note">{section.note}</p>}
          {section.rows.length > 0 && (
            <table><tbody>{section.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>
          )}
          {section.cards.map((card, cardIndex) => (
            <article key={`${card.title}-${cardIndex}`} className={`module-board-card ${card.tone}`}>
              <div className="module-board-head"><strong>{card.title}{card.subtitle && <small>{card.subtitle}</small>}</strong>{card.badge && <span>{card.badge}</span>}</div>
              {card.lines.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}
              {card.images.length > 0 && (
                <div className="module-board-images">
                  {card.images.map((image) => (
                    <figure key={image.file} className={image.size}>
                      <a href={media(image)} target="_blank" rel="noreferrer"><img src={media(image)} alt={image.label || card.title} loading="lazy" /></a>
                      {image.label && <figcaption>{image.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {card.links.length > 0 && <div className="module-board-links">{card.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}</div>}
            </article>
          ))}
        </section>
      ))}
      {board.generatedAt && <small className="module-run">{tr("Mis à jour")}{" "}{new Date(board.generatedAt).toLocaleString(LOCALE)}</small>}
    </div>
  );
}

function ModuleKnowledge({ module, onConfigured }) {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState([]);
  const [items, setItems] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [pages, setPages] = useState([]);
  const [selectedRoot, setSelectedRoot] = useState("");
  const [showConfig, setShowConfig] = useState(false);

  const notion = module.knowledge?.provider === "notion";
  const configured = module.knowledge?.status?.configured;

  const loadPages = useCallback(async () => {
    if (!notion) return;
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/pages`);
      setPages(result.pages || []);
      if (module.knowledge?.status?.rootPageId) {
        setSelectedRoot(module.knowledge.status.rootPageId);
      }
    } catch { /* ignore */ }
  }, [module.id, notion, module.knowledge?.status?.rootPageId]);

  useEffect(() => {
    if (open && notion && configured) {
      loadPages();
    }
  }, [open, notion, configured, loadPages]);

  async function load(folder = null, nextStack = stack) {
    setBusy(true);
    setError("");
    try {
      const query = folder?.id ? `?folderId=${encodeURIComponent(folder.id)}` : "";
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge${query}`);
      setItems(result.items || []);
      setStack(nextStack);
      setPreview(null);
      setOpen(true);
      if (notion) loadPages();
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function openItem(item) {
    if (item.kind === "folder") return load(item, [...stack, item]);
    if (!item.readable) return window.open(item.url, "_blank", "noopener,noreferrer");
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/content?itemId=${encodeURIComponent(item.id)}&kind=${encodeURIComponent(item.kind)}`);
      setPreview({ ...item, content: result.content || "", truncated: result.truncated });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function configureNotion(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = {};
      if (token.trim()) body.token = token.trim();
      if (selectedRoot) body.rootPageId = selectedRoot;
      if (pageUrl.trim()) body.pageUrl = pageUrl.trim();
      await api(`/api/modules/${encodeURIComponent(module.id)}/knowledge/config`, { method: "PATCH", body: JSON.stringify(body) });
      setToken("");
      setPageUrl("");
      setShowConfig(false);
      await onConfigured?.();
      await load(null, []);
    } catch (reason) {
      setError(reason.message);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  if (!module.knowledge) return null;
  const rootLabel = module.knowledge.status?.rootPageName
    ? `Racine : ${module.knowledge.status.rootPageName}`
    : module.knowledge.status?.rootPageId
      ? tr("Page racine connectée")
      : configured
        ? tr("Toutes les pages")
        : null;

  return <>
    <button className="primary" onClick={() => open ? setOpen(false) : (notion && !configured ? (setOpen(true), setShowConfig(true)) : load())}>
      {open ? tr("Fermer contenu") : module.knowledge.label}
    </button>
    {open && <section className="module-knowledge">
      {notion && (showConfig || !configured) && <form className="module-knowledge-config" onSubmit={configureNotion}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>{configured ? tr("Réglages Notion & Page racine") : tr("Connecter Notion")}</strong>
          {configured && <button type="button" className="ghost" onClick={() => setShowConfig(false)}>{tr("Fermer")}</button>}
        </div>
        {!configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("Token Notion ntn_…")} autoComplete="off" required />}
        {pages.length > 0 && (
          <label style={{ display: "grid", gap: "4px" }}>
            <span style={{ fontSize: "10px", color: "var(--c-a0aca3)" }}>{tr("Choisir la page racine :")}</span>
            <select value={selectedRoot} onChange={(event) => setSelectedRoot(event.target.value)}>
              <option value="all">{tr("Toutes les pages partagées (")}{pages.length})</option>
              {pages.map((page) => (
                <option value={page.id} key={page.id}>{page.name}</option>
              ))}
            </select>
          </label>
        )}
        <input value={pageUrl} onChange={(event) => setPageUrl(event.target.value)} placeholder={tr("Ou coller URL de page Notion…")} />
        {configured && <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={tr("Nouveau token Notion (optionnel)…")} autoComplete="off" />}
        <button className="primary" disabled={busy}>{busy ? tr("Enregistrement…") : tr("Enregistrer et appliquer")}</button>
      </form>}

      {(!notion || configured) && !showConfig && <>
        <header>
          <button disabled={!stack.length || busy} onClick={() => { const next = stack.slice(0, -1); load(next.at(-1) || null, next); }}>←</button>
          <strong title={stack.at(-1)?.name || rootLabel || (notion ? tr("Pages Notion") : tr("Google Drive"))}>
            {stack.at(-1)?.name || (notion ? (rootLabel || tr("Pages Notion")) : (rootLabel || tr("Google Drive")))}
          </strong>
          <div style={{ display: "flex", gap: "4px", marginLeft: "auto" }}>
            {notion && <button type="button" onClick={() => (loadPages(), setShowConfig(true))} title={tr("Changer la page racine ou le token")} aria-label={tr("Réglages")}><AppIcon name="settings" size={16}/></button>}
            <button onClick={() => load(stack.at(-1) || null, stack)} disabled={busy} aria-label={tr("Rafraîchir")}>↻</button>
          </div>
        </header>
        {!preview ? (
          <div className="module-knowledge-list">
            {items.map((item) => (
              <button key={item.id} onClick={() => openItem(item)}>
                <i>{item.kind === "folder" ? "▸" : item.kind === "page" ? "N" : "·"}</i>
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.kind === "folder" ? "dossier / sous-pages" : "page"}{item.modified ? ` · ${item.modified.slice(0, 10)}` : ""}</small>
                </span>
                <b>{item.kind === "folder" ? "›" : "↗"}</b>
              </button>
            ))}
            {!items.length && !busy && <span>{tr("Aucun contenu visible.")}</span>}
          </div>
        ) : (
          <div className="module-knowledge-preview">
            <header><strong>{preview.name}</strong><a href={preview.url} target="_blank" rel="noreferrer">{tr("Ouvrir ↗")}</a></header>
            <pre>{preview.content.slice(0, 30_000)}</pre>
            {preview.truncated && <small>{tr("Page tronquée par Notion.")}</small>}
            <button onClick={() => setPreview(null)}>{tr("← Liste")}</button>
          </div>
        )}
      </>}
      {busy && <small className="module-knowledge-loading">{tr("Chargement…")}</small>}
      {error && <small className="module-knowledge-error">{error}</small>}
    </section>}
  </>;
}

function formatFileSize(bytes) {
  if (!bytes || Number.isNaN(bytes)) return "";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function ModuleDeviceBuild({ module, onBuild, onRefreshBuilds }) {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const deviceBuild = module.deviceBuild;
  if (!deviceBuild) return null;
  const platforms = deviceBuild.platforms || (deviceBuild.platform ? [deviceBuild.platform] : ["android", "ios"]);
  const hasAndroid = platforms.includes("android");
  const hasIos = platforms.includes("ios");
  const run = deviceBuild.run;
  const isRunning = run && ["queued", "building", "installing"].includes(run.state);

  useEffect(() => {
    if (!isRunning || (!run?.startedAt && !run?.requestedAt)) return;
    const start = new Date(run.startedAt || run.requestedAt).getTime();
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [isRunning, run?.startedAt, run?.requestedAt]);

  const formatElapsed = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  };

  async function startBuild(platform) {
    if (busy || isRunning) return;
    const label = platform === "ios" ? "IPA (iOS)" : "APK (Android)";
    const executor = platform === "android" && deviceBuild.capabilities?.localAndroid ? "sur machine Noyau" : tr("par agent disponible");
    if (!await noyauConfirm(tr("Lancer production build {0} {1} ?", label, executor))) return;
    setBusy(platform);
    try {
      await onBuild?.(module.id, platform);
    } finally {
      setBusy(false);
    }
  }

  async function refreshLatest() {
    if (busy) return;
    setBusy("refresh");
    try {
      const res = await onRefreshBuilds?.(module.id);
      if (res?.imported) {
        noyauAlert(tr("Nouveau build importé : {0}", res.imported));
      } else {
        noyauAlert(tr("Builds synchronisés."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function openBuild(build, install = false) {
    if (busy) return;
    setBusy(`${install ? "install" : "download"}:${build.id}`);
    try {
      const access = await api(`/api/modules/${encodeURIComponent(module.id)}/builds/${encodeURIComponent(build.id)}/access`, { method: "POST" });
      const target = install ? access.installUrl : access.downloadUrl;
      if (!target) throw new Error(install ? tr("Installation OTA indisponible.") : tr("Téléchargement indisponible."));
      window.location.assign(target);
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy(false);
    }
  }

  const statusClass = run?.state === "installed" ? "installed" : run?.state === "error" ? "error" : isRunning ? "running" : "";

  return (
    <section className="module-device-build">
      <div className="module-device-build-head">
        <strong>{tr("Builds & Appareils")}</strong>
        <div className="module-device-build-actions">
          <button
            className="ghost"
            onClick={refreshLatest}
            disabled={!!busy || isRunning}
            title={tr("Rechercher et synchroniser les derniers builds du projet")}
          >
            {busy === "refresh" ? "…" : tr("Rafraîchir")}
          </button>
          {hasAndroid && (
            <button
              className="primary"
              onClick={() => startBuild("android")}
              disabled={!!busy || isRunning}
              title={tr("Compiler APK sur machine Noyau puis tenter installation ADB")}
            >
              {isRunning && run?.platform === "android" ? tr("APK en cours… ({0})", formatElapsed(elapsed)) : busy === "android" ? tr("Lancement…") : tr("Construire APK")}
            </button>
          )}
          {hasIos && (
            <button
              className={hasAndroid ? "secondary" : "primary"}
              onClick={() => startBuild("ios")}
              disabled={!!busy || isRunning}
              title={tr("Produire IPA via Mac/Xcode ou agent disponible")}
            >
              {isRunning && run?.platform === "ios" ? tr("IPA en cours… ({0})", formatElapsed(elapsed)) : busy === "ios" ? tr("Lancement…") : tr("Construire IPA")}
            </button>
          )}
        </div>
      </div>
      {run && (
        <div className={`module-device-build-status ${statusClass}`}>
          {isRunning && <span className="module-build-spinner" />}
          <span>
            {run.state === "installed" && tr("✓ APK installée sur {0}{1}", run.device?.serial || "l'appareil", run.output ? ` · ${run.output}` : "")}
            {run.state === "download-ready" && tr("{0} prête · {1}", run.platform === "ios" ? "IPA" : "APK", run.output || "")}
            {run.state === "installation-requested" && tr("IPA prête · {0}", run.output || tr("Demande transmise à l'agent."))}
            {run.state === "building" && tr("Production en cours ({0} · {1}) · {2}", run.platform === "ios" ? "IPA iOS" : "APK Android", run.agent?.name || "agent", run.output || "")}
            {run.state === "queued" && tr("En attente ({0} · {1})…", run.platform === "ios" ? "IPA" : "APK", run.agent?.name || "agent")}
            {run.state === "installing" && tr("Installation en cours sur l'appareil…")}
            {run.state === "error" && tr("Erreur build: {0}", run.output || tr("échec"))}
          </span>
          {isRunning && <span className="module-build-timer">{formatElapsed(elapsed)}</span>}
        </div>
      )}
      {(deviceBuild.builds || []).length > 0 && (
        <div className="module-build-list">
          {deviceBuild.builds.map((build) => (
            <div className="module-build-item" key={build.id}>
              <div>
                <div className="module-build-name" title={build.name}>{build.name}</div>
                <div className="module-build-meta">
                  <span className={`module-build-platform ${build.platform === "ios" ? "ios" : "android"}`}>
                    {build.platform === "ios" ? "iOS · IPA" : tr("Android · APK")}
                  </span>
                  {build.version && <span className="module-build-tag">{build.version}</span>}
                  {build.commit && <span className="module-build-commit">#{build.commit}</span>}
                  <small>{formatFileSize(build.size)}</small>
                  <small>· {new Date(build.createdAt).toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small>
                </div>
              </div>
              <div className="module-build-buttons">
                {build.platform === "ios" && deviceBuild.capabilities?.iosOta && (
                  <button onClick={() => openBuild(build, true)} disabled={!!busy}>{tr("Installer IPA")}</button>
                )}
                <button onClick={() => openBuild(build, false)} disabled={!!busy}>
                  {tr("Télécharger")}{" "}{build.platform === "ios" ? "IPA" : "APK"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const LONG_ACTION_COUNTS = { warmup: "bonjour", promo: "promo", skipped: tr("ignorés"), failed: tr("échecs") };

function waitLabel(nextAt) {
  const seconds = Math.max(0, Math.round((new Date(nextAt).getTime() - Date.now()) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s` : `${seconds} s`;
}

function ModuleLongAction({ module, action, onAction }) {
  const storageKey = `noyau.moduleInput.${module.id}.${action.id}`;
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(storageKey) || String(action.input?.default ?? ""); } catch { return String(action.input?.default ?? ""); }
  });
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const run = action.run;
  const progress = run?.progress;
  const active = run?.state === "running" || run?.state === "stopping";
  useEffect(() => {
    if (!progress?.nextAt) return undefined;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [progress?.nextAt]);
  async function send(body, confirmText) {
    if (confirmText && !await noyauConfirm(confirmText)) return;
    setBusy(true);
    try { await onAction(module.id, action.id, body); } finally { setBusy(false); }
  }
  function start() {
    const count = Number(value);
    if (action.input) {
      if (!Number.isInteger(count) || count < action.input.min || count > action.input.max) return noyauAlert(tr("{0} : entre {1} et {2}.", action.input.label, action.input.min, action.input.max));
      try { localStorage.setItem(storageKey, String(count)); } catch { /* préférence locale seulement */ }
    }
    const question = action.input ? `${action.confirm || `${action.label} ?`}\n${action.input.label} : ${count}` : action.confirm;
    send(action.input ? { input: count } : {}, question);
  }
  const total = progress?.total || 0;
  const done = progress?.done || 0;
  const status = !run ? "" : run.state === "running"
    ? progress?.phase === "pause" && progress.nextAt ? `${done}/${total} faits · prochain dans ${waitLabel(progress.nextAt)}`
      : progress?.current ? `Groupe ${Math.min(done + 1, total)}/${total} · ${progress.current}${progress.phase ? ` · ${progress.phase}` : ""}`
        : tr("Démarrage… {0}/{1}", done, total)
    : run.state === "stopping" ? tr("Arrêt en cours (fin du groupe actuel)… {0}/{1}", done, total)
      : run.state === "stopped" ? tr("Arrêté à {0}/{1}", done, total)
        : run.state === "success" ? tr("Terminé · {0}/{1}", done, total)
          : tr("Erreur à {0}/{1}{2}", done, total, run.output ? ` · ${run.output}` : "");
  const counts = Object.entries(progress?.counts || {}).filter(([, count]) => count > 0).map(([key, count]) => `${LONG_ACTION_COUNTS[key] || key} ${count}`).join(" · ");
  return (
    <div className="module-long">
      <div className="module-long-row">
        {!active && action.input && (
          <label>
            <span>{action.input.label}</span>
            <input type="number" inputMode="numeric" min={action.input.min} max={action.input.max} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} />
          </label>
        )}
        {!active && <button className={action.tone} onClick={start} disabled={busy}>{action.label}</button>}
        {!active && run?.resumable && <button onClick={() => send({ resume: true }, `Reprendre à ${done}/${total} ?`)} disabled={busy}>{tr("Reprendre (")}{done}/{total})</button>}
        {active && <button className="danger" onClick={() => send({ stop: true }, "Arrêter ? Le groupe en cours est terminé avant l'arrêt.")} disabled={busy || run.state === "stopping"}>{run.state === "stopping" ? tr("Arrêt…") : tr("Stop")}</button>}
      </div>
      {run && total > 0 && <div className={`module-long-bar ${run.state}`}><i style={{ width: `${Math.round((done / total) * 100)}%` }} /></div>}
      {status && <small className={`module-run ${run.state === "success" ? "success" : run.state === "error" ? "error" : ""}`}>{action.label} · {status}{counts ? ` · ${counts}` : ""}</small>}
    </div>
  );
}

const PLANNING_KIND = { publication: tr("Publication"), preparation: tr("Préparation"), queue: tr("File") };

function planningDayLabel(date) {
  const start = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const offset = Math.round((start(date) - start(new Date())) / 86_400_000);
  const name = date.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "short" });
  return offset === 0 ? `Aujourd'hui · ${name}` : offset === -1 ? `Hier · ${name}` : offset === 1 ? `Demain · ${name}` : name;
}

const PLANNING_RESULT = { ok: "✓ fait", failed: tr("✗ échec"), running: tr("en cours") };

function ProjectPlanning({ project, nested = false }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const load = () => api(`/api/projects/${encodeURIComponent(project.id)}/planning?days=3`)
      .then((next) => { if (!cancelled) { setData(next); setError(""); } })
      .catch((reason) => { if (!cancelled) setError(reason.message); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, project.id]);
  const [boostBusy, setBoostBusy] = useState("");
  async function toggleBoost(boost) {
    const date = boost.boostKey ? boost.boostKey.slice(0, 10) : null;
    const when = date ? ` le ${new Date(boost.at).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "";
    if (!boost.enabled && !await noyauConfirm(tr("Activer le boost payé pour « {0} »{1} ?", boost.label, when), { confirmLabel: tr("Activer") })) return;
    setBoostBusy(boost.boostKey || boost.entryId);
    try {
      setData(await api(`/api/projects/${encodeURIComponent(project.id)}/planning/boost`, { method: "PATCH", body: JSON.stringify({ moduleId: boost.moduleId, entryId: boost.entryId, enabled: !boost.enabled, date }) }));
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBoostBusy("");
    }
  }
  const items = data?.items || [];
  const unscheduled = data?.unscheduled || [];
  const boosts = data?.boosts || [];
  const days = [];
  for (const item of items) {
    const key = planningDayLabel(new Date(item.at));
    if (days[days.length - 1]?.key !== key) days.push({ key, items: [] });
    days[days.length - 1].items.push(item);
  }
  const upcoming = items.filter((item) => !item.past && item.kind !== "preparation").length;
  const done = items.filter((item) => item.past && item.kind !== "preparation").length;
  const time = (value) => new Date(value).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const nowIndex = (list) => list.findIndex((item) => !item.past);
  return (
    <details className={`project-modules project-planning ${nested ? "nested" : ""}`} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span>{nested ? tr("Publications") : tr("Planning publications")}</span><small>{data ? trCount(done, "{1} à venir · 3 jours · {0} passée (24 h)", "{1} à venir · 3 jours · {0} passées (24 h)", upcoming) : tr("24 h passées · 3 jours à venir")}</small><b>›</b></summary>
      <div className="planning-body">
        {error && <p className="planning-empty">{error}</p>}
        {!data && !error && <p className="planning-empty">{tr("Chargement…")}</p>}
        {data && !items.length && !unscheduled.length && <p className="planning-empty">{tr("Aucune publication.")}</p>}
        {boosts.length > 0 && (
          <section className="planning-boosts">
            <h4>{tr("Boosts payés · global")}</h4>
            {boosts.map((boost) => (
              <div className="planning-boost" key={`${boost.moduleId}-${boost.entryId}`} style={{ "--module-accent": boost.accent }}>
                <span><strong>{boost.label}</strong><small>{boost.at ? tr("créneau {0} · ", boost.at) : ""}{boost.keys.join(" + ")}</small></span>
                <button className={`module-toggle ${boost.enabled ? "enabled" : ""}`} role="switch" aria-checked={boost.enabled} disabled={boostBusy === boost.entryId} onClick={() => toggleBoost(boost)}><i /><span>{boost.enabled ? tr("Boost") : tr("Off")}</span></button>
              </div>
            ))}
          </section>
        )}
        {unscheduled.length > 0 && (
          <section className="planning-day planning-unscheduled">
            <h4>{tr("Non planifié")}</h4>
            {unscheduled.map((item) => (
              <div className="planning-item off" key={`${item.moduleId}-${item.entryId}`} style={{ "--module-accent": item.accent }}>
                <time>—</time>
                <div>
                  <strong>{item.label}</strong>
                  <small>{[item.channels.join(" + "), item.moduleName, item.reason].filter(Boolean).join(" · ")}</small>
                  {item.preview && <em>{item.proposalStatus ? `${item.proposalStatus} · ` : ""}{item.preview}</em>}
                </div>
                <span className="planning-state">{tr("coupé")}</span>
              </div>
            ))}
          </section>
        )}
        {days.map((day) => (
          <section className="planning-day" key={day.key}>
            <h4>{day.key}</h4>
            {day.items.map((item, index) => (
              <React.Fragment key={`${item.entryId}-${item.at}-${index}`}>
                {index === nowIndex(day.items) && index > 0 && <div className="planning-now">maintenant</div>}
                <div className={`planning-item ${item.past ? `past ${item.result}` : item.active ? "" : "off"} ${item.kind}`} style={{ "--module-accent": item.accent }}>
                  <time>{item.past ? time(item.at) : item.late ? tr("en retard") : `${item.randomizedMinutes ? "vers " : ""}${time(item.at)}`}</time>
                  <div>
                    <strong>{item.label}{item.past && item.boost && <b className="planning-boost-chip">{tr("boosté")}</b>}</strong>
                    <small>{[item.channels.join(" + "), PLANNING_KIND[item.kind], item.moduleName].filter(Boolean).join(" · ")}{!item.past && item.randomizedMinutes ? ` · ±${item.randomizedMinutes} min` : ""}{item.past && item.finishedAt && item.finishedAt !== item.at ? ` · fini ${time(item.finishedAt)}` : ""}</small>
                    {item.preview && <em>{item.preview}</em>}
                  </div>
                  <span className="planning-state">
                    {item.boostable && <button type="button" className={`planning-boost-btn ${item.boost ? "on" : ""}`} aria-pressed={item.boost} disabled={boostBusy === item.boostKey} title={item.boost ? tr("Boost payé activé : cliquer pour l'annuler") : tr("Activer le boost payé pour cette publication")} onClick={() => toggleBoost({ ...item, enabled: item.boost })}>{item.boost ? tr("Boost") : tr("Off")}</button>}
                    {item.past ? PLANNING_RESULT[item.result] || item.result : item.active ? tr("prévu") : tr("coupé")}
                  </span>
                </div>
              </React.Fragment>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

function ProjectModule({ module, settingsExtra, onEnvironment, onRemove, onToggle, onAction, onSchedule, onBuild, onRefreshBuilds, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  async function toggle() {
    if (module.enabled && !await noyauConfirm(tr("Désactiver {0} et ses horaires ?", module.name), { tone: "danger", confirmLabel: tr("Désactiver") })) return;
    setBusy(true);
    try {
      await onToggle(module.id, !module.enabled);
    } finally {
      setBusy(false);
    }
  }
  async function configure(run) {
    setBusy(true);
    try {
      await run();
    } finally {
      setBusy(false);
    }
  }
  async function actionRun(action) {
    if (action.confirm && !await noyauConfirm(action.confirm)) return;
    setBusy(true);
    setActionNotice(tr("{0} · lancement…", action.label));
    try {
      const response = await onAction(module.id, action.id);
      setActionNotice(response?.run ? tr("{0} · action lancée", action.label) : tr("{0} · lancement échoué", action.label));
    } finally {
      setBusy(false);
    }
  }
  const shortActions = (module.actions || []).filter((action) => !action.longRunning);
  const quickActions = shortActions.slice(0, 2);
  const moreActions = shortActions.length - quickActions.length;
  const latestAction = (module.actions || []).filter((action) => action.run && !action.longRunning).sort((left, right) => String(right.run.startedAt).localeCompare(String(left.run.startedAt)))[0];
  const latestRun = latestAction?.run;
  const chatRun = (module.actions || []).find((action) => action.longRunning && action.run)?.run;
  const runLabel = latestRun?.state === "running"
    ? tr("{0} · exécution en cours…", latestAction.label)
    : latestRun?.state === "success"
      ? tr("{0} · terminé{1}", latestAction.label, latestRun.output ? ` · ${latestRun.output}` : "")
      : latestRun ? `${latestAction.label} · erreur: ${latestRun.output || tr("échec")}` : actionNotice;
  return (
    <details className={`project-module ${module.tracker ? "has-tracker" : ""}`} name={module.tracker ? undefined : "project-module"} open={module.tracker ? true : undefined} style={{ "--module-accent": module.accent }}>
      <summary>
        <span className="module-glyph">{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span>
        <div>
          <strong>{module.name}</strong>
          {module.environment === "production" && <em className={`module-card-state ${module.state || "unknown"}`}><i />{`${{ active: tr("Actif"), inactive: tr("Arrêté"), failed: tr("En échec"), activating: tr("Démarrage"), deactivating: tr("Arrêt en cours"), unknown: tr("État inconnu") }[module.state] || module.state} · ${module.executionHost || tr("Ce PC")}`}</em>}
          <small>{module.description}</small>
        </div>
        {module.controllable ? (
          <button
            className={`module-toggle ${module.enabled ? "enabled" : ""}`}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(); }}
            disabled={busy || (!module.enabled && module.setup?.status === "required")}
            role="switch"
            aria-checked={module.enabled}
          >
            <i />
            <span>{module.enabled ? tr("Actif") : tr("Arrêté")}</span>
          </button>
        ) : (
          <span className={`module-status ${module.setup?.status === "required" ? "required" : "ready"}`}>
            {module.setup?.status === "required" ? tr("À configurer") : tr("Prêt")}
          </span>
        )}
        <button type="button" className="module-settings-toggle" aria-pressed={settingsOpen} title={tr("Réglages du module")} aria-label={tr("Réglages de {0}", module.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); const details = event.currentTarget.closest("details"); if (details && !details.open) details.open = true; setSettingsOpen(!settingsOpen); }}><AppIcon name="settings" size={14}/></button>
        <b className="module-chevron">›</b>
        {quickActions.length > 0 && <span className="module-quick">
          {quickActions.map((action) => <button type="button" key={action.id} className={action.tone} title={action.label} aria-label={action.label} disabled={busy || action.run?.state === "running"} onClick={(event) => { event.preventDefault(); event.stopPropagation(); actionRun(action); }}><AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.label}</span></button>)}
          {moreActions > 0 && <small>{tr("+{0}", moreActions)}</small>}
        </span>}
      </summary>
      <div className="project-module-body">
        {settingsOpen && <div className="module-config">
          {settingsExtra}
          <label title={`Manifest : ${module.defaultEnvironment === "production" ? tr("Production") : tr("Modules")}`}>
            <input type="checkbox" checked={module.environment === "production"} disabled={busy} onChange={(event) => configure(() => onEnvironment?.(module.id, event.target.checked ? "production" : "development"))} />
            <span>{tr("Production")}</span>
          </label>
          {module.environment !== module.defaultEnvironment && <button className="module-config-reset" disabled={busy} onClick={() => configure(() => onEnvironment?.(module.id, null))}>{tr("Valeur du manifest")}</button>}
          <button className="module-config-remove" disabled={busy} onClick={async () => { if (await noyauConfirm(tr("Retirer {0} de Noyau ? Le manifest et les services ne sont pas touchés.", module.name), { tone: "danger", confirmLabel: tr("Retirer") })) configure(() => onRemove?.(module.id)); }}>{tr("Retirer")}</button>
        </div>}
        {module.setup && (
          <p className={`module-setup ${module.setup.status}`}>
            <strong>{module.setup.label}</strong>
            {module.setup.description && <small>{module.setup.description}</small>}
          </p>
        )}
        {(module.schedules || []).length > 0 && (
          <div className="module-schedules">
            {(module.schedules || []).map((schedule) => (
              <ModuleSchedule key={schedule.id} moduleId={module.id} schedule={schedule} onSave={onSchedule} />
            ))}
          </div>
        )}
        {(module.knowledge || (module.links || []).length > 0 || (module.actions || []).length > 0) && (
          <div className="module-actions">
            <ModuleKnowledge module={module} onConfigured={onRefresh} />
            {(module.links || []).map((link) => (
              <a key={link.id} className={link.tone} href={link.url} target="_blank" rel="noreferrer" title={link.description}>
                {link.label}
              </a>
            ))}
            {(module.actions || []).filter((action) => !action.longRunning).map((action) => (
              <button key={action.id} className={action.tone} onClick={() => actionRun(action)} disabled={busy || action.run?.state === "running"}>
                <AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.run?.state === "running" ? tr("Exécution…") : action.label}</span>
              </button>
            ))}
          </div>
        )}
        {(module.actions || []).filter((action) => action.longRunning).map((action) => <ModuleLongAction key={action.id} module={module} action={action} onAction={onAction} />)}
        <ModuleBoard module={module} />
        {module.tracker && <ModuleTracker module={module} api={api} />}
        {module.chat && <>
          <React.Suspense fallback={<LazyViewLoading />}><ChannelChat
            title={module.name}
            messages={module.chat.messages}
            day={module.chat.day}
            prevDay={module.chat.prevDay}
            nextDay={module.chat.nextDay}
            latestDay={module.chat.latestDay}
            onDay={(day) => api(`/api/modules/${encodeURIComponent(module.id)}/chat?day=${encodeURIComponent(day)}`)}
            state={chatRun?.state || (module.state === "failed" ? "error" : module.controllable && module.enabled ? "active" : "idle")}
            phase={chatRun?.progress?.phase}
            current={chatRun?.progress?.current}
            nextAt={chatRun?.progress?.nextAt}
          /></React.Suspense>
          <small className="module-run" role="status">
            {module.chat.availability === "unavailable" ? tr("Historique indisponible — nouvelle tentative automatique.")
              : module.chat.availability === "waiting" ? tr("En attente du premier export de messages.")
                : tr("Actualisation toutes les 5 s{0}", module.chat.updatedAt ? ` · Export du ${new Date(module.chat.updatedAt).toLocaleString(LOCALE)}` : "")}
          </small>
        </>}
        {module.deviceBuild && <ModuleDeviceBuild module={module} onBuild={onBuild} onRefreshBuilds={onRefreshBuilds} />}
        {runLabel && (module.chat ? <details className="tgc-technical"><summary>{tr("Journal technique ·")}{" "}{latestAction?.label || tr("Action")}</summary><pre>{runLabel}</pre></details>
          : <small className={`module-run ${latestRun?.state || "running"}`}>{runLabel}</small>)}
      </div>
    </details>
  );
}

// Module de suivi: le projet et chacun de ses agents peuvent couper le reporting evolutions / bugs.
function ProjectReporting({ project, agents, todos, onRefresh }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const projectOn = project.todoTracking !== false;
  const activeAgents = agents.filter((session) => session.todoTracking !== false).length;
  const pending = todos.filter((todo) => todo.status === "review").length;

  async function toggle(key, request) {
    setBusy(key);
    setError("");
    try {
      await request();
      await onRefresh?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="project-reporting">
      <summary>
        <span>{tr("Suivi évolutions / bugs")}</span>
        <small>{projectOn ? trCount(agents.length, "{1}/{0} agent · {2} à valider", "{1}/{0} agents · {2} à valider", activeAgents, pending) : tr("désactivé")}</small>
        <b>›</b>
      </summary>
      <div className="project-reporting-body">
        <p className="project-reporting-hint">{tr("Chaque demande envoyée à un agent suivi crée un to-do du projet, ou commente celui qui existe déjà. Il est coché quand la réponse finale de l'agent le déclare livré.")}</p>
        <label className="reporting-switch">
          <input
            type="checkbox"
            checked={projectOn}
            disabled={busy === "project" || project.canEdit === false}
            onChange={(event) => toggle("project", () => api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: project.name, shared: Boolean(project.shared), todoTracking: event.target.checked }) }))}
          />
          <span><strong>{tr("Projet")}{" "}{project.name}</strong><small>{tr("Coupe le suivi pour tous ses agents")}</small></span>
        </label>
        {agents.map((session) => (
          <label className="reporting-switch agent" key={session.id}>
            <input
              type="checkbox"
              checked={projectOn && session.todoTracking !== false}
              disabled={!projectOn || busy === session.id || session.canEdit === false}
              onChange={(event) => toggle(session.id, () => api(`/api/sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ todoTracking: event.target.checked }) }))}
            />
            <span><strong>{session.name}</strong><small>{assistantMeta[session.assistant]?.label || session.assistant}</small></span>
          </label>
        ))}
        {!agents.length && <span className="project-empty">{tr("Aucun agent rattaché à suivre.")}</span>}
        {error && <p className="form-error">{error}</p>}
      </div>
    </details>
  );
}

function projectMonthlyBudget(project) {
  const perMonth = { yearly: 1 / 12, weekly: 4.333, once: 0 };
  return (project.budget?.items || []).filter((item) => item.active !== false).reduce((sum, item) => sum + (Number(item.amount) || 0) * (perMonth[item.cadence] ?? 1), 0);
}

function ProjectBudgetSection({ project, onRefresh }) {
  const [budget, setBudget] = useState(() => project.budget || { items: [] });
  const [loading, setLoading] = useState(false);
  const [busyItem, setBusyItem] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const budgetFormRef = useRef(null);
  const [formData, setFormData] = useState({
    name: "",
    amount: "",
    cadence: "monthly",
    kind: "subscription",
    category: "SaaS / API",
    billingDay: "",
    notes: "",
  });

  useEffect(() => {
    if (project.budget) {
      setBudget(project.budget);
    }
  }, [project.budget]);

  const items = budget.items || [];

  const monthlyEquivalent = (item) => {
    const amt = Number(item.amount) || 0;
    if (item.cadence === "yearly") return amt / 12;
    if (item.cadence === "weekly") return amt * 4.333;
    if (item.cadence === "once") return 0;
    return amt;
  };

  const activeItems = items.filter((item) => item.active !== false);
  const totalMonthly = activeItems.reduce((acc, item) => acc + monthlyEquivalent(item), 0);
  const totalYearly = totalMonthly * 12;
  const subscriptionsCount = activeItems.filter((i) => i.kind === "subscription").length;
  const recurringCount = activeItems.filter((i) => i.kind === "recurring").length;

  async function handleToggle(item) {
    setBusyItem(item.id);
    const nextActive = item.active === false;
    setBudget((prev) => ({
      items: (prev.items || []).map((i) => (i.id === item.id ? { ...i, active: nextActive } : i)),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: nextActive }),
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  async function handleDelete(item) {
    if (!(await confirmAction(tr("Supprimer la dépense « {0} » ?", item.name), { tone: "danger" }))) return;
    setBusyItem(item.id);
    setBudget((prev) => ({
      items: (prev.items || []).filter((i) => i.id !== item.id),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "DELETE",
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  function closeBudgetForm() {
    setShowAddForm(false);
    setEditingId(null);
    setFormData({ name: "", amount: "", cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: "", notes: "" });
  }

  function editBudgetItem(item) {
    setEditingId(item.id);
    setFormData({ name: item.name || "", amount: String(item.amount ?? ""), cadence: item.cadence || "monthly", kind: item.kind || "subscription", category: item.category || "", billingDay: item.billingDay == null ? "" : String(item.billingDay), notes: item.notes || "" });
    setShowAddForm(true);
    requestAnimationFrame(() => budgetFormRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  async function handleSaveBudget(e) {
    e.preventDefault();
    if (!formData.name.trim() || formData.amount === "" || !Number.isFinite(Number(formData.amount)) || Number(formData.amount) < 0) {
      noyauAlert(tr("Veuillez renseigner au moins le nom et le montant."));
      return;
    }
    setLoading(true);
    try {
      const base = `/api/projects/${encodeURIComponent(project.id)}/budget/items`;
      const res = await api(editingId ? `${base}/${encodeURIComponent(editingId)}` : base, {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({
          name: formData.name.trim(),
          amount: Number(formData.amount),
          cadence: formData.cadence,
          kind: formData.kind,
          category: formData.category.trim(),
          billingDay: formData.billingDay ? parseInt(formData.billingDay, 10) : null,
          notes: formData.notes.trim(),
        }),
      });
      if (res?.budget) setBudget(res.budget);
      closeBudgetForm();
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setLoading(false);
    }
  }

  const cadenceLabel = (c) => {
    switch (c) {
      case "monthly": return "/ mois";
      case "yearly": return "/ an";
      case "weekly": return "/ sem";
      case "once": return "ponctuel";
      default: return "";
    }
  };

  return (
    <details className="project-budget">
      <summary>
        <span>{tr("Budget & Abonnements")}</span>
        <small>
          {euro(totalMonthly)}/mois
          {items.length ? trCount(items.length, " · {0} dépense", " · {0} dépenses") : ""}
        </small>
        <b>›</b>
      </summary>
      <div className="project-budget-body">
        <div className="project-budget-kpis">
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Coût mensuel")}</span>
            <strong className="project-budget-kpi-value">{euro(totalMonthly)}</strong>
            <small>{tr("estimé / mois")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Projection annuelle")}</span>
            <strong className="project-budget-kpi-value">{euro(totalYearly)}</strong>
            <small>{tr("sur 12 mois")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("Détail actifs")}</span>
            <strong className="project-budget-kpi-value">
              {subscriptionsCount} {trPlural(subscriptionsCount, "abo", "abos")}
            </strong>
            <small>{trCount(recurringCount, "{0} récurrente", "{0} récurrentes")}</small>
          </div>
        </div>

        {project.access !== "read" && <div className="project-budget-actions">
          <button
            type="button"
            className="project-budget-add-btn"
            disabled={loading}
            onClick={() => showAddForm ? closeBudgetForm() : setShowAddForm(true)}
          >
            <span>{showAddForm ? "−" : "＋"}</span>
            {showAddForm ? tr("Fermer le formulaire") : tr("Ajouter un abonnement ou dépense")}
          </button>
        </div>}

        {showAddForm && (
          <form className="project-budget-form" onSubmit={handleSaveBudget} ref={budgetFormRef}>
            {editingId && <strong>{tr("Modifier la dépense")}</strong>}
            <div className="budget-form-row">
              <label>
                <span>{tr("Type")}</span>
                <select
                  value={formData.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      kind: nextKind,
                      category: editingId ? prev.category : nextKind === "subscription" ? "SaaS / API" : tr("Hébergement / Cloud"),
                    }));
                  }}
                >
                  <option value="subscription">{tr("Abonnement")}</option>
                  <option value="recurring">{tr("Dépense récurrente")}</option>
                </select>
              </label>

              <label className="flex-2">
                <span>{tr("Nom")}</span>
                <input
                  type="text"
                  placeholder="ex: OpenAI, Hetzner, Vercel, Domaine..."
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("Montant (€)")}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("Cadence")}</span>
                <select
                  value={formData.cadence}
                  onChange={(e) => setFormData({ ...formData, cadence: e.target.value })}
                >
                  <option value="monthly">{tr("Mensuel")}</option>
                  <option value="yearly">{tr("Annuel")}</option>
                  <option value="weekly">{tr("Hebdomadaire")}</option>
                  <option value="once">{tr("Ponctuel")}</option>
                </select>
              </label>
            </div>

            <div className="budget-form-row">
              <label className="flex-2">
                <span>{tr("Catégorie")}</span>
                <input
                  type="text"
                  list="budget-categories-list"
                  placeholder="ex: SaaS / API, Hébergement, Domaine, Outils..."
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                />
                <datalist id="budget-categories-list">
                  <option value="SaaS / API" />
                  <option value="Hébergement / Cloud" />
                  <option value="Noms de domaine" />
                  <option value="Outils & Licences" />
                  <option value="IA & Modèles" />
                  <option value="Autre" />
                </datalist>
              </label>

              <label>
                <span>{tr("Jour de prélèvement")}</span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder="ex: 5"
                  value={formData.billingDay}
                  onChange={(e) => setFormData({ ...formData, billingDay: e.target.value })}
                />
              </label>

              <label className="flex-2">
                <span>{tr("Notes (optionnel)")}</span>
                <input
                  type="text"
                  placeholder="ex: Facturé sur carte bancaire pro"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </label>
            </div>

            <div className="budget-form-submit-row">
              <button type="submit" className="budget-submit-btn" disabled={loading}>
                {loading ? tr("Enregistrement…") : tr("Enregistrer la dépense")}
              </button>
              <button
                type="button"
                className="budget-cancel-btn"
                disabled={loading}
                onClick={closeBudgetForm}
              >
                {tr("Annuler")}
              </button>
            </div>
          </form>
        )}

        <div className="project-budget-list">
          {items.map((item) => {
            const isPaused = item.active === false;
            const isSub = item.kind === "subscription";
            const equiv = monthlyEquivalent(item);
            return (
              <div
                key={item.id}
                className={`project-budget-item ${isPaused ? "paused" : ""}`}
              >
                <button
                  type="button"
                  className={`budget-toggle-btn ${item.active !== false ? "active" : ""}`}
                  onClick={() => handleToggle(item)}
                  disabled={loading || busyItem === item.id || project.access === "read"}
                  title={item.active !== false ? tr("Dépense active (cliquer pour suspendre)") : tr("Dépense en pause (cliquer pour réactiver)")}
                >
                  <span className="budget-toggle-dot" />
                </button>

                <span className={`budget-kind-badge ${isSub ? "subscription" : "recurring"}`}>
                  {isSub ? tr("Abonnement") : tr("Récurrent")}
                </span>

                <div className="project-budget-item-main">
                  <div className="project-budget-item-name-row">
                    <strong>{item.name}</strong>
                    {item.category && <span className="budget-category-pill">{item.category}</span>}
                    {item.billingDay && (
                      <span className="budget-day-pill" title={tr("Prélèvement le {0} du mois", item.billingDay)}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-1px", marginRight: "3px" }}>
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                        {tr("le {0}", item.billingDay)}
                      </span>
                    )}
                  </div>
                  {item.notes && <small className="budget-notes">{item.notes}</small>}
                </div>

                <div className="project-budget-item-amount-col">
                  <strong>
                    {euro(item.amount)} <small>{cadenceLabel(item.cadence)}</small>
                  </strong>
                  {item.cadence !== "monthly" && item.cadence !== "once" && (
                    <small className="budget-equiv">~{euro(equiv)}/m</small>
                  )}
                  {isPaused && <small className="budget-paused-badge">{tr("en pause")}</small>}
                </div>

                {project.canEdit !== false && <div className="project-budget-item-actions">
                  <button type="button" className="project-budget-edit-btn" onClick={() => editBudgetItem(item)} disabled={loading || busyItem === item.id} aria-label={tr("Modifier {0}", item.name)} title={tr("Modifier la dépense")}><AppIcon name="edit" size={15}/></button>
                  <button
                    type="button"
                    className="project-budget-delete-btn"
                    onClick={() => handleDelete(item)}
                    disabled={loading || busyItem === item.id}
                    title={tr("Supprimer cette dépense")}
                    aria-label={tr("Supprimer {0}", item.name)}
                  >
                    ×
                  </button>
                </div>}
              </div>
            );
          })}

          {!items.length && !showAddForm && (
            <div className="project-empty-budget">
              <span>{tr("Aucun abonnement ni dépense récurrente enregistrée.")}</span>
              {project.access !== "read" && <button
                type="button"
                className="project-budget-quick-add"
                onClick={() => setShowAddForm(true)}
              >
                {tr("＋ Ajouter le premier abonnement")}
              </button>}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

// Scrolling tab bar: the bar always rests on a tab start (never mid-word) and the active tab clears the right fade.
const TAB_FADE = 16;

function ProjectTabBar({ label, active, children }) {
  const bar = useRef(null);
  const [edges, setEdges] = useState("");
  const measure = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // A tab cut at the left edge (end of the scroll range) is covered whole by the fade instead of showing "ation 4".
    const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const next = [...el.children].find((item) => item.offsetLeft - inset >= el.scrollLeft - 1);
    el.style.setProperty("--pw-fade-start", `${Math.max(TAB_FADE, next ? next.offsetLeft - el.scrollLeft + 4 : TAB_FADE)}px`);
    setEdges(`${start ? " fade-start" : ""}${end ? " fade-end" : ""}`);
  }, []);
  useLayoutEffect(() => {
    const el = bar.current;
    const tab = el?.querySelector('[aria-pressed="true"]');
    if (el && tab && el.scrollWidth > el.clientWidth) {
      const inset = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const need = tab.offsetLeft + tab.offsetWidth + TAB_FADE - el.clientWidth;
      if (tab.offsetLeft - inset < el.scrollLeft) el.scrollLeft = tab.offsetLeft - inset;
      else if (need > el.scrollLeft) {
        const first = [...el.children].find((item) => item.offsetLeft - inset >= need);
        el.scrollLeft = Math.min(first ? first.offsetLeft - inset : need, tab.offsetLeft - inset);
      }
    }
    measure();
  }, [active, measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return <nav ref={bar} className={`pw-tabs${edges}`} aria-label={label} onScroll={measure}>{children}</nav>;
}

export function ProjectsView({ projects, onNewAgent, selectedProjectId = null, onShowAllProjects, onSelectProject, sessions, modules, moduleProposals, onModuleEnvironment, onModuleRemove, onOpenAgent, onNew, onEdit, onDelete, onInstallModule, onModuleToggle, onModuleAction, onModuleSchedule, onModuleBuild, onModuleBuildRefresh, onOpenTodos, onOpenMap, onReorder, onRefresh, profileId }) {
  // Le cache Todo porte { todos, folders } depuis la refonte par dossier: on accepte les deux formes.
  const [todos, setTodos] = useState(() => {
    const cached = cachedView("todos");
    return (Array.isArray(cached) ? cached : cached?.todos) || [];
  });
  const [mobileProjectSections, setMobileProjectSections] = useState({});
  const [layoutDrafts, setLayoutDrafts] = useState({});
  const [organizing, setOrganizing] = useState(null);
  const [layoutError, setLayoutError] = useState("");
  const [teamProject, setTeamProject] = useState(null);
  const [shareProject, setShareProject] = useState(null);
  const [headMenu, setHeadMenu] = useState(null);
  const [remoteProject, setRemoteProject] = useState(null);
  const projectShareDialog = shareProject && (
    <React.Suspense fallback={null}>
      <ShareDialog api={api} title={shareProject.name} kindLabel={tr("Projet entier : agents, tâches, fichiers et modules")} sharing={shareProject.sharing} ownerId={activeProfileId()}
        onSave={async (sharing) => { await api(`/api/projects/${encodeURIComponent(shareProject.id)}`, { method: "PATCH", body: JSON.stringify({ sharing }) }); await onRefresh?.(); }}
        onClose={() => setShareProject(null)} />
    </React.Suspense>
  );
  function saveLayout(projectId, layout) {
    const next = normalizeProjectLayout(layout);
    setLayoutDrafts((current) => ({ ...current, [projectId]: next }));
    setLayoutError("");
    api(`/api/projects/${encodeURIComponent(projectId)}/layout`, { method: "PUT", body: JSON.stringify(next) })
      .catch((error) => setLayoutError(tr("Disposition non enregistrée : {0}", error.message)));
  }
  const [draggedProject, setDraggedProject] = useState("");
  const cardRefs = React.useRef(new Map());
  const dragRef = React.useRef(null);

  const [expandedProjectAgents, setExpandedProjectAgents] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(profileCacheKey("projects-expanded-agents"))) || {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(profileCacheKey("projects-expanded-agents")));
      setExpandedProjectAgents(stored || {});
    } catch {
      setExpandedProjectAgents({});
    }
  }, [profileId]);

  const toggleProjectAgents = useCallback((projectId, isOpen) => {
    setExpandedProjectAgents((prev) => {
      const isCurrentlyOpen = Boolean(prev[projectId]);
      if (isCurrentlyOpen === isOpen) return prev;
      const next = { ...prev };
      if (isOpen) {
        next[projectId] = true;
      } else {
        delete next[projectId];
      }
      try {
        localStorage.setItem(profileCacheKey("projects-expanded-agents"), JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  function openMobileProjectSection(projectId, section) {
    setMobileProjectSections((old) => ({ ...old, [projectId]: section }));
  }

  const [waitingDecisions, setWaitingDecisions] = useState({});
  const [trackingBoards, setTrackingBoards] = useState({});
  const projectIds = projects.map((project) => project.id).join();
  useEffect(() => {
    let active = true;
    for (const id of projectIds.split(",").filter(Boolean)) {
      api(`/api/projects/${encodeURIComponent(id)}/tracking`).then((data) => { if (!active) return; setWaitingDecisions((old) => ({ ...old, [id]: data?.waiting?.length || 0 })); setTrackingBoards((old) => ({ ...old, [id]: data?.boards?.length || 0 })); }).catch(() => {});
    }
    return () => { active = false; };
  }, [projectIds]);

  const loadTodos = useCallback(async () => {
    try {
      const result = await api("/api/todos");
      setTodos(result.todos || []);
      storeView("todos", { todos: result.todos || [], folders: result.folders || [] });
    } catch { /* on garde la derniere liste connue */ }
  }, []);

  useEffect(() => { loadTodos(); }, [loadTodos]);

  function startDrag(event, project) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const order = projects.map((item) => item.id);
    dragRef.current = { pointerId: event.pointerId, id: project.id, order, initialOrder: [...order] };
    setDraggedProject(project.id);
  }

  function dragOver(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const currentIndex = drag.order.indexOf(drag.id);
    if (currentIndex < 0) return;

    for (let i = 0; i < drag.order.length; i++) {
      if (i === currentIndex) continue;
      const cardId = drag.order[i];
      const node = cardRefs.current.get(cardId);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        const midY = rect.top + rect.height / 2;
        if ((i > currentIndex && event.clientY > midY) || (i < currentIndex && event.clientY < midY)) {
          const nextOrder = drag.order.filter((id) => id !== drag.id);
          nextOrder.splice(i, 0, drag.id);
          drag.order = nextOrder;
          onReorder?.(nextOrder, false);
          break;
        }
      }
    }
  }

  async function endDrag(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const finalOrder = [...drag.order];
    const initialOrder = drag.initialOrder || [];
    dragRef.current = null;
    setDraggedProject("");
    if (finalOrder.join() !== initialOrder.join()) {
      await onReorder?.(finalOrder, true);
    }
  }

  const moduleProps = { onEnvironment: onModuleEnvironment, onRemove: onModuleRemove, onToggle: onModuleToggle, onAction: onModuleAction, onSchedule: onModuleSchedule, onBuild: onModuleBuild, onRefreshBuilds: onModuleBuildRefresh, onRefresh };
  const proposalButton = (module) => <button className="module-proposal" key={module.id} onClick={() => onInstallModule(module.id)} style={{ "--module-accent": module.accent }}><span>{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span><div><strong>{tr("Ajouter")}{" "}{module.name}</strong><small>{module.executionHost ? `${module.executionHost} · ` : ""}{module.description}</small></div><b>＋</b></button>;
  const moduleGroup = (title, list, pin) => list.length > 0 && <section className="pw-module-group" key={title}><h3>{title}<small>{list.length}</small></h3><div className="project-module-list">{list.map((module) => <ProjectModule key={module.id} module={module} settingsExtra={pin?.(module)} {...moduleProps} />)}</div></section>;
  const shown = projects.filter((project) => !selectedProjectId || project.id === selectedProjectId);

  if (!selectedProjectId) return (
    <div className="page projects-page pw-list-page">
      <section className="pw-list-head"><h1>{tr("Projets")}</h1><small>{projects.length} · {tr("agents, tâches et modules par projet")}</small></section>
      <div className="pw-grid">
        {shown.map((project) => {
          const agents = sessions.filter((session) => session.projectId === project.id);
          const stats = projectStats({ agents, todos: todos.filter((todo) => todo.projectId === project.id), modules: modules.filter((module) => module.projectId === project.id) });
          const decisions = waitingDecisions[project.id] || 0;
          return (
            <article
              className={`panel project-card pw-card ${draggedProject === project.id ? "dragging" : ""}`}
              key={project.id}
              ref={(node) => { if (node) cardRefs.current.set(project.id, node); else cardRefs.current.delete(project.id); }}
            >
              <button type="button" className="project-drag" onPointerDown={(event) => startDrag(event, project)} onPointerMove={dragOver} onPointerUp={endDrag} onPointerCancel={endDrag} title={tr("Glisser pour changer ordre")} aria-label={tr("Déplacer {0}", project.name)}>⠿</button>
              <button type="button" className="pw-card-open" onClick={() => onSelectProject?.(project.id)} aria-label={tr("Ouvrir {0}", project.name)}>
                <span className="pw-card-title"><ProjectIcon project={project} /><strong>{project.name}</strong></span>
                <span className="pw-card-stats">
                  <span className={stats.working ? "live" : ""}><b>{stats.agents}</b> {trPlural(stats.agents, "agent", "agents")}{stats.working > 0 && <> · <i>{stats.working} {tr("en cours")}</i></>}</span>
                  <span><b>{stats.openTodos}</b> {trPlural(stats.openTodos, "tâche", "tâches")}</span>
                  <span><b>{stats.modules}</b> {trPlural(stats.modules, "module", "modules")}</span>
                </span>
                {(decisions > 0 || stats.alerts > 0 || stats.waiting > 0) && <span className="pw-card-alerts">
                  {decisions > 0 && <em>{tr("{0} à décider", decisions)}</em>}
                  {stats.alerts > 0 && <em className="bad">{trCount(stats.alerts, "{0} module à vérifier", "{0} modules à vérifier")}</em>}
                  {stats.waiting > 0 && <em>{trCount(stats.waiting, "{0} agent attend", "{0} agents attendent")}</em>}
                </span>}
              </button>
            </article>
          );
        })}
        {!projects.length && <button className="panel empty-project-card" onClick={onNew}><span>＋</span><strong>{tr("Créer premier projet")}</strong><small>{tr("Nom uniquement")}</small></button>}
      </div>
    </div>
  );

  return (
    <div className="page projects-page single-project pw-page">
      {shown.map((project) => {
        const agents = sessions.filter((session) => session.projectId === project.id);
        const ownModules = modules.filter((module) => module.projectId === project.id);
        const ownProposals = moduleProposals.filter((module) => module.projectId === project.id);
        const groups = groupProjectModules(ownModules, ownProposals);
        const projectTodos = todos.filter((todo) => todo.projectId === project.id);
        const stats = projectStats({ agents, todos: projectTodos, modules: ownModules });
        const hasPlanning = ownModules.some((module) => module.hasPlanning);
        const decisions = waitingDecisions[project.id] || 0;
        const savedTab = mobileProjectSections[project.id] || "overview";
        const busyAgents = agents.filter((session) => ["working", "waiting"].includes(session.agentStatus?.state));
        const tabInfo = { overview: [tr("Vue d’ensemble")], agents: [tr("Agents"), stats.agents], modules: [tr("Modules"), stats.alerts ? `!${stats.alerts}` : stats.modules], planning: [tr("Planification"), decisions || null], budget: [tr("Budget")], files: [tr("Fichiers")], ...(project.canEdit !== false ? { vault: [tr("Coffre")] } : {}), chat: [tr("Discussion")] };
        const layout = layoutDrafts[project.id] || normalizeProjectLayout(project.layout);
        // Planification, Budget et Modules n'encombrent pas un projet qui ne s'en sert pas.
        const used = { modules: ownModules.length + ownProposals.length > 0, planning: hasPlanning || decisions > 0 || (trackingBoards[project.id] || 0) > 0, budget: (project.budget?.items || []).length > 0 };
        const shownTab = (id) => tabShown(layout, id, used[id]);
        const activeTab = (tabModuleId(savedTab) && !ownModules.some((module) => module.id === tabModuleId(savedTab))) || !shownTab(savedTab) ? "overview" : savedTab;
        // Organizing is a mode of its own: no tab is current and the editor takes the panel's place.
        const tab = organizing === project.id ? "" : activeTab;
        const tabLabels = Object.fromEntries(Object.entries(tabInfo).map(([id, [label]]) => [id, label]));
        const moduleOf = (id) => ownModules.find((module) => module.id === tabModuleId(id));
        const tabs = layout.order.filter((id) => (tabInfo[id] && shownTab(id)) || moduleOf(id)).map((id) => tabInfo[id] ? [id, ...tabInfo[id]] : [id, moduleOf(id).name, null, true]);
        const pinSelect = (module) => <ModuleTabToggle layout={layout} moduleId={module.id} onChange={(next) => saveLayout(project.id, next)} />;
        const tabModule = moduleOf(tab);
        return (
          <article className="project-card pw-workspace" key={project.id}>
            <header className="pw-head">
              <ProjectIcon project={project} />
              <span className="pw-head-title"><strong>{project.name}{project.canEdit === false ? <b className="shared-chip" title={tr("Projet partagé par {0}", project.owner?.name || "autre profil")}>⇄ {project.owner?.name || tr("partagé")}</b> : null}</strong><small>{project.rootPath || tr("Dossiers propres aux agents")}</small></span>
              <span className="pw-head-actions">
                <button type="button" className="ghost" onClick={onShowAllProjects}>{tr("← Tous les projets")}</button>
                <button type="button" className="ghost mobile-project-switch" onClick={() => window.dispatchEvent(new Event("noyau:choose-project"))}>{tr("Changer de projet")}</button>
                <button type="button" className="ghost pw-head-tool" onClick={() => onOpenMap?.(project.id, "room")}><AppIcon name="people" size={14}/>{tr("Échanges")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" onClick={() => onOpenMap?.(project.id)}><AppIcon name="map" size={14}/>{tr("Carte")}</button>
                <button type="button" className="ghost pw-head-tool pw-head-desk" title={tr("Éditeur, SSH ou clone")} onClick={() => setRemoteProject(project.id)}><AppIcon name="external" size={14}/>{tr("Travailler dessus")}</button>
                {project.canEdit !== false && <button type="button" className={`ghost pw-head-tool pw-head-desk pw-share${project.shared ? " is-shared" : ""}`} aria-label={tr("Partager le projet {0}", project.name)} title={project.shared ? tr("Projet partagé avec d'autres utilisateurs") : tr("Partager le projet")} onClick={() => setShareProject(project)}><AppIcon name={project.shared ? "people" : "share"} size={14}/>{project.shared ? tr("Partagé") : tr("Partager")}</button>}
                {project.canEdit !== false && <button type="button" className="ghost pw-head-desk" onClick={() => onEdit(project.id)}>{tr("Éditer")}</button>}
                {/* Delete lives in the menu, never as a bare glyph; on phone the menu also takes Carte, Partager and Éditer. */}
                <button type="button" className={`ghost pw-head-more${project.canEdit === false ? " pw-head-phone" : ""}`} aria-label={tr("Plus d'actions")} title={tr("Plus d'actions")} aria-haspopup="menu" aria-expanded={headMenu?.projectId === project.id} onClick={(event) => setHeadMenu({ projectId: project.id, anchor: event.currentTarget })}><AppIcon name="more" size={16}/></button>
              </span>
            </header>
            <ProjectTabBar label={tr("Sections de {0}", project.name)} active={tab}>{tabs.map(([id, label, badge, isModule]) => <button type="button" key={id} className={isModule ? "pw-tab-module" : undefined} aria-pressed={tab === id} onClick={() => { setOrganizing(null); openMobileProjectSection(project.id, id); }}>{label}{badge ? <b className={String(badge).startsWith("!") ? "bad" : ""}>{String(badge).replace("!", "")}</b> : null}</button>)}<button type="button" className="pw-tabs-organize" aria-pressed={organizing === project.id} onClick={() => setOrganizing((current) => current === project.id ? null : project.id)} title={tr("Organiser les onglets")} aria-label={tr("Organiser les onglets")}><AppIcon name="settings" size={14}/></button></ProjectTabBar>
            {layoutError && <p className="form-error">{layoutError}</p>}
            {organizing === project.id && <ProjectLayoutEditor layout={layout} labels={tabLabels} modules={ownModules} shown={shownTab} onToggleSection={(id, on) => saveLayout(project.id, setTabShown(layout, id, on))} onChange={(next) => saveLayout(project.id, next)} onReset={() => saveLayout(project.id, {})} onClose={() => setOrganizing(null)} />}
            {tabModule && <ProjectTabPanel key={tab}><div className="project-module-list pw-module-tab"><ProjectModule module={tabModule} {...moduleProps} /></div></ProjectTabPanel>}
            {tab === "overview" && <ProjectTabPanel key="overview">
              <div className="pw-tiles">
                <button type="button" onClick={() => openMobileProjectSection(project.id, "agents")}><b>{stats.agents}</b><span>{trPlural(stats.agents, "agent", "agents")}</span><small>{stats.working ? `${stats.working} ${tr("en cours")}` : tr("au repos")}</small></button>
                <button type="button" onClick={() => onOpenTodos?.(project.id)}><b>{stats.openTodos}</b><span>{trPlural(stats.openTodos, "tâche", "tâches")}</span><small>{tr("à faire")}</small></button>
                {shownTab("modules") && <button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}><b>{stats.activeModules}/{stats.modules}</b><span>{tr("modules actifs")}</span><small className={stats.alerts ? "bad" : ""}>{stats.alerts ? tr("{0} à vérifier", stats.alerts) : tr("tout va bien")}</small></button>}
                {shownTab("budget") && <button type="button" onClick={() => openMobileProjectSection(project.id, "budget")}><b>{projectMonthlyBudget(project).toLocaleString(LOCALE, { maximumFractionDigits: 0 })} €</b><span>{tr("budget")}</span><small>{tr("par mois")}</small></button>}
                {shownTab("planning") && <button type="button" onClick={() => openMobileProjectSection(project.id, "planning")}><b>{decisions}</b><span>{trPlural(decisions, "décision", "décisions")}</span><small className={decisions ? "warn" : ""}>{decisions ? tr("à prendre") : tr("rien à trancher")}</small></button>}
              </div>
              {groups.attention.length > 0 && <section className="pw-now">
                <h3>{tr("À vérifier")}</h3>
                {groups.attention.map((module) => <button type="button" key={module.id} className="bad" onClick={() => openMobileProjectSection(project.id, "modules")}><i /><span>{module.name}</span><small>{module.setup?.status === "required" ? tr("Configuration requise") : tr("En échec")}</small></button>)}
              </section>}
              <div className={`pw-overview${shownTab("modules") ? "" : " single"}`}>
                <section className="pw-overview-box">
                  <header><h3>{tr("Agents")}</h3>{project.access !== "read" && <span className="pw-overview-actions"><button type="button" onClick={() => setTeamProject(project)}><AppIcon name="people" size={13}/>{tr("Équipe")}</button><button type="button" onClick={() => onNewAgent?.(project.id)}><AppIcon name="plus" size={13}/>{tr("Agent")}</button></span>}</header>
                  <div className="pw-overview-agents">
                    {renderTeamGroups([...busyAgents, ...agents.filter((session) => !busyAgents.includes(session))], (session) => <button type="button" key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span>{session.favorite && <i className="favorite-star">★</i>}{session.name}</span><small><i className={`agent-state-dot ${session.agentStatus?.subagents ? "working" : session.agentStatus?.state || "available"}`} />{tr(session.agentStatus?.label || "Disponible")}</small></button>)}
                    {!agents.length && <p className="project-empty">{tr("Aucun agent rattaché.")}</p>}
                  </div>
                </section>
                {shownTab("modules") && <section className="pw-overview-box">
                  <header><h3>{tr("Modules")}</h3><button type="button" onClick={() => openMobileProjectSection(project.id, "modules")}>{ownModules.length ? tr("Tout voir") : tr("Ajouter un module")}</button></header>
                  <div className="pw-overview-modules">
                    {ownModules.map((module) => <button type="button" key={module.id} onClick={() => openMobileProjectSection(project.id, "modules")}><i className={`module-card-dot ${module.state || (module.setup?.status === "required" ? "failed" : "ready")}`} /><span>{module.name}</span><small>{module.environment === "production" ? { active: tr("Actif"), inactive: tr("Arrêté"), failed: tr("En échec") }[module.state] || "" : tr("Outil")}</small></button>)}
                    {!ownModules.length && <p className="project-empty">{tr("Aucun module installé pour ce projet.")}</p>}
                  </div>
                </section>}
              </div>
              <ProjectTeams project={project} api={api} />
              </ProjectTabPanel>}
            {tab === "agents" && <ProjectTabPanel key="agents"><div className="project-agents">
              {renderTeamGroups(agents, (session) => <button key={session.id} onClick={() => onOpenAgent(session.id)}><AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small /><span><strong>{session.favorite && <i className="favorite-star">★</i>}{session.name}</strong><small><i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} /> {assistantMeta[session.assistant]?.label} · {tr(session.agentStatus?.label || "Disponible")}</small></span><b>›</b></button>)}
              {!agents.length && <span className="project-empty">{tr("Aucun agent rattaché.")}</span>}
            </div><div className="pw-secondary"><ProjectReporting project={project} agents={agents} todos={projectTodos} onRefresh={onRefresh} /></div></ProjectTabPanel>}
            {tab === "modules" && <ProjectTabPanel key="modules">
              {moduleGroup(tr("À vérifier"), groups.attention, pinSelect)}
              {moduleGroup(tr("Production"), groups.production, pinSelect)}
              {moduleGroup(tr("Outils"), groups.tools, pinSelect)}
              {groups.proposals.length > 0 && <section className="pw-module-group"><h3>{tr("À ajouter")}</h3><div className="project-module-list">{groups.proposals.map(proposalButton)}</div></section>}
              {!ownModules.length && !ownProposals.length && <div className="pw-section-empty"><strong>{tr("Aucun module pour ce projet")}</strong><p>{tr("Un module décrit un service du projet (site, API, build, suivi de bugs…) : Noyau le surveille et les agents peuvent le lancer. Demande à un agent du projet d'en créer un dans .noyau/modules ; il apparaîtra ici, prêt à ajouter.")}</p></div>}
            </ProjectTabPanel>}
            {tab === "planning" && <ProjectTabPanel key="planning"><React.Suspense fallback={<LazyViewLoading />}><ProjectTracking project={project} api={api} onOpenAgent={onOpenAgent} storageKey={profileCacheKey(`planification-open-${project.id}`)} publications={hasPlanning ? <ProjectPlanning project={project} nested /> : null} /></React.Suspense></ProjectTabPanel>}
            {tab === "budget" && <ProjectTabPanel key="budget"><ProjectBudgetSection project={project} onRefresh={onRefresh} /></ProjectTabPanel>}
            {tab === "files" && <ProjectTabPanel key="files"><ProjectFilesSection project={project} agents={agents} onOpenAgent={onOpenAgent} startOpen /></ProjectTabPanel>}
            {tab === "vault" && <ProjectTabPanel key="vault"><React.Suspense fallback={<LazyViewLoading />}><VaultView api={api} project={project} /></React.Suspense></ProjectTabPanel>}
            {tab === "chat" && <ProjectTabPanel key="chat"><ProjectChat project={project} api={api} /></ProjectTabPanel>}
          </article>
        );
      })}
      {headMenu && (() => {
        const project = projects.find((item) => item.id === headMenu.projectId);
        if (!project) return null;
        const editable = project.canEdit !== false;
        const groups = [
          { id: "tools", items: [
            { id: "map", icon: "map", label: tr("Carte"), phoneOnly: true, onSelect: () => onOpenMap?.(project.id) },
            { id: "remote", icon: "external", label: tr("Travailler dessus"), detail: tr("Éditeur, SSH ou clone"), phoneOnly: true, onSelect: () => setRemoteProject(project.id) },
            editable && { id: "share", icon: project.shared ? "people" : "share", label: project.shared ? tr("Partagé") : tr("Partager"), detail: project.shared ? tr("Projet partagé avec d'autres utilisateurs") : null, phoneOnly: true, onSelect: () => setShareProject(project) },
            editable && { id: "edit", icon: "edit", label: tr("Éditer"), phoneOnly: true, onSelect: () => onEdit(project.id) },
          ] },
          { id: "danger", items: [editable && { id: "delete", icon: "trash", label: tr("Supprimer le projet"), tone: "danger", onSelect: () => onDelete(project) }] },
        ];
        return <ThreadMenu open anchor={headMenu.anchor} onClose={() => setHeadMenu(null)} label={tr("Actions du projet {0}", project.name)} title={project.name} subtitle={project.rootPath || null} groups={groups} />;
      })()}
      {teamProject && <TeamLaunchDialog renderProjectIcon={(project) => <ProjectIcon project={project} small />} project={teamProject} api={api} onClose={() => setTeamProject(null)} onCreated={() => onRefresh?.()} />}
      {projectShareDialog}
      {remoteProject && <RemoteAccessDialog api={api} kind="project" id={remoteProject} onClose={() => setRemoteProject(null)} />}
    </div>
  );
}

// A tab shows one section at a time, so its accordion has nothing left to hide.
function ProjectTabPanel({ children }) {
  const node = React.useRef(null);
  React.useLayoutEffect(() => { node.current?.querySelectorAll(":scope > details").forEach((detail) => { detail.open = true; }); });
  return <div className="pw-panel" ref={node}>{children}</div>;
}
