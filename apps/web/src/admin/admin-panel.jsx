// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { cachedApi, clearAdminCache, useCachedSync } from "./admin-cache.js";
import { AdminSkeleton } from "./admin-skeleton.jsx";
import { AppIcon } from "../app-icon.jsx";
import "../admin-center.css";
// admin-center's stylesheets must precede admin-panel.css in the cascade, as they did when it was its own chunk.
import { AccessPanel, AdminLoading, AuditPanel, SessionsPanel, SharesPanel, UsersPanel, useAdminData } from "../admin-center.jsx";
import "./admin-panel.css";
import { LOCALE, tr, trKey, trCount } from "../i18n.js";
import { ToolImportCard } from "./tool-import-card.jsx";
import { OidcSsoPanel } from "./oidc-sso-panel.jsx";
import { OwnAgentIsolationCard } from "./own-agent-isolation-card.jsx";
import { GoogleClientPanel } from "./google-client-panel.jsx";
import { SettingsLayout, SettingsSection, openAdminSection, openSettingsSection } from "../shell/settings-sections.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { compactRelativeTime } from "../shell/relative-time.js";
import { setModules } from "../app-modules.js";
import EnginesPanel from "../admin-engines.jsx";
import { EngineSettings } from "../engine-controls.jsx";
import { StorageDetails } from "../storage-details.jsx";
import { formatKb } from "../format-kb.js";
import { Copy } from "../exposure-panel.jsx";
import { friendlyError, withFriendlyErrors } from "./friendly-error.js";
import { accountSummary, agentSummary, backupCommand, diskSummary, formatUptime, quotaSummary } from "./admin-summary.js";
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { UpdateBanner, UpdatePanel } from "./noyau-update.jsx";
import { PluginUpdatesCard } from "./plugin-updates.jsx";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";
import { useUpdateAvailability } from "./update-store.js";

const PluginManager = React.lazy(() => import("../plugins/manager.jsx"));
const GatewaySettings = React.lazy(() => import("../gateway-settings.jsx"));
const ExposurePanel = React.lazy(() => import("../exposure-panel.jsx"));
const NoyauHomePanel = React.lazy(() => import("../noyau-home-panel.jsx"));
const NoyauConnectCard = React.lazy(() => import("../noyau-home-panel.jsx").then((module) => ({ default: module.NoyauConnectCard })));
const ServerSettings = React.lazy(() => import("../server-settings.jsx"));
const OllamaPanel = React.lazy(() => import("../admin-ollama.jsx"));

