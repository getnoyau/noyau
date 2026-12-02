// SPDX-License-Identifier: AGPL-3.0-only
// Assistant > Comptes : un ou plusieurs comptes par moteur, connexion guidée (lien, code, réessai) sans terminal.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { writeClipboard } from "./copy-text.js";
import { tr, trCount } from "./i18n.js";
import { planLabel } from "./plan-badge.jsx";

const ACTIVE = new Set(["starting", "waiting", "retrying"]);
// Moteurs proposés même s'ils ne sont pas installés ; les autres sont rangés sous « Autres moteurs ».
const FEATURED = new Set(["claude", "codex", "antigravity"]);
const ONE_CLICK = new Set(["claude", "codex"]);

export function loginMessage(error) {
  switch (error?.kind) {
    case "network": return tr("Pas de connexion à Internet depuis cette machine. Vérifie le réseau, puis réessaie.");
    case "expired": return tr("Le délai de connexion a expiré. Recommence : un nouveau lien sera créé.");
    case "refused": return tr("Connexion refusée ou code incorrect. Réessaie en copiant le code en entier.");
    case "missing": return tr("Ce moteur n'est plus installé sur cette machine.");
    case "timeout": return tr("Aucune connexion au bout de 15 minutes : la tentative a été arrêtée.");
    case "terminal": return tr("Noyau n'a pas pu ouvrir la connexion sur cette machine (tmux manquant ?).");
    default: return tr("La connexion n'a pas abouti.");
  }
}

export function CopyButton({ value, label = "Copier" }) {
  const [state, setState] = useState("");
  async function copy() {
    const done = await writeClipboard(String(value)).catch(() => false);
    setState(done ? "copied" : "failed");
    setTimeout(() => setState(""), 2000);
  }
  return <button type="button" className={`ghost setup-copy ${state}`} onClick={copy}>{state === "copied" ? tr("Copié") : state === "failed" ? tr("Copie refusée") : tr(label)}</button>;
}

export function Code({ children }) {
  return <div className="setup-command"><code>{children}</code><CopyButton value={children} /></div>;
}

export const Chip = ({ ok, warn, danger, children }) => <span className={`setup-chip${ok ? " ok" : warn ? " warn" : danger ? " danger" : ""}`}>{children}</span>;

function InstallEngine({ api, engine, onInstalled }) {
  const [job, setJob] = useState(null);
  const url = `/api/setup/agents/${encodeURIComponent(engine.id)}/install`;
  useEffect(() => {
    if (job?.state !== "running") return undefined;
    const timer = setInterval(async () => {
      const next = await api(url).catch(() => null);
      if (!next) return;
      setJob(next);
      if (next.state === "done") onInstalled();
    }, 2000);
    return () => clearInterval(timer);
  }, [api, job?.state, onInstalled, url]);
  async function start() {
    try { setJob(await api(url, { method: "POST" })); }
    catch (failure) { setJob({ state: "failed", log: failure.message }); }
  }
  // Fin annoncée mais moteur toujours introuvable après rafraîchissement : on le dit au lieu de revenir au bouton.
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (job?.state !== "done") return undefined;
    const timer = setTimeout(() => setMissing(true), 6000);
    return () => clearTimeout(timer);
  }, [job?.state]);
  const running = job?.state === "running";
  return <div className="setup-install">
    <button type="button" className="primary" disabled={running} onClick={start}>{running ? tr("Installation…") : job?.state === "failed" || missing ? tr("Réessayer l'installation") : tr("Installer {0}", engine.label)}</button>
    {job?.state === "done" && missing && <small className="warn">{tr("L'installation s'est terminée, mais le moteur reste introuvable : lance la commande ci-dessous dans un terminal.")}</small>}
    {job?.state === "failed" && <small className="warn">{tr("L'installation a échoué : lance la commande ci-dessous dans un terminal.")}</small>}
    {job?.log && (running || job.state === "failed") && <pre className="setup-install-log">{job.log.split("\n").slice(-8).join("\n")}</pre>}
  </div>;
}

