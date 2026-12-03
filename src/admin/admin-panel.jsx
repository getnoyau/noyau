// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { cachedApi, clearAdminCache, useCachedSync } from "./admin-cache.js";
import { AdminSkeleton } from "./admin-skeleton.jsx";
import "../admin-center.css";
import "./admin-panel.css";
import { LOCALE, tr, trKey, trCount } from "../i18n.js";
import { ToolImportCard } from "./tool-import-card.jsx";
import { SettingsLayout, SettingsSection, openAdminSection, openSettingsSection } from "../shell/settings-sections.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { compactRelativeTime } from "../shell/relative-time.js";
import { setModules } from "../app-modules.js";
import { AccessPanel, AdminLoading, AuditPanel, SessionsPanel, SharesPanel, UsersPanel, useAdminData } from "../admin-center.jsx";
import EnginesPanel from "../admin-engines.jsx";
import { EngineSettings } from "../engine-controls.jsx";
import { StorageDetails, formatKb } from "../storage-details.jsx";
import { Copy } from "../exposure-panel.jsx";
import { friendlyError, withFriendlyErrors } from "./friendly-error.js";
import { accountSummary, agentSummary, backupCommand, diskSummary, formatUptime, quotaSummary } from "./admin-summary.js";
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { UpdateBanner, UpdatePanel } from "./noyau-update.jsx";
import { useUpdateAvailability } from "./update-store.js";

const PluginManager = React.lazy(() => import("../plugin-manager.jsx"));
const GatewaySettings = React.lazy(() => import("../gateway-settings.jsx"));
const ExposurePanel = React.lazy(() => import("../exposure-panel.jsx"));
const NoyauHomePanel = React.lazy(() => import("../noyau-home-panel.jsx"));
const ServerSettings = React.lazy(() => import("../server-settings.jsx"));
const OllamaPanel = React.lazy(() => import("../admin-ollama.jsx"));

const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("à l'instant"), minute: tr("min"), hour: tr("h"), day: tr("j") }) : "");
const lazy = (node, kind = "panel", count = 3) => <React.Suspense fallback={<AdminSkeleton kind={kind} count={count} />}>{node}</React.Suspense>;

function useJson(api, path) {
  const [state, setState] = useState({ data: null, error: "" });
  useCachedSync(path, (data) => setState({ data, error: "" }));
  const load = useCallback(() => api(path).then((data) => setState({ data, error: "" }), (failure) => setState({ data: null, error: friendlyError(failure, tr) })), [api, path]);
  useEffect(() => { void load(); }, [load]);
  return { ...state, reload: load };
}

function Tile({ label, value, detail, level = "", section, children }) {
  // Valeur pas encore connue : barre de squelette à la taille du chiffre, la tuile garde sa hauteur.
  const shown = value ?? <span className="nysk-bar nyadm-tile-wait" aria-label={tr("Chargement…")} />;
  const body = <><span className="nyadm-tile-label">{label}</span><strong className="nyadm-tile-value">{shown}</strong><small>{detail || "\u00a0"}</small>{children}</>;
  return section
    ? <button type="button" className={`nyadm-tile ${level}`} onClick={() => openAdminSection(section)}>{body}</button>
    : <div className={`nyadm-tile ${level}`}>{body}</div>;
}