const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("common.justNow"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") }) : "");
const lazy = (node, kind = "panel", count = 3) => <React.Suspense fallback={<AdminSkeleton kind={kind} count={count} />}>{node}</React.Suspense>;

function useJson(api, path) {
  const [state, setState] = useState({ data: null, error: "" });
  useCachedSync(path, (data) => setState({ data, error: "" }));
  const load = useCallback(() => api(path).then((data) => setState({ data, error: "" }), (failure) => setState((current) => ({ data: current.data, error: friendlyError(failure, tr) }))), [api, path]);
  useEffect(() => { void load(); }, [load]);
  return { ...state, reload: load };
}

function Tile({ label, value, detail, level = "", section, children }) {
  // Value not known yet: skeleton bar sized like the number, the tile keeps its height.
  const shown = value ?? <span className="nysk-bar nyadm-tile-wait" aria-label={tr("common.loading")} />;
  const body = <><span className="nyadm-tile-label">{label}</span><strong className="nyadm-tile-value">{shown}</strong><small title={typeof detail === "string" ? detail : undefined}>{detail || "\u00a0"}</small>{children}</>;
  return section
    ? <button type="button" className={`nyadm-tile ${level}`} onClick={() => openAdminSection(section)}>{body}</button>
    : <div className={`nyadm-tile ${level}`}>{body}</div>;
}

const HEALTH_REFRESH_MS = 30_000;
const memorySize = (mb) => formatKb(mb * 1024);

// The machine is short of memory: what is left, and what holds the rest.
function MemoryBanner({ machine }) {
  if (!machine || machine.level === "ok" || !machine.totalMb) return null;
  const isCritical = machine.level === "critical";
  const consumers = machine.consumers.map((entry) => [entry.agentName ? `${entry.name} (${entry.agentName})` : entry.name, memorySize(entry.memoryMb), entry.swapMb ? tr("admin.memoryInSwap", memorySize(entry.swapMb)) : ""].filter(Boolean).join(" "));
  return <Banner className="nyadm-memory" tone={isCritical ? "error" : "warning"} title={isCritical ? tr("admin.memoryCritical") : tr("admin.memoryTight")}>
    {tr("admin.memoryLeft", memorySize(machine.availableMb), memorySize(machine.totalMb), machine.swapUsedPercent)}
    {consumers.length > 0 && <> {tr("admin.memoryLargest", consumers.join(", "))}</>}
  </Banner>;
}

function Overview({ api, data, sessions, quotas, onUsage }) {
  const system = useJson(api, "/api/admin/system");
  const storage = useJson(api, "/api/system/storage");
  const engines = useJson(api, "/api/engines");
  const health = useJson(api, "/api/health");
  const reloadHealth = health.reload;
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void reloadHealth(); }, HEALTH_REFRESH_MS);
    return () => clearInterval(timer);
  }, [reloadHealth]);
  const [version, setVersion] = useState(null);
  useEffect(() => { fetch("/version.json", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).then(setVersion).catch(() => {}); }, []);
  const accounts = accountSummary(data?.users || []);
  const agents = agentSummary(sessions);
  const disk = diskSummary(storage.data?.disk);
  const quotaRows = quotaSummary(quotas);
  const updates = (engines.data?.engines || []).filter((engine) => engine.available);
  const startedAt = system.data?.startedAt;
  return <div className="nyadm-overview">
    <UpdateBanner api={api} />
    <MemoryBanner machine={health.data?.machine} />
    <div className="nyadm-tiles">
      <Tile label={tr("admin.health")} value={system.error ? tr("admin.unreachable") : startedAt ? tr("common.running") : null} level={system.error ? "danger" : startedAt ? "ok" : ""}
        detail={system.error || (startedAt ? tr("admin.for", formatUptime(Date.now() - startedAt)) : "")} />
      <Tile label={tr("admin.accounts")} value={data ? accounts.active : null} section="comptes"
        detail={data && [trCount(accounts.admins, "admin.administrator", "admin.administrators"), accounts.pending ? tr("admin.approve", accounts.pending) : "", accounts.disabled ? trCount(accounts.disabled, "admin.suspended", "admin.suspendedPlural") : ""].filter(Boolean).join(" · ")}
        level={accounts.pending ? "warn" : ""} />
      <Tile label={tr("common.agents")} value={sessions ? agents.total : null} detail={!sessions ? "" : agents.working ? tr("admin.working", agents.working) : tr("admin.noneWorking")} level={agents.working ? "live" : ""} />
      <Tile label={tr("admin.disk")} value={disk ? `${disk.percent} %` : storage.error ? "—" : null} section="stockage" level={disk?.level === "ok" ? "" : disk?.level || ""}
        detail={disk ? tr("admin.free", formatKb(disk.availableKb), formatKb(disk.totalKb)) : storage.error}>
        <span className="nyadm-meter" aria-hidden="true"><i style={{ width: `${disk?.percent || 0}%` }} /></span>
      </Tile>
      <Tile label={tr("admin.updates")} value={engines.data ? (updates.length ? updates.length : tr("common.upDate")) : engines.error ? "—" : null} section="moteurs" level={updates.length ? "warn" : ""}
        detail={engines.error || (updates.length ? updates.map((engine) => `${engine.label} ${engine.latest}`).join(" · ") : tr("common.agentEngines"))} />
    </div>
    <Card className="nyadm-card" title={tr("admin.engineQuotas")} description={tr("admin.remainingShareEachEnginesTightest")}
      actions={onUsage && <Button onClick={onUsage}>{tr("common.usageCosts")}</Button>}>
      {quotaRows.length ? <ul className="nyadm-quotas">
        {quotaRows.map((row) => <li key={row.key} className={row.remaining < 15 ? "danger" : row.remaining < 35 ? "warn" : ""}>
          <span>{row.name}</span><span className="nyadm-meter" aria-hidden="true"><i style={{ width: `${row.remaining}%` }} /></span><b>{tr("common.left", row.remaining)}</b>
        </li>)}
      </ul> : quotas == null ? <AdminSkeleton kind="line" className="nyadm-quota-wait" /> : <p className="nyadm-empty">{tr("admin.noReadingYetArrivesSoon")}</p>}
    </Card>
    <ServerHealthCard health={health} />
    <Card className="nyadm-card" title={tr("common.installation")} description={tr("admin.versionMachineHostingNoyau")}>
      <dl className="nyadm-facts">
        <div><dt>{tr("admin.version")}</dt><dd>{version?.version || RUNNING_VERSION}</dd></div>
        <div><dt>{tr("common.machine")}</dt><dd>{system.data || system.error ? system.data?.hostname || "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
        <div><dt>{tr("common.system")}</dt><dd>{system.data || system.error ? system.data?.platform || "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
        <div><dt>{tr("admin.started")}</dt><dd>{startedAt ? new Date(startedAt).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : system.error ? "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
      </dl>
    </Card>
  </div>;
}

const TASK_LABELS = { "todo-triage": trKey("common.taskSorting"), "memory-backup": trKey("admin.memoryBackup") };
const delayLevel = (p99) => (p99 >= 200 ? "danger" : p99 >= 50 ? "warn" : "ok");

// GET /api/health: event loop, memory, queued writes, background jobs in backoff, interface errors, last crash.
function ServerHealthCard({ health }) {
  const data = health.data;
  const loop = data?.eventLoopDelayMs;
  const tasks = data?.background || [];
  const failing = tasks.filter((task) => task.failures > 0);
  const pending = data ? (data.writes?.json?.inFlight || 0) + (data.writes?.stores || 0) : 0;
  const fact = (value) => (data ? value : health.error ? "—" : <span className="nysk-bar nyadm-fact-wait" />);
  return <Card className="nyadm-card nyadm-health" aria-busy={!data && !health.error} title={tr("admin.serverHealth")} description={tr("admin.responsivenessMemoryPendingWritesBackground")}
    actions={data && <span className={`nyadm-badge ${failing.length ? "warn" : "ok"}`}>{failing.length ? trCount(failing.length, "admin.failingJob", "admin.failingJobs") : tr("admin.allGood")}</span>}>
    {health.error && <p className="nyadm-error" role="alert">{health.error}</p>}
    <dl className="nyadm-facts">
      <div><dt>{tr("admin.eventLoopDelayP99")}</dt><dd>{fact(loop ? <span className={`nyadm-health-value ${delayLevel(loop.p99)}`}>{tr("admin.ms", loop.p99)}</span> : "—")}</dd></div>
      <div><dt>{tr("admin.memoryRss")}</dt><dd>{fact(data?.memory ? formatKb(Math.round(data.memory.rss / 1024)) : "—")}</dd></div>
      <div><dt>{tr("admin.pendingWrites")}</dt><dd>{fact(String(pending) + (data?.writes?.json?.failures ? ` · ${trCount(data.writes.json.failures, "admin.failure", "admin.failures")}` : ""))}</dd></div>
      <div><dt>{tr("admin.interfaceErrors")}</dt><dd>{fact(data?.clientErrors?.total ? `${data.clientErrors.total} · ${data.clientErrors.recent[0]?.message || ""}` : tr("admin.noneFeminine"))}</dd></div>
      <div><dt>{tr("admin.lastCrash")}</dt><dd>{fact(data?.lastCrash ? `${ago(data.lastCrash.at)} · ${data.lastCrash.message}` : tr("admin.none"))}</dd></div>
    </dl>
    {tasks.length > 0 && <ul className="nyadm-attempts nyadm-health-tasks">
      {tasks.map((task) => {
        const retry = task.nextAttemptAt ? Date.parse(task.nextAttemptAt) - Date.now() : 0;
        return <li key={task.name}>
          <span className={`nyadm-badge ${task.failures ? "warn" : task.lastOkAt ? "ok" : ""}`}>{task.failures ? tr("common.failedState") : task.lastOkAt ? tr("common.ok") : tr("common.pending")}</span>
          <span className="nyadm-attempt-main">
            <strong>{TASK_LABELS[task.name] ? tr(TASK_LABELS[task.name]) : task.label}</strong>
            <small>{task.failures ? [trCount(task.failures, "admin.failureRow", "admin.failuresRow"), task.lastError, retry > 0 ? tr("admin.retryingMin", Math.max(1, Math.round(retry / 60_000))) : ""].filter(Boolean).join(" · ") : task.skipped ? trCount(task.skipped, "admin.runSkippedDuringPause", "admin.runsSkippedDuringPause") : tr("admin.noRecentFailure")}</small>
          </span>
          <time dateTime={task.lastOkAt || task.lastFailureAt || undefined}>{ago(task.failures ? task.lastFailureAt : task.lastOkAt)}</time>
        </li>;
      })}
    </ul>}
  </Card>;
}

const ROLE_MODULE_ROWS = [["projects", trKey("common.projects"), trKey("admin.foldersSharedFilesAgentMap")], ["todos", trKey("common.tasks"), trKey("admin.eachAccountsTaskListsTask")], ["notes", trKey("common.notes"), trKey("admin.notebooksSharedNotes")]];

function ModulesPanel({ api }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => { api("/api/config/modules").then(setState, (failure) => setError(friendlyError(failure, tr))); }, [api]);
  const save = async (id, body) => {
    setBusy(id); setError("");
    try {
      const result = await api("/api/config/modules", { method: "PUT", body: JSON.stringify(body) });
      setState(result);
      setModules(result.modules);
    } catch (failure) { setError(friendlyError(failure, tr)); } finally { setBusy(""); }
  };
  const audience = () => [{ value: "members", label: tr("common.everyone") }, { value: "admins", label: tr("admin.administratorsOnlyShort") }];
  return <Card className="nyadm-card" title={tr("admin.coreModules")} description={tr("admin.offWholeInstallationWhomCalendar")}>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!state ? !error && <AdminSkeleton kind="list" count={4} /> : <div className="nyadm-modules">
      {ROLE_MODULE_ROWS.map(([id, label, hint]) => {
        const on = state.instance?.[id] !== false;
        return <article key={id} className="nyadm-module" data-module={id}>
          <div><strong>{tr(label)}</strong><small>{tr(hint)}</small></div>
          <MenuSelect className="nyadm-module-audience" value={state.roles?.[id] || "members"} disabled={!on || busy === id} label={tr("admin.whoSees", tr(label))} options={audience()} onChange={(value) => save(id, { roles: { [id]: value } })} />
          <Switch checked={on} label={tr("common.turn", tr(label))} disabled={busy === id} onChange={() => save(id, { modules: { [id]: !on } })} />
        </article>;
      })}
    </div>}
  </Card>;
}