export function LoginPanel({ login, onInput, onRetry, onCancel }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  async function send(event) {
    event.preventDefault();
    setSending(true); setError("");
    try { await onInput({ code }); setCode(""); } catch (failure) { setError(failure.message); } finally { setSending(false); }
  }
  if (login.state === "starting") return <div className="setup-login" role="status"><p className="setup-checking"><span className="setup-spinner" aria-hidden="true" />{tr("Préparation de la connexion…")}</p></div>;
  if (login.state === "retrying") return <div className="setup-login warn" role="status">
    <p><strong>{loginMessage(login.error)}</strong></p>
    <p className="setup-checking"><span className="setup-spinner" aria-hidden="true" />{tr("Nouvel essai automatique dans un instant…")}</p>
    <div className="setup-login-actions"><button type="button" className="ghost" onClick={onCancel}>{tr("Annuler")}</button></div>
  </div>;
  if (login.state === "failed") return <div className="setup-login danger" role="alert">
    <p><strong>{loginMessage(login.error)}</strong></p>
    {login.error?.detail && <small className="setup-login-detail">{tr("Détail : {0}", login.error.detail)}</small>}
    <div className="setup-login-actions">
      <button type="button" className="primary" onClick={onRetry}>{tr("Réessayer")}</button>
      <button type="button" className="ghost" onClick={onCancel}>{tr("Plus tard")}</button>
    </div>
  </div>;
  return <div className="setup-login">
    {login.url ? <ol className="setup-login-steps">
      <li>
        <span>{tr("Ouvre la page de connexion et connecte-toi avec ton abonnement.")}</span>
        <div className="setup-login-row">
          <a className="primary setup-login-open" href={login.url} target="_blank" rel="noreferrer noopener">{tr("Ouvrir la page de connexion")}</a>
          <CopyButton value={login.url} label="Copier le lien" />
        </div>
      </li>
      {login.userCode && <li>
        <span>{tr("Sur cette page, saisis ce code :")}</span>
        <div className="setup-login-row"><code className="setup-login-code">{login.userCode}</code><CopyButton value={login.userCode} /></div>
      </li>}
      {login.needsCode ? <li>
        <span>{tr("La page affiche ensuite un code : colle-le ici.")}</span>
        <form className="setup-login-row" onSubmit={send}>
          <input type="text" value={code} onChange={(event) => setCode(event.target.value)} aria-label={tr("Code de connexion")} placeholder={tr("Colle le code ici")} autoComplete="off" spellCheck={false} />
          <button type="submit" className="primary" disabled={sending || code.trim().length < 4}>{tr("Valider")}</button>
        </form>
        {error && <small className="setup-login-error" role="alert">{error}</small>}
      </li> : <li><span>{tr("Cet écran passe à « Connecté » tout seul dès que c'est fait.")}</span></li>}
    </ol> : <>
      <p className="setup-note">{tr("Le moteur attend une réponse dans son terminal :")}</p>
      {login.lines?.length > 0 && <pre className="setup-install-log">{login.lines.join("\n")}</pre>}
      <div className="setup-login-row">
        <button type="button" className="ghost" onClick={() => onInput({ key: "Up" })} aria-label={tr("Flèche haut")}>↑</button>
        <button type="button" className="ghost" onClick={() => onInput({ key: "Down" })} aria-label={tr("Flèche bas")}>↓</button>
        <button type="button" className="ghost" onClick={() => onInput({ key: "Enter" })}>{tr("Entrée")}</button>
      </div>
    </>}
    <div className="setup-login-actions"><button type="button" className="ghost" onClick={onCancel}>{tr("Annuler")}</button></div>
  </div>;
}