function Overview({ api, data, sessions, quotas, onUsage }) {
  const system = useJson(api, "/api/admin/system");
  const storage = useJson(api, "/api/system/storage");
  const engines = useJson(api, "/api/engines");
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
    <div className="nyadm-tiles">
      <Tile label={tr("Santé")} value={system.error ? tr("Injoignable") : startedAt ? tr("En marche") : null} level={system.error ? "danger" : startedAt ? "ok" : ""}
        detail={system.error || (startedAt ? tr("depuis {0}", formatUptime(Date.now() - startedAt)) : "")} />
      <Tile label={tr("Comptes")} value={data ? accounts.active : null} section="comptes"
        detail={data && [trCount(accounts.admins, "{0} administrateur", "{0} administrateurs"), accounts.pending ? tr("{0} à valider", accounts.pending) : "", accounts.disabled ? trCount(accounts.disabled, "{0} suspendu", "{0} suspendus") : ""].filter(Boolean).join(" · ")}
        level={accounts.pending ? "warn" : ""} />
      <Tile label={tr("Agents")} value={sessions ? agents.total : null} detail={!sessions ? "" : agents.working ? tr("{0} au travail", agents.working) : tr("Aucun au travail")} level={agents.working ? "live" : ""} />
      <Tile label={tr("Disque")} value={disk ? `${disk.percent} %` : storage.error ? "—" : null} section="stockage" level={disk?.level === "ok" ? "" : disk?.level || ""}
        detail={disk ? tr("{0} libres sur {1}", formatKb(disk.availableKb), formatKb(disk.totalKb)) : storage.error}>
        <span className="nyadm-meter" aria-hidden="true"><i style={{ width: `${disk?.percent || 0}%` }} /></span>
      </Tile>
      <Tile label={tr("Mises à jour")} value={engines.data ? (updates.length ? updates.length : tr("À jour")) : engines.error ? "—" : null} section="moteurs" level={updates.length ? "warn" : ""}
        detail={engines.error || (updates.length ? updates.map((engine) => `${engine.label} ${engine.latest}`).join(" · ") : tr("Moteurs d'agents"))} />
    </div>
    <section className="panel nyadm-card">
      <header className="nyadm-head"><div><strong>{tr("Quotas des moteurs")}</strong><p>{tr("Part restante de la fenêtre la plus serrée de chaque moteur.")}</p></div>
        {onUsage && <button type="button" className="nyadm-ghost" onClick={onUsage}>{tr("Consommation et coûts")}</button>}</header>
      {quotaRows.length ? <ul className="nyadm-quotas">
        {quotaRows.map((row) => <li key={row.key} className={row.remaining < 15 ? "danger" : row.remaining < 35 ? "warn" : ""}>
          <span>{row.name}</span><span className="nyadm-meter" aria-hidden="true"><i style={{ width: `${row.remaining}%` }} /></span><b>{tr("{0} % restants", row.remaining)}</b>
        </li>)}
      </ul> : quotas == null ? <AdminSkeleton kind="line" className="nyadm-quota-wait" /> : <p className="nyadm-empty">{tr("Pas encore de relevé : il arrive dès qu'un agent a répondu.")}</p>}
    </section>
    <ServerHealthCard api={api} />
    <section className="panel nyadm-card">
      <header className="nyadm-head"><div><strong>{tr("Cette installation")}</strong><p>{tr("Version et machine qui héberge Noyau.")}</p></div></header>
      <dl className="nyadm-facts">
        <div><dt>{tr("Version")}</dt><dd>{version?.version || RUNNING_VERSION}</dd></div>
        <div><dt>{tr("Machine")}</dt><dd>{system.data || system.error ? system.data?.hostname || "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
        <div><dt>{tr("Système")}</dt><dd>{system.data || system.error ? system.data?.platform || "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
        <div><dt>{tr("Démarré")}</dt><dd>{startedAt ? new Date(startedAt).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : system.error ? "—" : <span className="nysk-bar nyadm-fact-wait" />}</dd></div>
      </dl>
    </section>
  </div>;
}

const TASK_LABELS = { "todo-triage": trKey("Tri des tâches"), "memory-backup": trKey("Sauvegarde des mémoires") };
const delayLevel = (p99) => (p99 >= 200 ? "danger" : p99 >= 50 ? "warn" : "ok");

// GET /api/health: event loop, memory, queued writes, background jobs in backoff, interface errors, last crash.
function ServerHealthCard({ api }) {
  const health = useJson(api, "/api/health");
  const data = health.data;
  const loop = data?.eventLoopDelayMs;
  const tasks = data?.background || [];
  const failing = tasks.filter((task) => task.failures > 0);
  const pending = data ? (data.writes?.json?.inFlight || 0) + (data.writes?.stores || 0) : 0;
  const fact = (value) => (data ? value : health.error ? "—" : <span className="nysk-bar nyadm-fact-wait" />);
  return <section className="panel nyadm-card nyadm-health" aria-busy={!data && !health.error}>
    <header className="nyadm-head">
      <div><strong>{tr("Santé du serveur")}</strong><p>{tr("Réactivité, mémoire, écritures en attente et tâches de fond.")}</p></div>
      {data && <span className={`nyadm-badge ${failing.length ? "warn" : "ok"}`}>{failing.length ? trCount(failing.length, "{0} tâche en échec", "{0} tâches en échec") : tr("Tout va bien")}</span>}
    </header>
    {health.error && <p className="nyadm-error" role="alert">{health.error}</p>}
    <dl className="nyadm-facts">
      <div><dt>{tr("Retard de la boucle (p99)")}</dt><dd>{fact(loop ? <span className={`nyadm-health-value ${delayLevel(loop.p99)}`}>{tr("{0} ms", loop.p99)}</span> : "—")}</dd></div>
      <div><dt>{tr("Mémoire (RSS)")}</dt><dd>{fact(data?.memory ? formatKb(Math.round(data.memory.rss / 1024)) : "—")}</dd></div>
      <div><dt>{tr("Écritures en attente")}</dt><dd>{fact(String(pending) + (data?.writes?.json?.failures ? ` · ${trCount(data.writes.json.failures, "{0} échec", "{0} échecs")}` : ""))}</dd></div>
      <div><dt>{tr("Erreurs de l'interface")}</dt><dd>{fact(data?.clientErrors?.total ? `${data.clientErrors.total} · ${data.clientErrors.recent[0]?.message || ""}` : tr("Aucune"))}</dd></div>
      <div><dt>{tr("Dernier plantage")}</dt><dd>{fact(data?.lastCrash ? `${ago(data.lastCrash.at)} · ${data.lastCrash.message}` : tr("Aucun"))}</dd></div>
    </dl>
    {tasks.length > 0 && <ul className="nyadm-attempts nyadm-health-tasks">
      {tasks.map((task) => {
        const retry = task.nextAttemptAt ? Date.parse(task.nextAttemptAt) - Date.now() : 0;
        return <li key={task.name}>
          <span className={`nyadm-badge ${task.failures ? "warn" : task.lastOkAt ? "ok" : ""}`}>{task.failures ? tr("En échec") : task.lastOkAt ? tr("OK") : tr("En attente")}</span>
          <span className="nyadm-attempt-main">
            <strong>{TASK_LABELS[task.name] ? tr(TASK_LABELS[task.name]) : task.label}</strong>
            <small>{task.failures ? [trCount(task.failures, "{0} échec de suite", "{0} échecs de suite"), task.lastError, retry > 0 ? tr("nouvel essai dans {0} min", Math.max(1, Math.round(retry / 60_000))) : ""].filter(Boolean).join(" · ") : task.skipped ? trCount(task.skipped, "{0} passage sauté pendant la pause", "{0} passages sautés pendant la pause") : tr("Aucun échec récent")}</small>
          </span>
          <time dateTime={task.lastOkAt || task.lastFailureAt || undefined}>{ago(task.failures ? task.lastFailureAt : task.lastOkAt)}</time>
        </li>;
      })}
    </ul>}
  </section>;
}

const ROLE_MODULE_ROWS = [["projects", trKey("Projets"), trKey("Dossiers, fichiers partagés et carte des agents.")], ["todos", trKey("Tâches"), trKey("Listes et fichier de tâches de chaque compte.")], ["notes", trKey("Notes"), trKey("Carnets et notes partagées.")]];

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
  const audience = () => [{ value: "members", label: tr("Tout le monde") }, { value: "admins", label: tr("Administrateurs seulement") }];
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("Modules de base")}</strong><p>{tr("Allumés ou éteints pour toute l'installation, et pour qui. Calendrier, Courses et Budget sont des plugins, juste en dessous.")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!state ? !error && <AdminSkeleton kind="list" count={4} /> : <div className="nyadm-modules">
      {ROLE_MODULE_ROWS.map(([id, label, hint]) => {
        const on = state.instance?.[id] !== false;
        return <article key={id} className="nyadm-module" data-module={id}>
          <div><strong>{tr(label)}</strong><small>{tr(hint)}</small></div>
          <MenuSelect className="nyadm-module-audience" value={state.roles?.[id] || "members"} disabled={!on || busy === id} label={tr("Qui voit {0}", tr(label))} options={audience()} onChange={(value) => save(id, { roles: { [id]: value } })} />
          <button type="button" role="switch" aria-checked={on} aria-label={tr("Activer {0}", tr(label))} disabled={busy === id} className={`ny-switch${on ? " on" : ""}`} onClick={() => save(id, { modules: { [id]: !on } })}><span aria-hidden="true" /></button>
        </article>;
      })}
    </div>}
  </section>;
}