const OUTCOME = { ok: [trKey("admin.succeededFeminine"), "ok"], failed: [trKey("admin.refused"), "warn"], blocked: [trKey("admin.blocked"), "danger"] };
const REASON = { invalid: trKey("admin.wrongPasswordUsername"), disabled: trKey("admin.accountSuspended"), pending: trKey("admin.signUpAwaitingApproval"), locked: trKey("admin.tooManyAttempts") };

function LoginAttemptsPanel({ api }) {
  const { data, error } = useJson(api, "/api/admin/login-attempts?limit=100");
  const [onlyFailures, setOnlyFailures] = useState(true);
  const attempts = (data?.attempts || []).filter((entry) => !onlyFailures || entry.outcome !== "ok");
  const summary = data?.summary;
  return <Card className="nyadm-card" title={tr("admin.signAttempts")} description={summary ? trCount(summary.addresses, "admin.last24HoursSucceededRefused", "admin.last24HoursSucceededRefusedBlocked", summary.ok, summary.failed, summary.blocked) : tr("admin.failuresBlocksSinceNoyauLast")}
    actions={<span className="nyadm-check">{tr("admin.failuresOnly")}<Switch checked={onlyFailures} onChange={setOnlyFailures} label={tr("admin.failuresOnly")} /></span>}>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data && (attempts.length ? <ol className="nyadm-attempts">
      {attempts.slice(0, 40).map((entry, index) => {
        const [label, level] = OUTCOME[entry.outcome] || OUTCOME.failed;
        return <li key={`${entry.at}-${index}`}>
          <span className={`nyadm-badge ${level}`}>{tr(label)}</span>
          <span className="nyadm-attempt-main"><strong>{entry.identifier || tr("common.recoveryKey")}</strong><small>{[entry.address, entry.reason && REASON[entry.reason] ? tr(REASON[entry.reason]) : ""].filter(Boolean).join(" · ")}</small></span>
          <time dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString(LOCALE)}>{ago(entry.at)}</time>
        </li>;
      })}
    </ol> : <p className="nyadm-empty">{onlyFailures ? tr("admin.noFailuresSinceLastStart") : tr("admin.noSignInsSinceLast")}</p>)}
  </Card>;
}

