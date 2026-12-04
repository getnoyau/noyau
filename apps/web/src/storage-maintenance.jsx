// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { LOCALE, tr, trCount } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import { announceSettingsSaved } from "./shell/settings-sections.jsx";

const LABELS = {
  archivedTranscripts: [tr("storage.archivedAgentsConversations"), tr("storage.compressedAfterChosenDelayStill")],
  voiceAssets: [tr("storage.voiceAssets"), tr("storage.modelsRecordingsRetained")],
  voiceTemp: [tr("storage.temporaryVoiceDownloads"), tr("storage.onlyTemporaryInstallerArchivesRemoved")],
  sandboxHomes: [tr("storage.sandboxHomes"), tr("storage.sharedAgentsOneProfileNever")],
  projectFiles: [tr("storage.projectFilesAllProjects"), tr("storage.sharedFilesRemainAvailable")],
  modelFiles: [tr("storage.localModels"), tr("storage.installedModelsRemainAvailable")],
  liveTranscripts: [tr("storage.activeConversations"), tr("storage.filesNeededResumeLiveAgent")],
  uploads: [tr("storage.sentAttachments"), tr("storage.deletedAfterChosenDelayCannot")],
  orphanTranscripts: [tr("storage.conversationsWithoutNoyauAgent"), tr("storage.claudeCodexSessionsStartedOutside")],
  oldCompressedTranscripts: [tr("storage.oldCompressedConversations"), tr("storage.deletedAfterChosenDelayCannot")],
  engineLogs: [tr("storage.engineLogs"), tr("storage.antigravityLogsNewestOneAlways")],
  engineScratch: [tr("storage.engineTemporaryFiles"), tr("storage.scratchFilesClaudeCodeCodex")],
  testLeftovers: [tr("storage.screenshotsTestResults"), tr("storage.endEndTestLeftoversOld")],
  caches: [tr("storage.rebuildableCaches"), tr("storage.thumbnailsViteCacheRebuiltDemand")],
  mobileBuilds: [tr("storage.oldMobileBuilds"), tr("storage.publishedBuildAlwaysKept")],
  sharedTrash: [tr("storage.sharedFilesTrash"), tr("storage.emptiedAutomaticallyAfter30Days")],
  agentMemory: [tr("storage.agentMemoryPluralAgents"), tr("storage.historyAlreadyPrunedAutomaticallyNever")],
};
const DAYS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365, 730, 1825, 3650];
const KEEP = [1, 2, 3, 5, 10, 20];

export const formatBytes = (bytes) => {
  const mb = bytes / 1048576;
  if (mb < 1) return tr("common.kb", Math.max(0, Math.round(bytes / 1024)));
  if (mb < 1024) return tr("common.mb", Math.round(mb).toLocaleString(LOCALE));
  const gb = mb / 1024;
  return tr("common.gb", gb.toLocaleString(LOCALE, { maximumFractionDigits: gb >= 10 ? 0 : 1 }));
};
const when = (iso) => new Date(iso).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const daysLabel = (days) => days === 1 ? tr("common.after1Day") : days % 365 === 0 ? trCount(days / 365, "storage.afterYear", "storage.afterYears") : tr("common.afterDays", days);

function durationOptions(item) {
  if (item.keep !== null) {
    const values = [...new Set([...KEEP.filter((n) => n >= item.min && n <= item.max), item.keep])].sort((a, b) => a - b);
    return values.map((n) => ({ value: String(n), label: trCount(n, "storage.keepLatest", "storage.keepLatest2") }));
  }
  const values = [...new Set([...DAYS.filter((n) => n >= item.min && n <= item.max), item.days])].sort((a, b) => a - b);
  return values.map((n) => ({ value: String(n), label: daysLabel(n) }));
}

const dueLine = (item) => item.action === "compress"
  ? tr("storage.compressAboutSaved", item.dueCount, formatBytes(item.estimatedFreedBytes))
  : tr("storage.delete", item.dueCount, formatBytes(item.dueBytes));

function usageLine(item) {
  const parts = [formatBytes(item.usageBytes)];
  if (item.compressedFiles) parts.push(trCount(item.compressedFiles, "storage.compressedFile", "storage.compressedFiles"));
  if (item.enabled && item.dueCount) parts.push(dueLine(item));
  return parts.join(" · ");
}

function Preview({ plan, busy, onRun, onClose }) {
  const due = plan.categories.filter((item) => item.enabled && item.dueCount);
  const total = due.reduce((sum, item) => sum + item.estimatedFreedBytes, 0);
  return (
    <article className="storage-maint-preview" aria-label={tr("storage.cleanupPreview")}>
      <div>
        <strong>{due.length ? tr("storage.aboutFreed", formatBytes(total)) : tr("storage.nothingCleanUpNow")}</strong>
        <small>{tr("storage.nothingHasChangedYetActive")}</small>
        {due.map((item) => (
          <section key={item.key} className="storage-maint-due">
            <h4>{LABELS[item.key]?.[0] || item.key}<span>{dueLine(item)}</span></h4>
            <ul>
              {item.samples.slice(0, 5).map((sample) => (
                <li key={sample.path}><code title={sample.path}>{sample.path}</code><span>{formatBytes(sample.size)} · {trCount(sample.ageDays, "common.day", "common.days")}</span></li>
              ))}
              {item.dueCount > 5 && <li className="more">{trCount(item.dueCount - 5, "storage.more", "storage.morePlural")}</li>}
            </ul>
          </section>
        ))}
      </div>
      <div className="storage-maint-actions">
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>{tr("common.cancel")}</button>
        <button type="button" className="primary" onClick={() => onRun(false)} disabled={busy || !due.length}>{busy ? tr("storage.cleaningUp") : tr("storage.runCleanup")}</button>
      </div>
    </article>
  );
}

