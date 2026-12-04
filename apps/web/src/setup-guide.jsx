// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { setModules } from "./app-modules.js";
import { tr, trCount } from "./i18n.js";
import { projectFolder } from "../../../packages/shared/project-folder.js";
import { startTour } from "./guide/tour.jsx";
import ExposurePanel from "./exposure-panel.jsx";
import NoyauHomePanel from "./noyau-home-panel.jsx";
import { isNativeBillingPlatform } from "./native-billing.js";
import AccountsStep, { Chip, Code } from "./setup-accounts.jsx";
import { AutoSwitchStep } from "./subscriptions-settings.jsx";
import "./setup-guide.css";

// Une décision par écran ; chaque écran du milieu peut être laissé « pour plus tard » et repris depuis Réglages.
export const SETUP_STEPS = [["welcome", "Welcome"], ["usage", "Who for"], ["accounts", "Accounts"], ["access", "Access"], ["project", "Project"], ["modules", "Tools"], ["finish", "All set"]];
const SKIPPABLE = new Set(["usage", "accounts", "access", "project", "modules"]);
// Anciens noms d'étape (aide, liens « Montre-moi ») vers les nouveaux écrans.
const ALIASES = { agents: "accounts", engines: "accounts", remote: "access", phone: "access", agent: "finish" };
export const stepIndex = (id) => Math.max(0, SETUP_STEPS.findIndex(([key]) => key === (ALIASES[id] || id)));

const MODULES = [
  ["projects", "Projects", "Group agents, files, vault and tracking by project."],
  ["todos", "Tasks", "Task list shared with the agents."],
  ["notes", "Notes", "Carnets personnels, communs ou de projet, en Markdown."],
  ["budget", "Budget", "Spending, savings and bank connections."],
];

