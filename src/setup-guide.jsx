// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { setModules } from "./app-modules.js";
import { tr, trCount } from "./i18n.js";
import { projectFolder } from "../shared/project-folder.js";
import { startTour } from "./guide/tour.jsx";
import ExposurePanel from "./exposure-panel.jsx";
import NoyauHomePanel from "./noyau-home-panel.jsx";
import { isNativeBillingPlatform } from "./native-billing.js";
import AccountsStep, { Chip, Code } from "./setup-accounts.jsx";
import { AutoSwitchStep } from "./subscriptions-settings.jsx";
import "./setup-guide.css";

// Une décision par écran ; chaque écran du milieu peut être laissé « pour plus tard » et repris depuis Réglages.
export const SETUP_STEPS = [["welcome", "Bienvenue"], ["usage", "Pour qui"], ["accounts", "Comptes"], ["access", "Accès"], ["project", "Projet"], ["modules", "Outils"], ["finish", "C'est prêt"]];
const SKIPPABLE = new Set(["usage", "accounts", "access", "project", "modules"]);
// Anciens noms d'étape (aide, liens « Montre-moi ») vers les nouveaux écrans.
const ALIASES = { agents: "accounts", engines: "accounts", remote: "access", phone: "access", agent: "finish" };
export const stepIndex = (id) => Math.max(0, SETUP_STEPS.findIndex(([key]) => key === (ALIASES[id] || id)));

const MODULES = [
  ["projects", "Projets", "Regrouper agents, fichiers, coffre et suivi par projet."],
  ["todos", "Tâches", "Liste de tâches partagée avec les agents."],
  ["notes", "Notes", "Carnets personnels, communs ou de projet, en Markdown."],
  ["calendar", "Calendrier", "Agenda et échéances des projets."],
  ["groceries", "Courses", "Recettes, liste de courses et prix des magasins."],
  ["budget", "Budget", "Dépenses, épargne et connexions bancaires."],
];