const OUTCOME = { ok: [trKey("Réussie"), "ok"], failed: [trKey("Refusée"), "warn"], blocked: [trKey("Bloquée"), "danger"] };
const REASON = { invalid: trKey("mot de passe ou identifiant faux"), disabled: trKey("compte suspendu"), pending: trKey("inscription à valider"), locked: trKey("trop d'essais") };

function LoginAttemptsPanel({ api }) {
  const { data, error } = useJson(api, "/api/admin/login-attempts?limit=100");
  const [onlyFailures, setOnlyFailures] = useState(true);
  const attempts = (data?.attempts || []).filter((entry) => !onlyFailures || entry.outcome !== "ok");
  const summary = data?.summary;
  return <section className="panel nyadm-card">
    <header className="nyadm-head">
      <div><strong>{tr("Tentatives de connexion")}</strong><p>{summary ? trCount(summary.addresses, "24 dernières heures : {1} réussies, {2} refusées, {3} bloquées, depuis {0} adresse.", "24 dernières heures : {1} réussies, {2} refusées, {3} bloquées, depuis {0} adresses.", summary.ok, summary.failed, summary.blocked) : tr("Échecs et blocages depuis le dernier démarrage de Noyau.")}</p></div>
      <span className="nyadm-check">{tr("Échecs seulement")}<SettingSwitch checked={onlyFailures} onChange={setOnlyFailures} label={tr("Échecs seulement")} /></span>
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data && (attempts.length ? <ol className="nyadm-attempts">
      {attempts.slice(0, 40).map((entry, index) => {
        const [label, level] = OUTCOME[entry.outcome] || OUTCOME.failed;
        return <li key={`${entry.at}-${index}`}>
          <span className={`nyadm-badge ${level}`}>{tr(label)}</span>
          <span className="nyadm-attempt-main"><strong>{entry.identifier || tr("Clé de secours")}</strong><small>{[entry.address, entry.reason && REASON[entry.reason] ? tr(REASON[entry.reason]) : ""].filter(Boolean).join(" · ")}</small></span>
          <time dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString(LOCALE)}>{ago(entry.at)}</time>
        </li>;
      })}
    </ol> : <p className="nyadm-empty">{onlyFailures ? tr("Aucun échec depuis le dernier démarrage.") : tr("Aucune connexion depuis le dernier démarrage.")}</p>)}
  </section>;
}