export function StorageMaintenanceSettings({ api, isAdmin }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    let alive = true;
    api("/api/storage/maintenance").then((value) => alive && accept(value), (failure) => alive && setError(failure.message));
    return () => { alive = false; };
  }, []);

  // Older servers and the demo answer without categories: show the error row instead of crashing the page.
  function accept(value) {
    if (Array.isArray(value?.categories)) { setView(value); return true; }
    setError(tr("storage.storageUnavailableServer"));
    return false;
  }
  async function save(changes) {
    setError("");
    try { if (accept(await api("/api/storage/maintenance", { method: "PUT", body: JSON.stringify(changes) }))) { setPreview(null); announceSettingsSaved(); } }
    catch (failure) { setError(failure.message); }
  }
  async function openPreview() {
    setBusy("preview"); setError(""); setResult("");
    try { const plan = await api("/api/storage/maintenance/preview", { method: "POST", body: "{}" }); if (Array.isArray(plan?.categories)) setPreview(plan); }
    catch (failure) { setError(failure.message); }
    setBusy("");
  }
  async function run(safeOnly = false) {
    setBusy("run"); setError("");
    try {
      const keys = preview?.categories.filter((item) => item.enabled && item.dueCount).map((item) => item.key);
      const response = await api("/api/storage/maintenance/run", { method: "POST", body: JSON.stringify(safeOnly === true ? { safeOnly } : { keys }) });
      accept(response?.view); setPreview(null);
      setResult(tr("storage.cleanupDoneFreed", formatBytes(response?.run?.freed || 0)));
    } catch (failure) { setError(failure.message); }
    setBusy("");
  }

  if (!view) return (
    <article className="setting-select-row" aria-busy={!error}>
      <div><strong>{tr("storage.automaticCleanup")}</strong>{error ? <small className="error-text">{error}</small> : <small>{tr("storage.measuringUsedSpace")}</small>}<span className="setting-wait text" aria-hidden="true" /></div>
    </article>
  );

  const total = view.categories.reduce((sum, item) => sum + item.usageBytes, 0);
  const last = view.lastRun;
  const status = [
    view.auto && view.nextRunAt ? tr("storage.nextPass", when(view.nextRunAt)) : tr("storage.automaticCleanupOff"),
    last && (last.dryRun ? tr("storage.lastPassDryRunNothing", when(last.at)) : tr("storage.lastPassFreed", when(last.at), formatBytes(last.freed))),
  ].filter(Boolean).join(" · ");

  return (
    <>
      <article className="setting-select-row storage-maint-head">
        <div>
          <strong>{isAdmin ? tr("storage.automaticCleanup") : tr("storage.myData")}</strong>
          <small>{tr("storage.trackedServer", formatBytes(total))} {status}</small>
          {result && <small className="setting-ok">{result}</small>}
          {error && <small className="error-text">{error}</small>}
        </div>
        <div className="storage-maint-controls">
          <button type="button" className="ghost" onClick={openPreview} disabled={Boolean(busy)}>{busy === "preview" ? tr("storage.calculating") : tr("storage.cleanUpNow")}</button>
          {isAdmin && <SettingSwitch checked={view.auto} label={tr("storage.automaticCleanup")} onChange={(auto) => save({ auto })} />}
        </div>
      </article>
      <article className="setting-select-row">
        <div><strong>{tr("storage.safeCleanup")}</strong><small>{tr("storage.appliesEnabledRetentionRulesExcluding")}</small></div>
        <button type="button" className="ghost" onClick={() => run(true)} disabled={Boolean(busy)}>{tr("storage.freeSpaceNow")}</button>
      </article>
      {preview && <Preview plan={preview} busy={busy === "run"} onRun={run} onClose={() => setPreview(null)} />}
      {view.categories.map((item) => {
        const [title, description] = LABELS[item.key] || [item.key, ""];
        return (
          <article key={item.key} className="setting-select-row storage-maint-row" data-category={item.key}>
            <div>
              <strong>{title}{item.irreplaceable && <em className="storage-maint-tag">{tr("storage.irreversible")}</em>}{!isAdmin || item.scope === "profile" ? null : <em className="storage-maint-tag muted">{tr("storage.wholeMachine")}</em>}</strong>
              <small>{description}</small>
              <small className="storage-maint-usage">{usageLine(item)}</small>
            </div>
            {item.action !== "info" && (
              <div className="storage-maint-controls">
                <MenuSelect className="setting-select" label={tr("storage.delay", title)} value={String(item.keep ?? item.days)} disabled={!item.enabled}
                  onChange={(value) => save({ key: item.key, [item.keep !== null ? "keep" : "days"]: Number(value) })} options={durationOptions(item)} />
                <SettingSwitch checked={Boolean(item.enabled)} label={tr("storage.cleanUp", title)} onChange={(enabled) => save({ key: item.key, enabled })} />
              </div>
            )}
          </article>
        );
      })}
    </>
  );
}