function PasskeysNote() {
  return <Card className="nyadm-card nyadm-card-solo">
    <SettingsRow label={tr("admin.passkeys")} hint={tr("admin.everyoneAddsRemovesTheirOwn")}>
      <Button onClick={() => { openSettingsSection("compte"); window.dispatchEvent(new CustomEvent("noyau:open-view", { detail: "settings" })); }}>{tr("admin.myPasskeys")}</Button>
    </SettingsRow>
  </Card>;
}

function BackupCard({ api }) {
  const { data } = useJson(api, "/api/admin/system");
  const command = backupCommand(data?.dataDir);
  return <Card className="nyadm-card" title={tr("common.backups")} description={tr("admin.noyauDoesNotBackItself")}>
    <dl className="nyadm-facts">
      <div><dt>{tr("admin.dataFolder")}</dt><dd><code>{data?.dataDir || "…"}</code></dd></div>
      <div><dt>{tr("admin.holds")}</dt><dd>{tr("admin.accountsSettingsConversationsNotesTasks")}</dd></div>
      <div><dt>{tr("admin.separately")}</dt><dd>{tr("admin.projectsCodeStaysTheirGit")}</dd></div>
    </dl>
    {command && <div className="nyadm-backup-command"><small>{tr("admin.datedArchiveRunMachineNoyau")}</small><Copy block>{command}</Copy></div>}
  </Card>;
}