function PasskeysNote() {
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("Clés d'accès")}</strong><p>{tr("Chacun ajoute ou retire ses clés d'accès (empreinte, visage, clé USB) dans Réglages > Mon compte. Suspendre un compte ou le déconnecter partout coupe aussi ses clés.")}</p></div>
      <button type="button" className="nyadm-ghost" onClick={() => { openSettingsSection("compte"); window.dispatchEvent(new CustomEvent("noyau:open-view", { detail: "settings" })); }}>{tr("Mes clés d'accès")}</button></header>
  </section>;
}

function BackupCard({ api }) {
  const { data } = useJson(api, "/api/admin/system");
  const command = backupCommand(data?.dataDir);
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("Sauvegardes")}</strong><p>{tr("Noyau ne sauvegarde pas encore tout seul. Tout ce qui compte tient dans un seul dossier : copie-le ailleurs régulièrement (autre disque, NAS, stockage en ligne).")}</p></div></header>
    <dl className="nyadm-facts">
      <div><dt>{tr("Dossier de données")}</dt><dd><code>{data?.dataDir || "…"}</code></dd></div>
      <div><dt>{tr("Il contient")}</dt><dd>{tr("Comptes, réglages, conversations, notes, tâches, fichiers partagés et clés d'accès.")}</dd></div>
      <div><dt>{tr("À part")}</dt><dd>{tr("Le code de tes projets reste dans leurs dépôts Git : pousse-les sur un serveur distant.")}</dd></div>
    </dl>
    {command && <div className="nyadm-backup-command"><small>{tr("Archive datée, à lancer sur la machine (Noyau peut rester allumé) :")}</small><Copy block>{command}</Copy></div>}
  </section>;
}

