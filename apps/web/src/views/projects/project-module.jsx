// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { lazyPart } from "../../lazy-component.jsx";
import { LOCALE, tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { noyauConfirm } from "../../dialog-host.jsx";
import { ModuleTracker } from "../../module-tracker.jsx";
import { ModuleGallery } from "../../module-gallery.jsx";
import { api } from "../../app/api.js";
import { LazyViewLoading } from "../../app/boot-screens.jsx";
import { ModuleSchedule, ModuleBoard, ModuleKnowledge } from "./module-knowledge.jsx";
import { ModuleDeviceBuild, ModuleLongAction } from "./module-device-build.jsx";

const ChannelChat = lazyPart(() => import("../../channel-chat.jsx"));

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

export function ProjectModule({ module, settingsExtra, onEnvironment, onRemove, onToggle, onAction, onSchedule, onBuild, onRefreshBuilds, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);

  async function toggle() {
    if (module.enabled && !await noyauConfirm(tr("projects.disableSchedules", module.name), { tone: "danger", confirmLabel: tr("common.disable") })) return;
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
    setActionNotice(tr("projects.starting3", action.label));
    try {
      const response = await onAction(module.id, action.id);
      setActionNotice(response?.run ? tr("projects.actionStarted", action.label) : tr("projects.startFailed", action.label));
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
    ? tr("projects.running2", latestAction.label)
    : latestRun?.state === "success"
      ? tr("projects.done2", latestAction.label, latestRun.output ? ` · ${latestRun.output}` : "")
      : latestRun ? `${latestAction.label} · erreur: ${latestRun.output || tr("common.failed")}` : actionNotice;

  return (
    <details className={`project-module ${module.tracker ? "has-tracker" : ""}`} name={module.tracker ? undefined : "project-module"} open={module.tracker ? true : undefined} style={{ "--module-accent": module.accent }}>
      <summary>
        <span className="module-glyph">{/\p{Extended_Pictographic}/u.test(String(module.glyph || "")) ? <AppIcon name="settings" size={16}/> : module.glyph}</span>
        <div>
          <strong>{module.name}</strong>
          {module.environment === "production" && <em className={`module-card-state ${module.state || "unknown"}`}><i />{`${{ active: tr("common.active"), inactive: tr("common.stopped"), failed: tr("common.failedState"), activating: tr("projects.starting"), deactivating: tr("common.stopping"), unknown: tr("projects.unknownStatus") }[module.state] || module.state} · ${module.executionHost || tr("projects.pc")}`}</em>}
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
            <span>{module.enabled ? tr("common.active") : tr("common.stopped")}</span>
          </button>
        ) : (
          <span className={`module-status ${module.setup?.status === "required" ? "required" : "ready"}`}>
            {module.setup?.status === "required" ? tr("projects.configure") : tr("common.ready")}
          </span>
        )}
        <button type="button" className="module-settings-toggle" aria-pressed={settingsOpen} title={tr("projects.moduleSettings")} aria-label={tr("projects.settings", module.name)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); const details = event.currentTarget.closest("details"); if (details && !details.open) details.open = true; setSettingsOpen(!settingsOpen); }}><AppIcon name="settings" size={14}/></button>
        <b className="module-chevron">›</b>
        {quickActions.length > 0 && <span className="module-quick">
          {quickActions.map((action) => <button type="button" key={action.id} className={action.tone} title={action.label} aria-label={action.label} disabled={busy || action.run?.state === "running"} onClick={(event) => { event.preventDefault(); event.stopPropagation(); actionRun(action); }}><AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.label}</span></button>)}
          {moreActions > 0 && <small>{tr("projects.text", moreActions)}</small>}
        </span>}
      </summary>
      <div className="project-module-body">
        {settingsOpen && <div className="module-config">
          {settingsExtra}
          <label title={`Manifest : ${module.defaultEnvironment === "production" ? tr("common.production") : tr("common.modules")}`}>
            <input type="checkbox" checked={module.environment === "production"} disabled={busy} onChange={(event) => configure(() => onEnvironment?.(module.id, event.target.checked ? "production" : "development"))} />
            <span>{tr("common.production")}</span>
          </label>
          {module.environment !== module.defaultEnvironment && <button className="module-config-reset" disabled={busy} onClick={() => configure(() => onEnvironment?.(module.id, null))}>{tr("projects.manifestValue")}</button>}
          <button className="module-config-remove" disabled={busy} onClick={async () => { if (await noyauConfirm(tr("projects.removeNoyauManifestServicesUntouched", module.name), { tone: "danger", confirmLabel: tr("common.remove") })) configure(() => onRemove?.(module.id)); }}>{tr("common.remove")}</button>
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
                <AppIcon name={moduleActionIcon(action.label)} size={14}/><span>{action.run?.state === "running" ? tr("projects.running") : action.label}</span>
              </button>
            ))}
          </div>
        )}
        {(module.actions || []).filter((action) => action.longRunning).map((action) => <ModuleLongAction key={action.id} module={module} action={action} onAction={onAction} />)}
        <ModuleBoard module={module} />
        {module.tracker && (module.tracker.view === "gallery" ? <ModuleGallery module={module} api={api} /> : <ModuleTracker key={module.id} module={module} api={api} />)}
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
            {module.chat.availability === "unavailable" ? tr("projects.historyUnavailableRetryingAutomatically")
              : module.chat.availability === "waiting" ? tr("projects.waitingFirstMessageExport")
                : tr("projects.refreshingEvery5S", module.chat.updatedAt ? ` · Export du ${new Date(module.chat.updatedAt).toLocaleString(LOCALE)}` : "")}
          </small>
        </>}
        {module.deviceBuild && <ModuleDeviceBuild module={module} onBuild={onBuild} onRefreshBuilds={onRefreshBuilds} />}
        {runLabel && (module.chat ? <details className="tgc-technical"><summary>{tr("projects.technicalLog")}{" "}{latestAction?.label || tr("projects.action")}</summary><pre>{runLabel}</pre></details>
          : <small className={`module-run ${latestRun?.state || "running"}`}>{runLabel}</small>)}
      </div>
    </details>
  );
}