// Agents run under a separate Unix user: status only, enabling needs root once (scripts/enable-agent-user.sh).
const AGENT_USER_STATE = {
  active: [trKey("common.active"), "ok"],
  down: [trKey("admin.serviceUnreachable"), "danger"],
  error: [trKey("admin.unreadableConfiguration"), "danger"],
  off: [trKey("common.disabled"), ""],
};
const AGENT_USER_REASON = {
  "not-configured": trKey("admin.agentsRunSameUserNoyau"),
  "forced-off": trKey("admin.configuredButTurnedOffNoyau"),
  disabled: trKey("admin.configuredButDisabledConfigurationFile"),
  "other-user": trKey("admin.configuredDifferentUserThanOne"),
};

function AgentUserCard({ api }) {
  const { data, error } = useJson(api, "/api/system/agent-user");
  const state = !data ? null : data.mode === "error" ? "error" : data.mode !== "isolated" ? "off" : data.active ? "active" : "down";
  const [label, level] = state ? AGENT_USER_STATE[state] : [];
  return <Card className="nyadm-card" aria-busy={!data && !error} title={tr("admin.separateUserAgents")} description={tr("admin.agentsCommandsRunProjectsUse")}
    actions={state && <span className={`nyadm-badge ${level}`}>{tr(label)}</span>}>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <>
      <dl className="nyadm-facts">
        {state === "off" && <div><dt>{tr("common.today")}</dt><dd>{tr(AGENT_USER_REASON[data.reason] || AGENT_USER_REASON["not-configured"])}</dd></div>}
        {state === "error" && <div><dt>{tr("admin.agentsBlocked")}</dt><dd>{tr("admin.fileExistsButCannotUsed", data.configFile)}</dd></div>}
        {state === "down" && <div><dt>{tr("common.checkReset")}</dt><dd>{tr("admin.noyauAgentServiceDoesNot")}</dd></div>}
        {data.user && <div><dt>{tr("common.user")}</dt><dd><code>{data.user}</code>{data.uid ? ` (uid ${data.uid})` : ""}</dd></div>}
        {data.enabledAt && <div><dt>{tr("common.enabled")}</dt><dd>{new Date(data.enabledAt).toLocaleString(LOCALE)}</dd></div>}
      </dl>
      <div className="nyadm-backup-command">
        <small>{state === "off" ? tr("admin.turnRunOnceRootMachine") : tr("admin.goBackRootThenRestart")}</small>
        <Copy block>{state === "off" ? data.enableCommand : data.disableCommand}</Copy>
      </div>
    </>}
  </Card>;
}