// Agents run under a separate Unix user: status only, enabling needs root once (scripts/enable-agent-user.sh).
const AGENT_USER_STATE = {
  active: [trKey("Actif"), "ok"],
  down: [trKey("Service injoignable"), "danger"],
  error: [trKey("Configuration illisible"), "danger"],
  off: [trKey("Désactivé"), ""],
};
const AGENT_USER_REASON = {
  "not-configured": trKey("Les agents tournent sous le même utilisateur que Noyau. Ils peuvent donc lire ses données (clés, coffre, jetons Git)."),
  "forced-off": trKey("Configuré, mais coupé par NOYAU_AGENT_USER=0 dans l'environnement du service."),
  disabled: trKey("Configuré, mais désactivé dans le fichier de configuration."),
  "other-user": trKey("Configuré pour un autre utilisateur que celui qui fait tourner Noyau."),
};

function AgentUserCard({ api }) {
  const { data, error } = useJson(api, "/api/system/agent-user");
  const state = !data ? null : data.mode === "error" ? "error" : data.mode !== "isolated" ? "off" : data.active ? "active" : "down";
  const [label, level] = state ? AGENT_USER_STATE[state] : [];
  return <section className="panel nyadm-card" aria-busy={!data && !error}>
    <header className="nyadm-head">
      <div><strong>{tr("Utilisateur séparé pour les agents")}</strong><p>{tr("Les agents et les commandes lancées dans les projets tournent sous un utilisateur Unix sans droits. Ils n'accèdent qu'aux projets, à leurs comptes de moteurs et aux fichiers partagés.")}</p></div>
      {state && <span className={`nyadm-badge ${level}`}>{tr(label)}</span>}
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <>
      <dl className="nyadm-facts">
        {state === "off" && <div><dt>{tr("Aujourd'hui")}</dt><dd>{tr(AGENT_USER_REASON[data.reason] || AGENT_USER_REASON["not-configured"])}</dd></div>}
        {state === "error" && <div><dt>{tr("Agents bloqués")}</dt><dd>{tr("Le fichier {0} existe mais n'est pas utilisable : aucun agent ne démarre tant qu'il n'est pas réparé ou retiré.", data.configFile)}</dd></div>}
        {state === "down" && <div><dt>{tr("À vérifier")}</dt><dd>{tr("Le service noyau-agent ne répond pas : les agents ne peuvent pas démarrer. sudo systemctl status noyau-agent")}</dd></div>}
        {data.user && <div><dt>{tr("Utilisateur")}</dt><dd><code>{data.user}</code>{data.uid ? ` (uid ${data.uid})` : ""}</dd></div>}
        {data.enabledAt && <div><dt>{tr("Activé")}</dt><dd>{new Date(data.enabledAt).toLocaleString(LOCALE)}</dd></div>}
      </dl>
      <div className="nyadm-backup-command">
        <small>{state === "off" ? tr("Pour l'activer, une seule fois en root sur la machine, puis redémarrer Noyau :") : tr("Pour revenir en arrière (en root), puis redémarrer Noyau :")}</small>
        <Copy block>{state === "off" ? data.enableCommand : data.disableCommand}</Copy>
      </div>
    </>}
  </section>;
}