function AccountRow({ api, engine, account, onChanged }) {
  const [login, setLogin] = useState(account.login || null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const base = `/api/setup/accounts/${encodeURIComponent(engine.id)}/${encodeURIComponent(account.id)}`;
  // Connexion abandonnée (« Plus tard ») : une liste rechargée juste avant ne doit pas la faire revenir.
  const dismissed = useRef(0);
  useEffect(() => { if (account.login && (account.login.startedAt ?? 0) > dismissed.current) setLogin(account.login); }, [account.login]);
  const active = ACTIVE.has(login?.state);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(async () => {
      const next = await api(`${base}/login`).catch(() => null);
      if (!next?.login) return;
      setLogin(next.login);
      if (next.login.state === "connected") { setLogin(null); onChanged(); }
    }, 1500);
    return () => clearInterval(timer);
  }, [active, api, base, onChanged]);
  const start = useCallback(async () => {
    setError("");
    try { setLogin((await api(`${base}/login`, { method: "POST" })).login); }
    catch (failure) { setError(failure.message); }
  }, [api, base]);
  // Compte qu'on vient d'ajouter : la connexion démarre seule.
  useEffect(() => { if (account.autoStart && !account.connected) void start(); }, [account.autoStart, account.connected, start]);
  async function input(payload) {
    const next = (await api(`${base}/login/input`, { method: "POST", body: JSON.stringify(payload) })).login;
    if (next?.state === "connected") { setLogin(null); onChanged(); } else setLogin(next);
  }
  async function cancel() {
    dismissed.current = Math.max(dismissed.current, login?.startedAt ?? 0);
    setLogin(null);
    await api(`${base}/login`, { method: "DELETE" }).catch(() => {});
  }
  async function remove() {
    try { await api(base, { method: "DELETE" }); onChanged(); } catch (failure) { setError(failure.message); }
  }
  const chip = account.connected ? <Chip ok>{planLabel(account.plan) ? tr("Connecté · {0}", planLabel(account.plan)) : tr("Connecté")}</Chip>
    : login?.state === "failed" ? <Chip danger>{tr("Échec de connexion")}</Chip>
    : login?.state === "retrying" ? <Chip warn>{tr("Nouvel essai…")}</Chip>
    : active ? <Chip warn>{tr("Connexion en cours")}</Chip>
    : <Chip>{tr("Non connecté")}</Chip>;
  return <li className="setup-account" data-account={account.id}>
    <div className="setup-account-head">
      <span className="setup-account-name">{account.main ? tr("Compte principal") : account.name}</span>
      {chip}
      <span className="setup-account-actions">
        {!account.connected && !login && engine.guided && <button type="button" className="primary" onClick={start}>{tr("Se connecter")}</button>}
        {!account.main && !active && (confirming
          ? <><button type="button" className="danger" onClick={remove}>{tr("Retirer ce compte")}</button><button type="button" className="ghost" onClick={() => setConfirming(false)}>{tr("Garder")}</button></>
          : <button type="button" className="ghost" onClick={() => setConfirming(true)}>{tr("Retirer")}</button>)}
      </span>
    </div>
    {error && <small className="setup-login-error" role="alert">{error}</small>}
    {login && login.state !== "connected" && <LoginPanel login={login} onInput={input} onRetry={start} onCancel={cancel} />}
  </li>;
}