const SANDBOX_REASON = {
  missing: trKey("admin.bubblewrapNotInstalledGitHooks"),
  refused: trKey("admin.bubblewrapInstalledButSystemDenies"),
  platform: trKey("admin.commandIsolationOnlyAvailableLinux"),
  "forced-off": trKey("admin.turnedOffNoyauCommandSandbox"),
};

// SEC-04: bwrap around commands of untrusted projects; its absence is a warning, never a blocker.
function CommandSandboxCard({ api }) {
  const { data, error } = useJson(api, "/api/system/command-sandbox");
  const state = !data ? null : data.available ? "active" : data.reason === "agent-user" ? "runner" : "off";
  const badge = { active: [tr("common.on"), "ok"], runner: [tr("admin.separateUser"), "ok"], off: [tr("admin.unavailable"), "warn"] }[state] || [];
  return <Card className="nyadm-card command-sandbox-card" aria-busy={!data && !error} title={tr("admin.projectCommandIsolation")} description={tr("admin.projectsGitHooksScriptsPreviews")}
    actions={state && <span className={`nyadm-badge ${badge[1]}`}>{badge[0]}</span>}>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <>
      <dl className="nyadm-facts">
        {state === "off" && <div><dt>{tr("common.warning")}</dt><dd>{tr(SANDBOX_REASON[data.reason] || SANDBOX_REASON.missing)}</dd></div>}
        <div><dt>{tr("admin.isolatedProjects")}</dt><dd>{data.isolated}</dd></div>
        <div><dt>{tr("admin.trustedProjects")}</dt><dd>{data.trusted}</dd></div>
      </dl>
      {state === "off" && (data.reason === "missing" || !data.reason) && <div className="nyadm-backup-command">
        <small>{tr("admin.installDebianUbuntuThenRestart")}</small>
        <Copy block>{data.installCommand}</Copy>
      </div>}
    </>}
  </Card>;
}

