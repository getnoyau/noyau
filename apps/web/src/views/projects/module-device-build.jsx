// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect } from "react";
import { LOCALE, tr } from "../../i18n.js";
import { noyauConfirm, noyauAlert } from "../../dialog-host.jsx";
import { api } from "../../app/api.js";

function formatFileSize(bytes) {
  if (!bytes || Number.isNaN(bytes)) return "";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function ModuleDeviceBuild({ module, onBuild, onRefreshBuilds }) {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const deviceBuild = module.deviceBuild;
  const run = deviceBuild?.run;
  const isRunning = run && ["queued", "building", "installing"].includes(run.state);

  useEffect(() => {
    if (!isRunning || (!run?.startedAt && !run?.requestedAt)) return;
    const start = new Date(run.startedAt || run.requestedAt).getTime();
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [isRunning, run?.startedAt, run?.requestedAt]);

  // After the hooks: a module that gains or loses its device build must not change the hook order.
  if (!deviceBuild) return null;
  const platforms = deviceBuild.platforms || (deviceBuild.platform ? [deviceBuild.platform] : ["android", "ios"]);
  const hasAndroid = platforms.includes("android");
  const hasIos = platforms.includes("ios");

  const formatElapsed = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  };

  async function startBuild(platform) {
    if (busy || isRunning) return;
    const label = platform === "ios" ? "IPA (iOS)" : "APK (Android)";
    const executor = platform === "android" && deviceBuild.capabilities?.localAndroid ? tr("projects.onNoyauMachine") : tr("projects.perAvailableAgent");
    if (!await noyauConfirm(tr("projects.startProductionBuild", label, executor))) return;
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
        noyauAlert(tr("projects.newBuildImported", res.imported));
      } else {
        noyauAlert(tr("projects.buildsSynced"));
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
      if (!target) throw new Error(install ? tr("projects.otaInstallUnavailable") : tr("projects.downloadUnavailable"));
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
        <strong>{tr("projects.buildsDevices")}</strong>
        <div className="module-device-build-actions">
          <button
            className="ghost"
            onClick={refreshLatest}
            disabled={!!busy || isRunning}
            title={tr("projects.findSyncProjectsLatestBuilds")}
          >
            {busy === "refresh" ? "…" : tr("projects.refreshReload")}
          </button>
          {hasAndroid && (
            <button
              className="primary"
              onClick={() => startBuild("android")}
              disabled={!!busy || isRunning}
              title={tr("projects.buildApkNoyauMachineThen")}
            >
              {isRunning && run?.platform === "android" ? tr("projects.apkProgress", formatElapsed(elapsed)) : busy === "android" ? tr("common.starting") : tr("projects.buildApk")}
            </button>
          )}
          {hasIos && (
            <button
              className={hasAndroid ? "secondary" : "primary"}
              onClick={() => startBuild("ios")}
              disabled={!!busy || isRunning}
              title={tr("projects.produceIpaViaMacXcode")}
            >
              {isRunning && run?.platform === "ios" ? tr("projects.ipaProgress", formatElapsed(elapsed)) : busy === "ios" ? tr("common.starting") : tr("projects.buildIpa")}
            </button>
          )}
        </div>
      </div>
      {run && (
        <div className={`module-device-build-status ${statusClass}`}>
          {isRunning && <span className="module-build-spinner" />}
          <span>
            {run.state === "installed" && tr("projects.apkInstalled", run.device?.serial || "l'appareil", run.output ? ` · ${run.output}` : "")}
            {run.state === "download-ready" && tr("projects.ready", run.platform === "ios" ? "IPA" : "APK", run.output || "")}
            {run.state === "installation-requested" && tr("projects.ipaReady", run.output || tr("projects.requestSentAgentForwarded"))}
            {run.state === "building" && tr("projects.building", run.platform === "ios" ? "IPA iOS" : "APK Android", run.agent?.name || "agent", run.output || "")}
            {run.state === "queued" && tr("projects.waiting", run.platform === "ios" ? "IPA" : "APK", run.agent?.name || "agent")}
            {run.state === "installing" && tr("projects.installingDevice")}
            {run.state === "error" && tr("projects.buildError", run.output || tr("common.failed"))}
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
                    {build.platform === "ios" ? "iOS · IPA" : tr("projects.androidApk")}
                  </span>
                  {build.version && <span className="module-build-tag">{build.version}</span>}
                  {build.commit && <span className="module-build-commit">#{build.commit}</span>}
                  <small>{formatFileSize(build.size)}</small>
                  <small>· {new Date(build.createdAt).toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small>
                </div>
              </div>
              <div className="module-build-buttons">
                {build.platform === "ios" && deviceBuild.capabilities?.iosOta && (
                  <button onClick={() => openBuild(build, true)} disabled={!!busy}>{tr("projects.installIpa")}</button>
                )}
                <button onClick={() => openBuild(build, false)} disabled={!!busy}>
                  {tr("common.download")}{" "}{build.platform === "ios" ? "IPA" : "APK"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const LONG_ACTION_COUNTS = { warmup: "bonjour", promo: "promo", skipped: tr("projects.skipped"), failed: tr("projects.failures") };

function waitLabel(nextAt) {
  const seconds = Math.max(0, Math.round((new Date(nextAt).getTime() - Date.now()) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s` : `${seconds} s`;
}

export function ModuleLongAction({ module, action, onAction }) {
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
      if (!Number.isInteger(count) || count < action.input.min || count > action.input.max) {
        return noyauAlert(tr("projects.between", action.input.label, action.input.min, action.input.max));
      }
      try { localStorage.setItem(storageKey, String(count)); } catch { /* local preference only */ }
    }
    const question = action.input ? `${action.confirm || `${action.label} ?`}\n${action.input.label} : ${count}` : action.confirm;
    send(action.input ? { input: count } : {}, question);
  }

  const total = progress?.total || 0;
  const done = progress?.done || 0;
  const status = !run ? "" : run.state === "running"
    ? progress?.phase === "pause" && progress.nextAt ? `${done}/${total} faits · prochain dans ${waitLabel(progress.nextAt)}`
      : progress?.current ? `Groupe ${Math.min(done + 1, total)}/${total} · ${progress.current}${progress.phase ? ` · ${progress.phase}` : ""}`
        : tr("projects.starting2", done, total)
    : run.state === "stopping" ? tr("projects.stoppingFinishingCurrentBatch", done, total)
      : run.state === "stopped" ? tr("projects.stopped", done, total)
        : run.state === "success" ? tr("projects.done", done, total)
          : tr("projects.error", done, total, run.output ? ` · ${run.output}` : "");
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
        {!active && run?.resumable && <button onClick={() => send({ resume: true }, `Reprendre à ${done}/${total} ?`)} disabled={busy}>{tr("projects.resume")}{done}/{total})</button>}
        {active && <button className="danger" onClick={() => send({ stop: true }, "Arrêter ? Le groupe en cours est terminé avant l'arrêt.")} disabled={busy || run.state === "stopping"}>{run.state === "stopping" ? tr("projects.stopping") : tr("projects.stop")}</button>}
      </div>
      {run && total > 0 && <div className={`module-long-bar ${run.state}`}><i style={{ width: `${Math.round((done / total) * 100)}%` }} /></div>}
      {status && <small className={`module-run ${run.state === "success" ? "success" : run.state === "error" ? "error" : ""}`}>{action.label} · {status}{counts ? ` · ${counts}` : ""}</small>}
    </div>
  );
}