function Qr({ value }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [value]);
  return <div className="setup-qr" role="img" aria-label={tr("common.qrCode", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

// Grand choix à cocher : une carte par option, la recommandée en premier.
function Choice({ name, value, options, onChange }) {
  return <div className="setup-choices" role="radiogroup" aria-label={name}>
    {options.map((option) => (
      <button key={option.id} type="button" role="radio" aria-checked={value === option.id} className={`setup-choice${value === option.id ? " chosen" : ""}`} onClick={() => onChange(option.id)}>
        <span className="setup-choice-mark" aria-hidden="true" />
        <span className="setup-choice-text">
          <strong>{option.title}{option.recommended && <em>{tr("common.recommended")}</em>}</strong>
          <small>{option.text}</small>
        </span>
      </button>
    ))}
  </div>;
}

// Système détecté par le serveur : affiché seulement s'il manque quelque chose.
function MachineCard({ system }) {
  const missing = system && (!system.nodeOk || Boolean(system.commands?.packages));
  const noService = system?.service && !system.service.installed && system.commands?.service;
  if (!missing && !noService) return null;
  return <article className="setup-card setup-machine" role="note">
    <header>
      <strong>{missing ? tr("setup.somethingMissingMachine") : tr("setup.tipMachine")}</strong>
      <Chip ok={system.nodeOk} warn={!system.nodeOk}>Node {system.node}</Chip>
      <Chip ok={system.tmux} warn={!system.tmux}>{system.tmux ? "tmux" : tr("setup.tmuxMissing")}</Chip>
    </header>
    {!system.nodeOk && <small>{tr("setup.node2213NewerRequired")}</small>}
    {system.commands?.packages && <>
      <small>{tr("setup.installMissingTools")}</small>
      {system.commands.packages.startsWith("http") ? <small><a href={system.commands.packages} target="_blank" rel="noreferrer">{system.commands.packages}</a></small> : <Code>{system.commands.packages}</Code>}
    </>}
    {noService && <>
      <small>{tr("setup.startNoyauAutomaticallyMachine")}</small>
      <Code>{system.commands.service}</Code>
    </>}
    {missing && system.commands?.oneLiner && <><small>{tr("setup.installEverythingOneCommand")}</small><Code>{system.commands.oneLiner}</Code></>}
  </article>;
}

function PhoneCard({ status }) {
  const url = status.phoneUrl || `https://${status.lan?.[0] || location.hostname}:${status.securePort || status.port}`;
  return <div className="setup-phone">
    <Qr value={url} />
    <div>
      <strong>{tr("setup.phone")}</strong>
      <small className="muted">{tr("setup.sameWiFiScanCode")}</small>
      <Code>{url}</Code>
      <p className={`setup-live${status.phoneSeenAt ? " ok" : ""}`} role="status"><i aria-hidden="true" />{status.phoneSeenAt ? tr("setup.phoneHasAlreadyOpenedNoyau") : tr("common.waitingPhone")}</p>
      <button type="button" className="ghost" onClick={() => window.dispatchEvent(new Event("noyau:open-install"))}>{tr("common.downloadAndroidIphoneApp")}</button>
    </div>
  </div>;
}

// Noyau Connect first: the paid relay is the easy path, the free ones stay one tap away. Store apps never show the card price (App Store 3.1.3).
function AccessStep({ api, status, access, onAccess, onApplied, store = isNativeBillingPlatform() }) {
  const configurable = api && !status.unchecked;
  return <>
    <Choice name={tr("setup.whereOpenNoyau")} value={access} onChange={onAccess} options={[
      { id: "noyau-home", recommended: true, title: tr("setup.anywhereNoyauConnect2"), text: store ? tr("setup.phoneWhereverNoVpnOpen") : tr("setup.phoneWhereverNoVpnOpenPort") },
      { id: "home", title: tr("setup.onlyHome"), text: tr("setup.freeComputerDevicesSameWi") },
      { id: "away", title: tr("setup.myOwnVpnTunnel"), text: tr("setup.freeAdvancedUsersWireguardTailscale") },
    ]} />
    {access === "home" ? <PhoneCard status={status} />
      : !configurable ? <p className="setup-note">{tr("setup.setAdministratorAccountAdministrationRemote")}</p>
      : access === "noyau-home" ? <NoyauHomePanel api={api} />
      : <ExposurePanel api={api} onApplied={(view) => onApplied(view.mode)} />}
  </>;
}

function ProjectStep({ projects, createdProject, workspaceRoot, onNewProject }) {
  // Le projet qu'on vient de créer passe en tête de liste.
  const shown = createdProject ? [createdProject, ...projects.filter((project) => project.id !== createdProject.id)] : projects;
  return projects.length ? <div className="setup-done-list" role="status">
    <strong>{createdProject ? tr("setup.projectCreated", createdProject.name) : trCount(projects.length, "setup.projectAlreadySetUp", "setup.projectsAlreadySetUp")}</strong>
    <ul>{shown.slice(0, 4).map((project) => {
      const folder = projectFolder(project, workspaceRoot);
      return <li key={project.id}><span aria-hidden="true">✓</span><div><b>{project.name}</b><small><code>{folder.path}</code></small></div></li>;
    })}</ul>
    <button type="button" className="ghost" onClick={onNewProject}>{tr("setup.createAnotherProject")}</button>
  </div> : <div className="setup-cta">
    <button type="button" className="primary" onClick={onNewProject}>{tr("setup.createMyFirstProject")}</button>
    <small className="muted">{tr("setup.nameEnoughNoyauThenCreates", workspaceRoot || "~/projects")}</small>
  </div>;
}

function ModulesStep({ modules, onToggle }) {
  return <div className="setup-modules">
    {MODULES.map(([id, label, text]) => (
      <label key={id} className={modules[id] ? "on" : ""}>
        <input type="checkbox" checked={Boolean(modules[id])} onChange={() => onToggle(id)} />
        <span><strong>{tr(label)}</strong><small>{tr(text)}</small></span>
      </label>
    ))}
  </div>;
}

// Au-delà, la vérification est abandonnée : un moteur ou un réseau qui ne répond pas ne bloque plus l'assistant.
export const SETUP_CHECK_TIMEOUT_MS = 15000;
const SETUP_CHECK_SLOW_MS = 4000;
// Statut minimal pour continuer l'assistant sans vérification.
export const UNCHECKED_STATUS = { unchecked: true, agents: [], lan: [], remote: { wireguard: {}, tailscale: {}, cloudflare: {} }, modules: {}, system: null };

export function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

const LEADS = {
  welcome: "Noyau runs your coding agents (Claude Code, Codex, Antigravity…) on this machine, with your own subscriptions, and lets you follow them from anywhere. Six short steps, all changeable later.",
  usage: "Who will use Noyau on this machine?",
  accounts: "Connect at least one engine account. You can add several per engine (for example personal and work): Noyau switches between them when a quota runs out.",
  access: "Where do you want to follow your agents from?",
  project: "A project is a code folder where your agents work. They share files, memory and messages there.",
  modules: "Noyau stays simple by default. Turn on only what you need.",
};

export default function SetupGuide({ api, onClose, onNewAgent, onNewProject, onOpenAdmin, projects = [], sessions = [], initialStep = null, createdProjectId = null }) {
  const [step, setStep] = useState(() => stepIndex(initialStep));
  const [status, setStatus] = useState(null);
  const [setup, setSetup] = useState({ completed: false, remote: null, audience: null, skipped: [] });
  const [error, setError] = useState("");
  const [access, setAccess] = useState(null);
  const [workspaceRoot, setWorkspaceRoot] = useState(null);
  const [visited, setVisited] = useState(() => new Set());
  useEffect(() => { Promise.resolve().then(() => api("/api/config")).then((config) => setWorkspaceRoot(config?.workspaceRoot || null)).catch(() => {}); }, [api]);
  const [checkFailed, setCheckFailed] = useState("");
  const [slow, setSlow] = useState(false);
  const inFlight = useRef(false);
  const loaded = useRef(false);
  const load = useCallback(async () => {
    // La relève toutes les 5 s n'empile pas les vérifications quand la machine répond lentement.
    if (inFlight.current) return;
    inFlight.current = true;
    setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), SETUP_CHECK_SLOW_MS);
    try {
      const next = await withTimeout(api("/api/setup/status"), SETUP_CHECK_TIMEOUT_MS, tr("setup.machineDidNotAnswerWithin", SETUP_CHECK_TIMEOUT_MS / 1000));
      setStatus({ ...next, agents: next.agents || [], lan: next.lan || [], remote: next.remote || {} }); setError(""); setCheckFailed("");
      if (!loaded.current) {
        setSetup((current) => ({ ...current, ...(next.setup || {}), skipped: next.setup?.skipped || [] }));
        setAccess((current) => current || (next.setup?.remote === "noyau-home" || next.noyauHomeUrl ? "noyau-home" : next.exposure && next.exposure !== "local" ? "away" : "home"));
      }
      loaded.current = true;
    } catch (failure) {
      if (loaded.current) setError(failure.message); else setCheckFailed(failure.message || tr("setup.unknownError"));
    } finally { clearTimeout(slowTimer); setSlow(false); inFlight.current = false; }
  }, [api]);
  const retry = () => { setCheckFailed(""); void load(); };
  useEffect(() => { void load(); }, [load]);
  const [id, title] = SETUP_STEPS[step];
  useEffect(() => { setVisited((current) => (current.has(id) ? current : new Set([...current, id]))); }, [id]);
  // Détection vivante : comptes connectés, téléphone, sans bouton à cliquer.
  useEffect(() => {
    if (!["accounts", "access", "finish"].includes(id)) return undefined;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [id, load]);

  const save = useCallback(async (patch) => {
    const value = { ...setup, ...patch };
    setSetup(value);
    try { await api("/api/setup", { method: "PUT", body: JSON.stringify({ completed: value.completed === true, remote: value.remote, audience: value.audience, skipped: value.skipped || [] }) }); }
    catch (failure) { setError(failure.message); return false; }
    return true;
  }, [api, setup]);

  async function toggleModule(key) {
    const modules = { ...status.modules, [key]: !status.modules[key] };
    setStatus((current) => ({ ...current, modules }));
    try { const result = await api("/api/config/modules", { method: "PUT", body: JSON.stringify({ modules }) }); setModules(result.modules); } catch (failure) { setError(failure.message); }
  }
  const skipped = setup.skipped || [];
  function go(index) { setError(""); setStep(index); }
  async function next() {
    const patch = {};
    if (skipped.includes(id)) patch.skipped = skipped.filter((key) => key !== id);
    if (id === "usage" && !setup.audience) patch.audience = "solo";
    if (id === "access" && access === "home" && !["vpn", "tunnel", "proxy", "direct"].includes(setup.remote)) patch.remote = "local";
    if (id === "access" && access === "noyau-home" && status?.noyauHomeUrl) patch.remote = "noyau-home";
    if (Object.keys(patch).length) await save(patch);
    go(step + 1);
  }
  async function later() {
    if (!skipped.includes(id)) await save({ skipped: [...skipped, id] });
    go(step + 1);
  }
  async function finish(then) {
    if (!(await save({ completed: true }))) return;
    onClose?.();
    then?.();
  }

  const createdProject = projects.find((project) => project.id === createdProjectId) || null;
  // Premier agent : dans le projet qu'on vient de créer, sinon dans le seul projet existant.
  const agentProject = createdProject || (projects.length === 1 ? projects[0] : null);
  const readyAgents = status?.agents.filter((agent) => agent.installed && agent.signedIn) || [];
  const agentsRunning = sessions.filter((session) => session.assistant !== "shell").length;
  const done = {
    welcome: visited.has("usage") || step > 0,
    usage: Boolean(setup.audience),
    accounts: readyAgents.length > 0,
    access: Boolean(status?.phoneSeenAt) || (Boolean(setup.remote) && !skipped.includes("access")),
    project: projects.length > 0,
    modules: visited.has("modules") && !skipped.includes("modules"),
  };
  const summary = [
    ["usage", done.usage ? (setup.audience === "team" ? tr("setup.teamFamily") : tr("setup.justMe")) : tr("setup.notChosenYet")],
    ["accounts", done.accounts ? tr("setup.ready", readyAgents.map((agent) => agent.label).join(", ")) : tr("setup.noAccountConnected")],
    ["access", setup.remote === "noyau-home" ? tr("setup.anywhereNoyauConnect") : status?.phoneSeenAt ? tr("setup.phoneLinked") : setup.remote && setup.remote !== "local" ? tr("setup.reachableGo") : done.access ? tr("setup.computerHome") : tr("setup.notSetYet")],
    ["project", done.project ? trCount(projects.length, "setup.project", "common.projects2") : tr("common.noProjectNone")],
    ["modules", done.modules ? tr("setup.toolsChosen") : tr("setup.defaultSettings")],
  ];
  const remaining = summary.filter(([key]) => !done[key]).length;
  return (
    <section className="setup-guide">
      <nav className="setup-progress" aria-label={tr("common.steps")}>
        {SETUP_STEPS.map(([key, label], index) => {
          const ok = done[key] ?? false;
          const isLater = !ok && skipped.includes(key);
          const name = index === step ? tr(label) : ok ? tr("setup.done", tr(label)) : isLater ? tr("setup.later", tr(label)) : tr(label);
          return <button key={key} type="button" className={`${index === step ? "current" : ""}${ok ? " done" : ""}${isLater ? " later" : ""}`} onClick={() => go(index)} aria-current={index === step ? "step" : undefined} aria-label={name}>
            <b>{ok && index !== step ? "✓" : index + 1}</b><span>{tr(label)}</span>
          </button>;
        })}
      </nav>
      <p className="setup-count" aria-hidden="true">{tr("setup.step", step + 1, SETUP_STEPS.length)}</p>
      <div className="setup-body">
        <h2>{id === "welcome" ? tr("setup.welcomeNoyau") : tr(title)}</h2>
        {LEADS[id] && <p className="setup-lead">{tr(LEADS[id])}</p>}
        {error && <p className="setup-error" role="alert">{error}</p>}
        {!status ? (checkFailed
          ? <div className="setup-check-failed" role="alert">
              <strong>{tr("setup.couldntCheckMachine")}</strong>
              <p>{checkFailed}</p>
              <p className="setup-check-hint">{tr("setup.noyauMayStillStartingUp")}</p>
              <div className="setup-check-actions">
                <button type="button" className="primary" onClick={retry}>{tr("common.retry")}</button>
                <button type="button" className="ghost" onClick={() => { setCheckFailed(""); setStatus(UNCHECKED_STATUS); setAccess((current) => current || "home"); }}>{tr("setup.continueWithoutChecking")}</button>
              </div>
            </div>
          : <p className="muted setup-checking" role="status"><span className="setup-spinner" aria-hidden="true" />{slow ? tr("setup.checkingMachineTakingLongerThan") : tr("setup.checkingMachine")}</p>) : <>
          {id === "welcome" && <>
            <ul className="setup-list">
              <li>{tr("setup.eachAgentWorksCodeSubscription")}</li>
              <li>{tr("setup.agentsProjectShareFilesMemory")}</li>
              <li>{tr("setup.followAnswerThemComputerPhone")}</li>
            </ul>
            <MachineCard system={status.system} />
            {status.unchecked && <p className="setup-note">{tr("setup.machineNotCheckedAccountsAccess")}</p>}
          </>}
          {id === "usage" && <>
            <Choice name={tr("setup.who")} value={setup.audience || "solo"} onChange={(audience) => save({ audience })} options={[
              { id: "solo", recommended: true, title: tr("setup.justMe"), text: tr("setup.singleProfileNothingElseSet") },
              { id: "team", title: tr("setup.teamFamily"), text: tr("setup.everyoneGetsTheirOwnProfile") },
            ]} />
          </>}
          {id === "accounts" && <><AccountsStep api={api} status={status} onRefreshStatus={load} /><AutoSwitchStep api={api} /></>}
          {id === "access" && <AccessStep api={api} status={status} access={access || "home"} onAccess={setAccess} onApplied={(mode) => save({ remote: mode })} />}
          {id === "project" && <ProjectStep projects={projects} createdProject={createdProject} workspaceRoot={workspaceRoot} onNewProject={onNewProject} />}
          {id === "modules" && <ModulesStep modules={status.modules || {}} onToggle={toggleModule} />}
          {id === "finish" && <>
            <p className="setup-lead">{remaining ? trCount(remaining, "setup.itemLeftDoNowLater", "setup.itemsLeftDoNowLater") : tr("common.everythingPlace")}</p>
            <ul className="setup-summary">
              {summary.map(([key, text]) => {
                const label = SETUP_STEPS.find(([name]) => name === key)[1];
                return <li key={key} className={done[key] ? "done" : ""}>
                  <span className="setup-summary-mark" aria-hidden="true">{done[key] ? "✓" : ""}</span>
                  <span className="setup-summary-text"><strong>{tr(label)}</strong><small>{text}</small></span>
                  {!done[key] && <button type="button" className="ghost" onClick={() => go(stepIndex(key))} aria-label={tr("setup.doNow2", tr(label))}>{tr("setup.doNow")}</button>}
                </li>;
              })}
            </ul>
            {setup.audience === "team" && <div className="setup-cta setup-team">
              <strong>{tr("setup.inviteTeamFamily")}</strong>
              <small className="muted">{tr("setup.createProfileEachPersonTheir")}</small>
              {onOpenAdmin && <button type="button" className="ghost" onClick={() => finish(() => onOpenAdmin("comptes"))}>{tr("setup.openAccounts")}</button>}
            </div>}
            <div className="setup-actions-end">
              {readyAgents.length > 0
                ? <button type="button" className="primary" onClick={() => finish(() => onNewAgent?.(agentProject?.id || null))}>{agentsRunning ? tr("common.launchAgent") : tr("setup.startMyFirstAgent")}</button>
                : <button type="button" className="primary" onClick={() => go(stepIndex("accounts"))}>{tr("common.connectAccount")}</button>}
              <button type="button" className="ghost" onClick={() => finish()}>{tr("common.finish")}</button>
              <button type="button" className="ghost" onClick={() => finish(() => setTimeout(() => startTour("welcome"), 400))}>{tr("common.takeGuidedTour")}</button>
            </div>
            {agentProject && readyAgents.length > 0 && <p className="setup-note">{agentsRunning ? tr("setup.nextOneWillStartProject", agentProject.name) : tr("setup.willStartProjectPickEngine", agentProject.name)}</p>}
          </>}
        </>}
      </div>
      <footer className="setup-footer">
        <button type="button" className="ghost setup-skip" onClick={() => finish()}>{tr("setup.leaveAssistant")}</button>
        <span />
        {step > 0 && <button type="button" className="ghost" onClick={() => go(step - 1)}>{tr("common.back")}</button>}
        {status && SKIPPABLE.has(id) && <button type="button" className="ghost setup-later" onClick={later}>{tr("common.later")}</button>}
        {step < SETUP_STEPS.length - 1 && <button type="button" className="primary setup-next" onClick={next} disabled={!status && id !== "welcome"}>{id === "welcome" ? tr("common.start") : tr("common.continue")}</button>}
      </footer>
    </section>
  );
}