function PowerModeAdminCard({ api }) {
  const [power, setPower] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("/api/system/power").then((res) => { if (active) setPower(res); }).catch(() => {});
    return () => { active = false; };
  }, [api]);
  const toggle = async () => {
    if (!power || busy) return;
    const nextEnabled = power.featureEnabled === false;
    setBusy(true); setError("");
    try {
      const res = await api("/api/system/power/schedule", { method: "PATCH", body: JSON.stringify({ featureEnabled: nextEnabled }) });
      setPower((prev) => ({ ...prev, featureEnabled: res.schedule?.featureEnabled !== false }));
    } catch (err) {
      setError(err.message || tr("common.actionFailed"));
    } finally {
      setBusy(false);
    }
  };
  const enabled = power?.featureEnabled !== false;
  return <Card className="nyadm-card nyadm-card-solo">
    <SettingsRow label={tr("admin.ecoSleepMode")} hint={tr("admin.enableDisableManualNightlyEco")}>
      <Switch checked={enabled} disabled={!power || busy} onChange={toggle} label={tr("admin.ecoSleepMode")} />
    </SettingsRow>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
  </Card>;
}

export default function AdminPanel({ api: rawApi, profile, profileId, onProfilesChanged, sessions, quotas, onUsage, onView }) {
  const api = useMemo(() => cachedApi(withFriendlyErrors(rawApi, tr)), [rawApi]);
  useEffect(() => clearAdminCache, [profileId]);
  const { data, error, load, changed } = useAdminData(api, onProfilesChanged);
  const update = useUpdateAvailability();
  const isAdmin = Boolean(profile?.primary || profile?.role === "admin");
  useEffect(() => {
    const onOpen = (event) => onView?.(event.detail);
    window.addEventListener("noyau:open-view", onOpen);
    return () => window.removeEventListener("noyau:open-view", onOpen);
  }, [onView]);
  if (profile && !isAdmin) return <Card className="nyadm-card nyadm-denied" title={tr("admin.administratorsOnly")} description={tr("admin.accountCannotAccessInstallationsAdministration")} actions={<Button onClick={() => onView?.("settings")}>{tr("admin.backSettingsVerb")}</Button>} />;
  const ready = (render) => (data ? render() : <AdminLoading error={error} />);
  const group = { instance: tr("admin.installation"), people: tr("admin.people"), engines: tr("admin.engines"), system: tr("common.system") };
  return <SettingsLayout scope="admin" title={tr("common.administration")} className="ny-admin"
    labels={{ search: tr("admin.searchAdministration"), searchLabel: tr("admin.searchAdministration"), nav: tr("admin.administrationSections"), empty: tr("admin.nothingMatches"), back: tr("admin.backAdministration") }}>
    <SettingsSection id="apercu" group={group.instance} title={tr("admin.overview")} description={tr("admin.healthAccountsAgentsQuotasDisk")} bare>
      <Overview api={api} data={data} sessions={sessions} quotas={quotas} onUsage={onUsage} />
    </SettingsSection>
    <SettingsSection id="comptes" group={group.people} title={tr("admin.accounts")} description={tr("admin.rolesPermissionsLimitsInvitationsSign")} bare>
      {ready(() => <div className="nyadm">
        <UsersPanel data={data} error={error} api={api} profileId={profileId} onChanged={changed} />
        <AccessPanel settings={data.settings} api={api} onChanged={load} />
        <OidcSsoPanel api={api} />
        <SharesPanel shares={data.shares} shareableAgents={data.shareableAgents} settings={data.settings} users={data.users} api={api} onChanged={load} />
      </div>)}
    </SettingsSection>
    <SettingsSection id="securite" group={group.people} title={tr("common.security")} description={tr("admin.sessionsSignedDevicesPasskeysSign")} bare>
      {ready(() => <div className="nyadm">
        <SessionsPanel sessions={data.sessions} api={api} onChanged={load} />
        <LoginAttemptsPanel api={api} />
        <OwnAgentIsolationCard api={api} useJson={useJson} />
        <AgentUserCard api={api} />
        <CommandSandboxCard api={api} />
        <PasskeysNote />
      </div>)}
    </SettingsSection>
    <SettingsSection id="journal" group={group.people} title={tr("common.log")} description={tr("admin.everyAdministrationActionTimestampedPermanent")} bare>
      {ready(() => <AuditPanel entries={data.audit} users={data.users} />)}
    </SettingsSection>
    <SettingsSection id="moteurs" group={group.engines} title={tr("admin.engines")} description={tr("admin.allowedEnginesInstallingUpdatingClaude")} bare>
      <div className="nyadm">
        <EnginesPanel api={api} />
        <div className="panel settings-list"><EngineSettings api={api} /></div>
      </div>
    </SettingsSection>
    <SettingsSection id="ollama" group={group.engines} title={tr("admin.ollama")} description={tr("admin.localModelsServedMachine")} bare>
      <div className="nyadm">{lazy(<OllamaPanel api={api} />)}</div>
    </SettingsSection>
    <SettingsSection id="passerelle" group={group.engines} title={tr("common.modelGateway")} description={tr("admin.providersModelsRulesKeysOpenai")} bare>
      {lazy(<GatewaySettings api={api} isAdmin />)}
    </SettingsSection>
    <SettingsSection id="modules" group={group.system} title={tr("admin.pluginsModules")} badge={update.plugins ? tr("admin.pluginUpdatesAvailable") : ""} description={tr("admin.whatInstallationOffersWhom")} bare>
      <div className="nyadm">
        <ModulesPanel api={api} />
        {lazy(<PluginManager api={api} />)}
      </div>
    </SettingsSection>
    <SettingsSection id="google" group={group.system} title="Google" description={tr("admin.googleDescription")} bare>
      <div className="nyadm"><GoogleClientPanel api={api} /></div>
    </SettingsSection>
    <SettingsSection id="connect" group={group.system} title="Noyau Connect" bare>
      <div className="nyadm">{lazy(<NoyauHomePanel api={api} unavailable={tr("admin.noyauConnectNotAvailableInstallation")} />, "rows", 2)}</div>
    </SettingsSection>
    <SettingsSection id="exterieur" group={group.system} title={tr("admin.remoteAccess")} description={tr("admin.noyauConnectRecommendedOtherMethods")} bare>
      <div className="nyadm">
        {lazy(<NoyauConnectCard api={api} onOpen={() => openAdminSection("connect")} />, "rows", 1)}
        <details className="nyadm-advanced" data-testid="xp-advanced">
          <summary><strong>{tr("admin.otherMethodsAdvanced")}</strong><small>{tr("admin.localNetworkVpnTunnelDirect")}</small><span className="nyadm-advanced-chevron"><AppIcon name="chevron-down" size={16} /></span></summary>
          <div className="nyadm-advanced-body">
            {lazy(<ExposurePanel api={api} recommend={false} />, "cards", 4)}
            <Card className="nyadm-card">{lazy(<ServerSettings api={api} />, "rows", 4)}</Card>
          </div>
        </details>
      </div>
    </SettingsSection>
    <SettingsSection id="mise-a-jour" group={group.system} title={tr("admin.updateNoun")} badge={update.available ? tr("admin.noyauAvailable", update.version) : ""} description={tr("admin.newNoyauVersionReleaseNotes")} bare>
      <div className="nyadm">
        <UpdatePanel api={api} sessions={sessions} onFinished={load} />
        <PluginUpdatesCard api={api} />
      </div>
    </SettingsSection>
    <SettingsSection id="stockage" group={group.system} title={tr("admin.storageBackups")} description={tr("admin.diskSpaceUsedWhatBack")} bare>
      <div className="nyadm">
        <Card className="nyadm-card nyadm-flat"><StorageDetails api={api} /></Card>
        <BackupCard api={api} />
        <PowerModeAdminCard api={api} />
        <ToolImportCard api={api} />
      </div>
    </SettingsSection>
  </SettingsLayout>;
}