const SANDBOX_REASON = {
  missing: trKey("bubblewrap n'est pas installé : hooks git, scripts et aperçus des projets tournent avec les droits de Noyau, comme avant."),
  refused: trKey("bubblewrap est installé mais le système lui refuse les espaces de noms : les commandes des projets tournent sans isolation."),
  platform: trKey("L'isolation des commandes n'existe que sous Linux : les commandes des projets tournent sans isolation."),
  "forced-off": trKey("Coupée par NOYAU_COMMAND_SANDBOX=0 dans l'environnement du service."),
};

// SEC-04: bwrap around commands of untrusted projects; its absence is a warning, never a blocker.
function CommandSandboxCard({ api }) {
  const { data, error } = useJson(api, "/api/system/command-sandbox");
  const state = !data ? null : data.available ? "active" : data.reason === "agent-user" ? "runner" : "off";
  const badge = { active: [tr("Active"), "ok"], runner: [tr("Par l'utilisateur séparé"), "ok"], off: [tr("Indisponible"), "warn"] }[state] || [];
  return <section className="panel nyadm-card command-sandbox-card" aria-busy={!data && !error}>
    <header className="nyadm-head">
      <div><strong>{tr("Isolation des commandes des projets")}</strong><p>{tr("Hooks git, scripts et aperçus d'un projet tournent dans un bac à sable : écriture dans le projet seulement, sans accès aux données de Noyau ni aux identifiants (SSH, moteurs, GitHub, cloud). Le réseau reste ouvert.")}</p></div>
      {state && <span className={`nyadm-badge ${badge[1]}`}>{badge[0]}</span>}
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <>
      <dl className="nyadm-facts">
        {state === "off" && <div><dt>{tr("Attention")}</dt><dd>{tr(SANDBOX_REASON[data.reason] || SANDBOX_REASON.missing)}</dd></div>}
        <div><dt>{tr("Projets isolés")}</dt><dd>{data.isolated}</dd></div>
        <div><dt>{tr("Projets de confiance")}</dt><dd>{data.trusted}</dd></div>
      </dl>
      {state === "off" && (data.reason === "missing" || !data.reason) && <div className="nyadm-backup-command">
        <small>{tr("Pour l'installer (Debian, Ubuntu), puis redémarrer Noyau :")}</small>
        <Copy block>{data.installCommand}</Copy>
      </div>}
    </>}
  </section>;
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
      setError(err.message || tr("Action impossible."));
    } finally {
      setBusy(false);
    }
  };
  const enabled = power?.featureEnabled !== false;
  return <section className="panel nyadm-card">
    <header className="nyadm-head">
      <div>
        <strong>{tr("Mode veille éco")}</strong>
        <p>{tr("Active ou désactive la mise en veille manuelle et nocturne (gel des conteneurs Docker quand aucun agent ne travaille).")}</p>
      </div>
      <div className="nyadm-actions">
        <SettingSwitch checked={enabled} disabled={!power || busy} onChange={toggle} label={tr("Mode veille éco")} />
      </div>
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
  </section>;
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
  if (profile && !isAdmin) return <section className="panel nyadm-card nyadm-denied"><strong>{tr("Réservé aux administrateurs")}</strong><p>{tr("Ton compte n'a pas accès à l'administration de cette installation.")}</p><button type="button" className="nyadm-ghost" onClick={() => onView?.("settings")}>{tr("Revenir aux réglages")}</button></section>;
  const ready = (render) => (data ? render() : <AdminLoading error={error} />);
  const group = { instance: tr("Installation"), people: tr("Personnes"), engines: tr("Moteurs"), system: tr("Système") };
  return <SettingsLayout scope="admin" title={tr("Administration")} className="ny-admin"
    labels={{ search: tr("Rechercher dans l'administration"), searchLabel: tr("Rechercher dans l'administration"), nav: tr("Sections de l'administration"), empty: tr("Rien ne correspond."), back: tr("Retour à l'administration") }}>
    <SettingsSection id="apercu" group={group.instance} title={tr("Vue d'ensemble")} description={tr("Santé, comptes, agents, quotas, disque et mises à jour en un coup d'œil.")} bare>
      <Overview api={api} data={data} sessions={sessions} quotas={quotas} onUsage={onUsage} />
    </SettingsSection>
    <SettingsSection id="comptes" group={group.people} title={tr("Comptes")} description={tr("Rôles, droits, limites, invitations, inscriptions, réinitialisations, suspension et suppression.")} bare>
      {ready(() => <div className="nyadm">
        <UsersPanel data={data} error={error} api={api} profileId={profileId} onChanged={changed} />
        <AccessPanel settings={data.settings} api={api} onChanged={load} />
        <SharesPanel shares={data.shares} users={data.users} api={api} onChanged={load} />
      </div>)}
    </SettingsSection>
    <SettingsSection id="securite" group={group.people} title={tr("Sécurité")} description={tr("Sessions et appareils connectés, clés d'accès, tentatives de connexion.")} bare>
      {ready(() => <div className="nyadm">
        <SessionsPanel sessions={data.sessions} api={api} onChanged={load} />
        <LoginAttemptsPanel api={api} />
        <AgentUserCard api={api} />
        <CommandSandboxCard api={api} />
        <PasskeysNote />
      </div>)}
    </SettingsSection>
    <SettingsSection id="journal" group={group.people} title={tr("Journal")} description={tr("Chaque action d'administration, horodatée et non effaçable.")} bare>
      {ready(() => <AuditPanel entries={data.audit} users={data.users} />)}
    </SettingsSection>
    <SettingsSection id="moteurs" group={group.engines} title={tr("Moteurs")} description={tr("Moteurs autorisés, installation et mises à jour de Claude Code, Codex et Antigravity.")} bare>
      <div className="nyadm">
        <EnginesPanel api={api} />
        <div className="panel settings-list"><EngineSettings api={api} /></div>
      </div>
    </SettingsSection>
    <SettingsSection id="ollama" group={group.engines} title={tr("Ollama")} description={tr("Modèles locaux servis par cette machine.")} bare>
      <div className="nyadm">{lazy(<OllamaPanel api={api} />)}</div>
    </SettingsSection>
    <SettingsSection id="passerelle" group={group.engines} title={tr("Passerelle de modèles")} description={tr("Fournisseurs, modèles, règles et clés de l'API compatible OpenAI.")} bare>
      {lazy(<GatewaySettings api={api} isAdmin />)}
    </SettingsSection>
    <SettingsSection id="modules" group={group.system} title={tr("Plugins et modules")} description={tr("Ce que l'installation propose, et à qui.")} bare>
      <div className="nyadm">
        <ModulesPanel api={api} />
        {lazy(<PluginManager api={api} />)}
      </div>
    </SettingsSection>
    <SettingsSection id="exterieur" group={group.system} title={tr("Accès depuis l'extérieur")} description={tr("Réseau local, VPN, tunnel, accès direct ou Noyau Connect, puis ports et adresse d'écoute du serveur.")} bare>
      <div className="nyadm">
        {lazy(<ExposurePanel api={api} />, "cards", 4)}
        {lazy(<NoyauHomePanel api={api} />, "rows", 2)}
        <section className="panel nyadm-card">{lazy(<ServerSettings api={api} />, "rows", 4)}</section>
      </div>
    </SettingsSection>
    <SettingsSection id="mise-a-jour" group={group.system} title={tr("Mise à jour")} badge={update.available ? tr("Noyau {0} disponible", update.version) : ""} description={tr("Nouvelle version de Noyau, notes de version et mise à jour en un clic.")} bare>
      <UpdatePanel api={api} sessions={sessions} onFinished={load} />
    </SettingsSection>
    <SettingsSection id="stockage" group={group.system} title={tr("Stockage et sauvegardes")} description={tr("Place occupée sur le disque et ce qu'il faut sauvegarder.")} bare>
      <div className="nyadm">
        <ToolImportCard api={api} />
        <PowerModeAdminCard api={api} />
        <BackupCard api={api} />
        <section className="panel settings-list nyadm-flat"><StorageDetails api={api} /></section>
      </div>
    </SettingsSection>
  </SettingsLayout>;
}
