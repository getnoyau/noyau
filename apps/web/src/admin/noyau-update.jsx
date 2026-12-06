// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "../lazy-markdown.jsx";
import { LOCALE, tr, trCount, trKey } from "../i18n.js";
import { openAdminSection } from "../shell/settings-sections.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Copy } from "../exposure-panel.jsx";
import { AdminSkeleton } from "./admin-skeleton.jsx";
import { friendlyError } from "./friendly-error.js";
import { agentSummary } from "./admin-summary.js";
import { setUpdateAvailability } from "./update-store.js";
import { cancelledByUser } from "../passkeys/passkey-client.js";
import "./noyau-update.css";

const STEP_LABELS = {
  checks: trKey("admin.checks"), fetch: trKey("admin.fetchingTag"), verify: trKey("admin.verifyingSignature"),
  backup: trKey("admin.backingUpData"), prepare: trKey("admin.copyingVersion"), deps: trKey("admin.dependencies"),
  build: trKey("admin.buildingInterface"), switch: trKey("admin.switchOver"), restart: trKey("admin.restartNoun"),
  health: trKey("admin.healthCheck"), rollback: trKey("admin.rollingBackPreviousVersion"),
};
const POLL_MS = 1500;
const PAGE_LOADED = Date.now();
// Résultat à montrer : en cours, fini pendant que la page est ouverte, ou échec de moins de 24 h.
function showStatus(status) {
  if (!status) return false;
  if (status.state === "running") return true;
  const finished = Date.parse(status.finishedAt || "") || 0;
  return finished >= PAGE_LOADED - 5000 || (status.state !== "done" && Date.now() - finished < 24 * 3600_000);
}
const when = (value) => (value ? new Date(value).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : "");