function AddAccount({ api, engine, onAdded }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  async function add(event) {
    event.preventDefault();
    setError("");
    try {
      const { account } = await api(`/api/setup/accounts/${encodeURIComponent(engine.id)}`, { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      setOpen(false); setName("");
      onAdded(account.id);
    } catch (failure) { setError(failure.message); }
  }
  if (!open) return <button type="button" className="ghost setup-add-account" onClick={() => setOpen(true)}>{tr("Ajouter un autre compte {0}", engine.label)}</button>;
  return <form className="setup-add-form" onSubmit={add}>
    <input type="text" value={name} onChange={(event) => setName(event.target.value)} aria-label={tr("Nom du compte")} placeholder={tr("Nom du compte (ex. Travail)")} autoFocus maxLength={60} />
    <button type="submit" className="primary" disabled={!name.trim()}>{tr("Ajouter")}</button>
    <button type="button" className="ghost" onClick={() => { setOpen(false); setError(""); }}>{tr("Annuler")}</button>
    {error && <small className="setup-login-error" role="alert">{error}</small>}
  </form>;
}

function EngineCard({ api, engine, legacy, onChanged, onAdded, fresh }) {
  const connected = engine.accounts.filter((account) => account.connected).length;
  return <article className={`setup-card setup-engine${connected ? " ready" : ""}`} data-engine={engine.id}>
    <header>
      <strong>{engine.label}</strong>
      {engine.installed ? <Chip ok>{tr("Installé")}{engine.version ? ` · ${engine.version}` : ""}</Chip> : <Chip>{tr("Non installé")}</Chip>}
      {engine.installed && engine.accounts.length > 1 && <Chip ok={connected > 0}>{trCount(connected, "{0} compte connecté", "{0} comptes connectés")}</Chip>}
    </header>
    {!engine.installed && <>
      {api && ONE_CLICK.has(engine.id) && <InstallEngine api={api} engine={engine} onInstalled={onChanged} />}
      {engine.install ? <><small>{ONE_CLICK.has(engine.id) ? tr("Ou dans un terminal de cette machine :") : tr("Pour l'installer, dans un terminal de cette machine :")}</small><Code>{engine.install}</Code></> : engine.docs && <small><a href={engine.docs} target="_blank" rel="noreferrer">{tr("Instructions d'installation")}</a></small>}
    </>}
    {engine.installed && <ul className="setup-accounts">
      {engine.accounts.map((account) => <AccountRow key={account.id} api={api} engine={engine} account={{ ...account, autoStart: fresh === `${engine.id}:${account.id}` }} onChanged={onChanged} />)}
    </ul>}
    {engine.installed && !engine.guided && !engine.accounts.every((account) => account.connected) && legacy?.login && <>
      <small>{tr("Pour te connecter, lance dans un terminal de cette machine :")}</small>
      <Code>{legacy.login}</Code>
    </>}
    {engine.installed && engine.multi && engine.guided && <AddAccount api={api} engine={engine} onAdded={(id) => onAdded(`${engine.id}:${id}`)} />}
  </article>;
}

/** Vue sans l'API des comptes (ancien serveur, profil non principal) : état et commandes, comme avant. */
function engineFromStatus(agent) {
  return { id: agent.id, label: agent.label, installed: agent.installed, version: agent.version, install: agent.install, docs: agent.docs, multi: false, guided: false, accounts: agent.installed ? [{ id: "main", name: "Compte principal", main: true, connected: agent.signedIn }] : [] };
}

export default function AccountsStep({ api, status, onRefreshStatus }) {
  const [engines, setEngines] = useState(null);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState(null);
  const busy = useRef(false);
  const load = useCallback(async () => {
    if (busy.current || !api) return;
    busy.current = true;
    try { setEngines((await api("/api/setup/accounts")).engines || []); setFailed(false); }
    catch { setFailed(true); }
    finally { busy.current = false; }
  }, [api]);
  useEffect(() => { void load(); const timer = setInterval(load, 5000); return () => clearInterval(timer); }, [load]);
  const changed = useCallback(() => { void load(); onRefreshStatus?.(); }, [load, onRefreshStatus]);
  const list = engines && !failed ? engines : (status.agents || []).map(engineFromStatus);
  const legacy = Object.fromEntries((status.agents || []).map((agent) => [agent.id, agent]));
  const ready = list.filter((engine) => engine.accounts.some((account) => account.connected));
  const shown = list.filter((engine) => engine.installed || FEATURED.has(engine.id));
  const others = list.filter((engine) => !engine.installed && !FEATURED.has(engine.id));
  if (!engines && !failed && api) return <div className="setup-engines" aria-busy="true">{[0, 1].map((index) => <div key={index} className="setup-card setup-skeleton" />)}</div>;
  const card = (engine) => <EngineCard key={engine.id} api={api} engine={engine} legacy={legacy[engine.id]} onChanged={changed} onAdded={(key) => { setFresh(key); void load(); }} fresh={fresh} />;
  return <>
    <p className={`setup-live${ready.length ? " ok" : ""}`} role="status"><i aria-hidden="true" />{ready.length ? tr("Prêt : {0}", ready.map((engine) => engine.label).join(", ")) : tr("Aucun compte connecté pour l'instant")}</p>
    <div className="setup-engines">{shown.map(card)}</div>
    {others.length > 0 && <details className="setup-more">
      <summary>{trCount(others.length, "Autre moteur ({0})", "Autres moteurs ({0})")}</summary>
      <div className="setup-engines">{others.map(card)}</div>
    </details>}
  </>;
}