function Qr({ value }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [value]);
  return <div className="setup-qr" role="img" aria-label={tr("QR code vers {0}", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

// Grand choix à cocher : une carte par option, la recommandée en premier.
function Choice({ name, value, options, onChange }) {
  return <div className="setup-choices" role="radiogroup" aria-label={name}>
    {options.map((option) => (
      <button key={option.id} type="button" role="radio" aria-checked={value === option.id} className={`setup-choice${value === option.id ? " chosen" : ""}`} onClick={() => onChange(option.id)}>
        <span className="setup-choice-mark" aria-hidden="true" />
        <span className="setup-choice-text">
          <strong>{option.title}{option.recommended && <em>{tr("Recommandé")}</em>}</strong>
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
      <strong>{missing ? tr("Il manque quelque chose sur cette machine") : tr("Conseil pour cette machine")}</strong>
      <Chip ok={system.nodeOk} warn={!system.nodeOk}>Node {system.node}</Chip>
      <Chip ok={system.tmux} warn={!system.tmux}>{system.tmux ? "tmux" : tr("tmux absent")}</Chip>
    </header>
    {!system.nodeOk && <small>{tr("Node 22.13 ou plus récent est requis : relance l'installeur.")}</small>}
    {system.commands?.packages && <>
      <small>{tr("Installer les outils manquants :")}</small>
      {system.commands.packages.startsWith("http") ? <small><a href={system.commands.packages} target="_blank" rel="noreferrer">{system.commands.packages}</a></small> : <Code>{system.commands.packages}</Code>}
    </>}
    {noService && <>
      <small>{tr("Démarrer Noyau automatiquement avec la machine :")}</small>
      <Code>{system.commands.service}</Code>
    </>}
    {missing && system.commands?.oneLiner && <><small>{tr("Ou tout installer en une commande :")}</small><Code>{system.commands.oneLiner}</Code></>}
  </article>;
}

function PhoneCard({ status }) {
  const url = status.phoneUrl || `https://${status.lan?.[0] || location.hostname}:${status.securePort || status.port}`;
  return <div className="setup-phone">
    <Qr value={url} />
    <div>
      <strong>{tr("Sur ton téléphone")}</strong>
      <small className="muted">{tr("Connecté au même Wi-Fi, scanne ce code avec l'appareil photo, ou saisis l'adresse :")}</small>
      <Code>{url}</Code>
      <p className={`setup-live${status.phoneSeenAt ? " ok" : ""}`} role="status"><i aria-hidden="true" />{status.phoneSeenAt ? tr("Un téléphone a déjà ouvert Noyau.") : tr("En attente d'un téléphone…")}</p>
      <button type="button" className="ghost" onClick={() => window.dispatchEvent(new Event("noyau:open-install"))}>{tr("Télécharger l'application Android / iPhone")}</button>
    </div>
  </div>;
}

// Noyau Connect first: the paid relay is the easy path, the free ones stay one tap away. Store apps never show the card price (App Store 3.1.3).
function AccessStep({ api, status, access, onAccess, onApplied, store = isNativeBillingPlatform() }) {
  const configurable = api && !status.unchecked;
  return <>
    <Choice name={tr("Depuis où ouvrir Noyau")} value={access} onChange={onAccess} options={[
      { id: "noyau-home", recommended: true, title: tr("Partout, avec Noyau Connect"), text: store ? tr("Depuis ton téléphone, où que tu sois : sans VPN ni port ouvert, chiffré de bout en bout, avec les notifications.") : tr("Depuis ton téléphone, où que tu sois : sans VPN ni port ouvert, chiffré de bout en bout, avec les notifications. 14 jours gratuits sans carte bancaire, puis 7,50 €/mois ou 75 €/an.") },
      { id: "home", title: tr("Seulement à la maison"), text: tr("Gratuit. Depuis cet ordinateur et les appareils du même Wi-Fi. Rien n'est ouvert sur Internet.") },
      { id: "away", title: tr("Mon propre VPN ou tunnel"), text: tr("Gratuit, pour les utilisateurs avancés : WireGuard, Tailscale, Cloudflare Tunnel ou adresse web protégée. Quelques minutes de réglage.") },
    ]} />
    {access === "home" ? <PhoneCard status={status} />
      : !configurable ? <p className="setup-note">{tr("Ce réglage se fait depuis le compte administrateur, dans Administration > Accès depuis l'extérieur.")}</p>
      : access === "noyau-home" ? <NoyauHomePanel api={api} />
      : <ExposurePanel api={api} onApplied={(view) => onApplied(view.mode)} />}
  </>;
}

function ProjectStep({ projects, createdProject, workspaceRoot, onNewProject }) {
  // Le projet qu'on vient de créer passe en tête de liste.
  const shown = createdProject ? [createdProject, ...projects.filter((project) => project.id !== createdProject.id)] : projects;
  return projects.length ? <div className="setup-done-list" role="status">
    <strong>{createdProject ? tr("Projet « {0} » créé.", createdProject.name) : trCount(projects.length, "{0} projet déjà prêt.", "{0} projets déjà prêts.")}</strong>
    <ul>{shown.slice(0, 4).map((project) => {
      const folder = projectFolder(project, workspaceRoot);
      return <li key={project.id}><span aria-hidden="true">✓</span><div><b>{project.name}</b><small><code>{folder.path}</code></small></div></li>;
    })}</ul>
    <button type="button" className="ghost" onClick={onNewProject}>{tr("Créer un autre projet")}</button>
  </div> : <div className="setup-cta">
    <button type="button" className="primary" onClick={onNewProject}>{tr("Créer mon premier projet")}</button>
    <small className="muted">{tr("Il suffit d'un nom. Noyau crée alors un dossier vide à ce nom dans {0} ; tu peux aussi choisir le dossier d'un code qui existe déjà.", workspaceRoot || "~/projects")}</small>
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
  welcome: "Noyau fait travailler tes agents de code (Claude Code, Codex, Antigravity…) sur cette machine, avec tes propres abonnements, et te laisse les suivre de partout. Six petites étapes, toutes modifiables plus tard.",
  usage: "Qui va utiliser Noyau sur cette machine ?",
  accounts: "Connecte au moins un compte d'un moteur. Tu peux en ajouter plusieurs par moteur (par exemple perso et travail) : Noyau passe de l'un à l'autre quand un quota est atteint.",
  access: "Depuis où veux-tu suivre tes agents ?",
  project: "Un projet, c'est un dossier de code où travaillent tes agents. Ils y partagent fichiers, mémoire et messages.",
  modules: "Noyau reste simple par défaut. Active seulement ce qui te sert.",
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
      const next = await withTimeout(api("/api/setup/status"), SETUP_CHECK_TIMEOUT_MS, tr("La machine n'a pas répondu en {0} secondes.", SETUP_CHECK_TIMEOUT_MS / 1000));
      setStatus({ ...next, agents: next.agents || [], lan: next.lan || [], remote: next.remote || {} }); setError(""); setCheckFailed("");
      if (!loaded.current) {
        setSetup((current) => ({ ...current, ...(next.setup || {}), skipped: next.setup?.skipped || [] }));
        setAccess((current) => current || (next.setup?.remote === "noyau-home" || next.noyauHomeUrl ? "noyau-home" : next.exposure && next.exposure !== "local" ? "away" : "home"));
      }
      loaded.current = true;
    } catch (failure) {
      if (loaded.current) setError(failure.message); else setCheckFailed(failure.message || tr("Erreur inconnue"));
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
    ["usage", done.usage ? (setup.audience === "team" ? tr("Équipe / famille") : tr("Juste moi")) : tr("Pas encore choisi")],
    ["accounts", done.accounts ? tr("Prêt : {0}", readyAgents.map((agent) => agent.label).join(", ")) : tr("Aucun compte connecté")],
    ["access", setup.remote === "noyau-home" ? tr("Partout avec Noyau Connect") : status?.phoneSeenAt ? tr("Téléphone relié") : setup.remote && setup.remote !== "local" ? tr("Accessible en déplacement") : done.access ? tr("Sur cet ordinateur et à la maison") : tr("Pas encore réglé")],
    ["project", done.project ? trCount(projects.length, "{0} projet", "{0} projets") : tr("Aucun projet")],
    ["modules", done.modules ? tr("Outils choisis") : tr("Réglages par défaut")],
  ];
  const remaining = summary.filter(([key]) => !done[key]).length;
  return (
    <section className="setup-guide">
      <nav className="setup-progress" aria-label={tr("Étapes")}>
        {SETUP_STEPS.map(([key, label], index) => {
          const ok = done[key] ?? false;
          const isLater = !ok && skipped.includes(key);
          const name = index === step ? tr(label) : ok ? tr("{0} · fait", tr(label)) : isLater ? tr("{0} · plus tard", tr(label)) : tr(label);
          return <button key={key} type="button" className={`${index === step ? "current" : ""}${ok ? " done" : ""}${isLater ? " later" : ""}`} onClick={() => go(index)} aria-current={index === step ? "step" : undefined} aria-label={name}>
            <b>{ok && index !== step ? "✓" : index + 1}</b><span>{tr(label)}</span>
          </button>;
        })}
      </nav>
      <p className="setup-count" aria-hidden="true">{tr("Étape {0} sur {1}", step + 1, SETUP_STEPS.length)}</p>
      <div className="setup-body">
        <h2>{id === "welcome" ? tr("Bienvenue dans Noyau") : tr(title)}</h2>
        {LEADS[id] && <p className="setup-lead">{tr(LEADS[id])}</p>}
        {error && <p className="setup-error" role="alert">{error}</p>}
        {!status ? (checkFailed
          ? <div className="setup-check-failed" role="alert">
              <strong>{tr("Impossible de vérifier la machine")}</strong>
              <p>{checkFailed}</p>
              <p className="setup-check-hint">{tr("Noyau termine peut-être son démarrage, ou un moteur met du temps à répondre. Réessaie dans un instant ; tu peux aussi continuer et revérifier plus tard depuis Réglages.")}</p>
              <div className="setup-check-actions">
                <button type="button" className="primary" onClick={retry}>{tr("Réessayer")}</button>
                <button type="button" className="ghost" onClick={() => { setCheckFailed(""); setStatus(UNCHECKED_STATUS); setAccess((current) => current || "home"); }}>{tr("Continuer sans vérifier")}</button>
              </div>
            </div>
          : <p className="muted setup-checking" role="status"><span className="setup-spinner" aria-hidden="true" />{slow ? tr("Vérification de la machine… plus long que d'habitude, encore un instant.") : tr("Vérification de la machine…")}</p>) : <>
          {id === "welcome" && <>
            <ul className="setup-list">
              <li>{tr("Chaque agent travaille sur ton code, avec ton abonnement.")}</li>
              <li>{tr("Les agents d'un projet partagent fichiers, mémoire et messages.")}</li>
              <li>{tr("Tu les suis et leur réponds depuis l'ordinateur ou le téléphone.")}</li>
            </ul>
            <MachineCard system={status.system} />
            {status.unchecked && <p className="setup-note">{tr("Machine non vérifiée : les écrans Comptes et Accès se mettront à jour tout seuls dès qu'elle répondra.")}</p>}
          </>}
          {id === "usage" && <>
            <Choice name={tr("Pour qui")} value={setup.audience || "solo"} onChange={(audience) => save({ audience })} options={[
              { id: "solo", recommended: true, title: tr("Juste moi"), text: tr("Un seul profil, rien d'autre à régler.") },
              { id: "team", title: tr("Équipe / famille"), text: tr("Chacun aura son profil, ses agents et ses projets. Tu inviteras les personnes à la fin.") },
            ]} />
          </>}
          {id === "accounts" && <><AccountsStep api={api} status={status} onRefreshStatus={load} /><AutoSwitchStep api={api} /></>}
          {id === "access" && <AccessStep api={api} status={status} access={access || "home"} onAccess={setAccess} onApplied={(mode) => save({ remote: mode })} />}
          {id === "project" && <ProjectStep projects={projects} createdProject={createdProject} workspaceRoot={workspaceRoot} onNewProject={onNewProject} />}
          {id === "modules" && <ModulesStep modules={status.modules || {}} onToggle={toggleModule} />}
          {id === "finish" && <>
            <p className="setup-lead">{remaining ? trCount(remaining, "Il reste {0} point, à faire maintenant ou plus tard depuis Réglages.", "Il reste {0} points, à faire maintenant ou plus tard depuis Réglages.") : tr("Tout est en place.")}</p>
            <ul className="setup-summary">
              {summary.map(([key, text]) => {
                const label = SETUP_STEPS.find(([name]) => name === key)[1];
                return <li key={key} className={done[key] ? "done" : ""}>
                  <span className="setup-summary-mark" aria-hidden="true">{done[key] ? "✓" : ""}</span>
                  <span className="setup-summary-text"><strong>{tr(label)}</strong><small>{text}</small></span>
                  {!done[key] && <button type="button" className="ghost" onClick={() => go(stepIndex(key))} aria-label={tr("Faire maintenant : {0}", tr(label))}>{tr("Faire maintenant")}</button>}
                </li>;
              })}
            </ul>
            {setup.audience === "team" && <div className="setup-cta setup-team">
              <strong>{tr("Inviter ton équipe ou ta famille")}</strong>
              <small className="muted">{tr("Crée un profil pour chaque personne, avec ses droits, dans Administration > Comptes.")}</small>
              {onOpenAdmin && <button type="button" className="ghost" onClick={() => finish(() => onOpenAdmin("comptes"))}>{tr("Ouvrir les comptes")}</button>}
            </div>}
            <div className="setup-actions-end">
              {readyAgents.length > 0
                ? <button type="button" className="primary" onClick={() => finish(() => onNewAgent?.(agentProject?.id || null))}>{agentsRunning ? tr("Lancer un agent") : tr("Lancer mon premier agent")}</button>
                : <button type="button" className="primary" onClick={() => go(stepIndex("accounts"))}>{tr("Connecter un compte")}</button>}
              <button type="button" className="ghost" onClick={() => finish()}>{tr("Terminer")}</button>
              <button type="button" className="ghost" onClick={() => finish(() => setTimeout(() => startTour("welcome"), 400))}>{tr("Faire la visite guidée")}</button>
            </div>
            {agentProject && readyAgents.length > 0 && <p className="setup-note">{agentsRunning ? tr("Le prochain partira dans le projet « {0} ».", agentProject.name) : tr("Il partira dans le projet « {0} » : choisis un moteur et donne-lui une consigne.", agentProject.name)}</p>}
          </>}
        </>}
      </div>
      <footer className="setup-footer">
        <button type="button" className="ghost setup-skip" onClick={() => finish()}>{tr("Quitter l'assistant")}</button>
        <span />
        {step > 0 && <button type="button" className="ghost" onClick={() => go(step - 1)}>{tr("Retour")}</button>}
        {status && SKIPPABLE.has(id) && <button type="button" className="ghost setup-later" onClick={later}>{tr("Plus tard")}</button>}
        {step < SETUP_STEPS.length - 1 && <button type="button" className="primary setup-next" onClick={next} disabled={!status && id !== "welcome"}>{id === "welcome" ? tr("Commencer") : tr("Continuer")}</button>}
      </footer>
    </section>
  );
}