// Notes de version : markdown sans HTML ni images (pas de pixel de suivi), liens ouverts à part.
const NOTE_COMPONENTS = { a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" /> };
export function ReleaseNotes({ text }) {
  if (!text?.trim()) return <p className="nyupd-muted">{tr("admin.noNotesRelease")}</p>;
  return <div className="nyupd-notes"><Markdown skipHtml disallowedElements={["img"]} unwrapDisallowed components={NOTE_COMPONENTS}>{text}</Markdown></div>;
}

/** Bandeau discret de la vue d'ensemble : seulement quand une version plus récente existe. */
export function UpdateBanner({ api }) {
  const [state, setState] = useState(null);
  useEffect(() => { api("/api/admin/update").then((data) => { setState(data); setUpdateAvailability(data); }, () => {}); }, [api]);
  if (!state?.available) return null;
  return <button type="button" className="nyupd-banner" onClick={() => openAdminSection("mise-a-jour")}>
    <span className="nyupd-dot" aria-hidden="true" />
    <span>{tr("admin.noyauAvailable", state.latest.version)}</span>
    <small>{tr("admin.haveSeeWhatsNew", state.current)}</small>
  </button>;
}

function Progress({ status }) {
  const steps = (status.steps || []).filter((step) => step.state !== "pending" || status.state === "running");
  return <ol className="nyupd-steps" aria-live="polite">
    {steps.map((step) => <li key={step.id} className={step.state}>
      <span className="nyupd-step-mark" aria-hidden="true" />
      <span>{STEP_LABELS[step.id] ? tr(STEP_LABELS[step.id]) : step.id}</span>
      {step.detail && step.state !== "running" && <small>{step.detail}</small>}
    </li>)}
  </ol>;
}

function Outcome({ status, onReload }) {
  if (status.state === "running") return null;
  if (status.state === "done") return <div className="nyupd-outcome ok" role="status"><strong>{tr("admin.noyauInstalled", status.to)}</strong><span>{tr("admin.reloadPageUseNewVersion")}</span><button type="button" className="nyadm-primary" onClick={onReload}>{tr("common.reload")}</button></div>;
  return <div className="nyupd-outcome danger" role="alert">
    <strong>{status.state === "rolled-back" ? tr("admin.failedRolledBackNoyau", status.from) : tr("admin.updateNotApplied", status.to)}</strong>
    <span>{status.error}</span>
    <small>{status.state === "rolled-back" ? tr("admin.previousVersionRunningAgainDetails") : tr("admin.nothingChangedDetailsLog")}</small>
  </div>;
}

function Confirm({ api, data, sessions, onStarted }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = agentSummary(sessions).working;
  const start = async (proof) => {
    setBusy(true); setError("");
    try {
      const result = await api("/api/admin/update/apply", { method: "POST", body: JSON.stringify({ version: data.latest.version, ...proof }) });
      setPassword(""); setOpen(false);
      onStarted(result.status);
    } catch (failure) { setError(friendlyError(failure, tr)); } finally { setBusy(false); }
  };
  const withPasskey = async () => {
    setBusy(true); setError("");
    try {
      const prepared = await api("/api/admin/update/confirm/options", { method: "POST", body: "{}" });
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const response = await startAuthentication({ optionsJSON: prepared.options });
      await start({ passkey: { challengeId: prepared.challengeId, response } });
    } catch (failure) { if (!cancelledByUser(failure)) setError(friendlyError(failure, tr)); setBusy(false); }
  };
  if (!open) return <div className="nyupd-actions">
    <button type="button" className="nyadm-primary" onClick={() => setOpen(true)}>{tr("admin.update", data.latest.version)}</button>
  </div>;
  return <form className="nyupd-confirm" onSubmit={(event) => { event.preventDefault(); if (password) void start({ password }); }}>
    {working > 0 && <p className="nyupd-warn" role="alert">{trCount(working, "admin.agentWorkRestartCutsOff", "admin.agentsWorkRestartCutsOff")}</p>}
    <p>{tr("admin.noyauWillUnavailableOneTwo")}</p>
    {data.confirm?.password && <label className="nyadm-field">{tr("admin.confirmPassword")}<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus /></label>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    <div className="nyupd-actions">
      {data.confirm?.password && <button type="submit" className="nyadm-primary" disabled={!password || busy}>{busy ? tr("common.starting") : tr("admin.confirmUpdate")}</button>}
      {data.confirm?.passkeys > 0 && <button type="button" className={data.confirm?.password ? "nyadm-ghost" : "nyadm-primary"} disabled={busy} onClick={withPasskey}>{tr("admin.confirmPasskey")}</button>}
      <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => { setOpen(false); setError(""); setPassword(""); }}>{tr("common.cancel")}</button>
    </div>
    {!data.confirm?.password && !data.confirm?.passkeys && <p className="nyupd-muted">{tr("admin.accountHasNeitherPasswordNor")}</p>}
  </form>;
}

// Raisons envoyées en français par le serveur (release-update.js installKind) : traduites ici.
const KIND_REASONS = {
  docker: trKey("admin.noyauRunsContainerBuiltClone"),
  npx: trKey("admin.noyauStartedNpxStopThen"),
  package: trKey("admin.folderNotGitRepositoryReinstall"),
  git: trKey("admin.dataInsideApplicationFolderSwitch"),
};
function reasonText(install) {
  if (install.kind === "git-other") return install.origin ? tr("admin.folderTracksNotOfficialRepository", install.origin) : tr("admin.folderTracksNoRemoteRepository");
  return KIND_REASONS[install.kind] ? tr(KIND_REASONS[install.kind]) : install.reason;
}

function NotInPlace({ install }) {
  return <div className="nyupd-manual">
    <p>{reasonText(install)}</p>
    {install.command && <Copy block>{install.command}</Copy>}
  </div>;
}

/** Section Administration > Mise à jour. */
export function UpdatePanel({ api, sessions, onFinished }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const timer = useRef(null);
  const apply = useCallback((next) => { setData(next); setUpdateAvailability(next); if (next.status) setStatus(next.status); }, []);
  useEffect(() => { api("/api/admin/update").then(apply, (failure) => setError(friendlyError(failure, tr))); }, [api, apply]);
  // Pendant la mise à jour : le serveur redémarre, les lectures échouent un moment, on continue.
  useEffect(() => {
    if (status?.state !== "running") return undefined;
    timer.current = setTimeout(() => { api("/api/admin/update/status").then((next) => setStatus(next.status || status), () => setStatus({ ...status })); }, POLL_MS);
    return () => clearTimeout(timer.current);
  }, [api, status]);
  // Fin du travail : relire l'état pour retirer l'annonce de la version désormais installée.
  const finished = status && status.state !== "running" ? status.state : "";
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  useEffect(() => { if (finished) { api("/api/admin/update").then(apply, () => {}); finishedRef.current?.(); } }, [api, apply, finished]);
  const check = async () => {
    setChecking(true); setError("");
    try { apply(await api("/api/admin/update/check", { method: "POST", body: "{}" })); } catch (failure) { setError(friendlyError(failure, tr)); } finally { setChecking(false); }
  };
  const save = async (change) => {
    setSaving(true); setError("");
    try { apply(await api("/api/admin/update/settings", { method: "PUT", body: JSON.stringify(change) })); } catch (failure) { setError(friendlyError(failure, tr)); } finally { setSaving(false); }
  };
  if (!data) return <section className="panel nyadm-card">{error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="rows" count={3} />}</section>;
  const { settings, latest, install } = data;
  const running = status?.state === "running";
  return <div className="nyadm">
    <section className="panel nyadm-card nyupd">
      <header className="nyadm-head">
        <div>
          <strong>{data.available ? tr("admin.noyauAvailable", latest.version) : tr("common.noyau2", data.current)}</strong>
          <p>{!settings.enabled ? tr("admin.checkingNewVersionsTurnedOff")
            : data.available ? tr("admin.havePublished", data.current, when(latest.publishedAt) || "—")
              : data.checkedAt ? tr("admin.upDateLastChecked", when(data.checkedAt)) : tr("admin.notCheckedYet")}</p>
        </div>
        {settings.enabled && <button type="button" className="nyadm-ghost" disabled={checking || running} onClick={check}>{checking ? tr("common.verifying") : tr("admin.checkNow")}</button>}
      </header>
      {error && <p className="nyadm-error" role="alert">{error}</p>}
      {data.error && settings.enabled && <p className="nyupd-muted nyupd-pad">{tr("admin.lastCheckFailed", data.error)}</p>}
      {showStatus(status) && <div className="nyupd-pad">
        {running && <p className="nyupd-live">{tr("admin.updatingNoyau", status.to)}</p>}
        <Progress status={status} />
        <Outcome status={status} onReload={() => window.location.reload()} />
      </div>}
      {data.available && !running && <div className="nyupd-pad">
        <div className="nyupd-release-head">
          <strong>{latest.name}</strong>
          {latest.prerelease && <span className="nyadm-chip">{tr("admin.beta")}</span>}
          {latest.url && <a href={latest.url} target="_blank" rel="noopener noreferrer">{tr("admin.viewGithub")}</a>}
        </div>
        <ReleaseNotes text={latest.notes} />
        {install.inPlace && install.service ? <Confirm api={api} data={data} sessions={sessions} onStarted={setStatus} />
          : install.inPlace ? <NotInPlace install={{ reason: tr("admin.noyauIsntRunningServiceRun"), command: "noyau update" }} />
            : <NotInPlace install={install} />}
      </div>}
    </section>
    <section className="panel nyadm-card">
      <header className="nyadm-head"><div><strong>{tr("admin.newVersionCheck")}</strong>
        <p>{tr("admin.noyauAsksGithubLatestRelease", settings.repo)}</p></div>
        <button type="button" role="switch" aria-checked={settings.enabled} aria-label={tr("admin.checkNewVersions")} disabled={saving || settings.lockedByEnv} className={`ny-switch nyupd-switch${settings.enabled ? " on" : ""}`} onClick={() => save({ enabled: !settings.enabled })}><span aria-hidden="true" /></button>
      </header>
      {settings.lockedByEnv && <p className="nyupd-muted nyupd-pad">{tr("admin.turnedOffNoyauUpdateCheck")}</p>}
      <div className="nyupd-row">
        <div><strong>{tr("common.channel")}</strong><small>{tr("admin.betaAlsoOffersPrereleasesWhich")}</small></div>
        <MenuSelect className="setting-select" value={settings.channel} disabled={saving || !settings.enabled} label={tr("admin.updateChannel")} onChange={(channel) => save({ channel })}
          options={[{ value: "stable", label: tr("admin.stable") }, { value: "beta", label: tr("admin.beta") }, { value: "development", label: tr("admin.development") }]} />
      </div>
    </section>
  </div>;
}
