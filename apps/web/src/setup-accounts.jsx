// SPDX-License-Identifier: AGPL-3.0-only
// Assistant > Accounts: one or more accounts per engine, guided sign-in (link, code, retry) without a terminal.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { writeClipboard } from "./copy-text.js";
import { tr, trCount } from "./i18n.js";
import { planLabel } from "./plan-badge.jsx";

const ACTIVE = new Set(["starting", "waiting", "retrying"]);
// Engines offered even if not installed; the others are grouped under "Other engines".
const FEATURED = new Set(["claude", "codex", "antigravity"]);
const ONE_CLICK = new Set(["claude", "codex"]);

export function loginMessage(error) {
  switch (error?.kind) {
    case "network": return tr("setup.machineCannotReachInternetCheck");
    case "expired": return tr("setup.signTimedOutStartAgain");
    case "refused": return tr("setup.signRefusedWrongCodeTry");
    case "missing": return tr("setup.engineNoLongerInstalledMachine");
    case "timeout": return tr("setup.noSignAfter15Minutes");
    case "terminal": return tr("setup.noyauCouldNotStartSign");
    default: return tr("setup.signDidNotComplete");
  }
}

export function CopyButton({ value, label = "Copy" }) {
  const [state, setState] = useState("");
  async function copy() {
    const done = await writeClipboard(String(value)).catch(() => false);
    setState(done ? "copied" : "failed");
    setTimeout(() => setState(""), 2000);
  }
  return <button type="button" className={`ghost setup-copy ${state}`} onClick={copy}>{state === "copied" ? tr("common.copied") : state === "failed" ? tr("common.copyRefused") : tr(label)}</button>;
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
      if (next.state === "done") { onInstalled(); window.dispatchEvent(new Event("noyau:engines-changed")); }
    }, 2000);
    return () => clearInterval(timer);
  }, [api, job?.state, onInstalled, url]);
  async function start() {
    try { setJob(await api(url, { method: "POST" })); }
    catch (failure) { setJob({ state: "failed", log: failure.message }); }
  }
  // End announced but engine still not found after refresh: say so instead of going back to the button.
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (job?.state !== "done") return undefined;
    const timer = setTimeout(() => setMissing(true), 6000);
    return () => clearTimeout(timer);
  }, [job?.state]);
  const running = job?.state === "running";
  return <div className="setup-install">
    <button type="button" className="primary" disabled={running} onClick={start}>{running ? tr("common.installing") : job?.state === "failed" || missing ? tr("setup.retryInstallation") : tr("setup.install", engine.label)}</button>
    {job?.state === "done" && missing && <small className="warn">{tr("setup.installFinishedButEngineStill")}</small>}
    {job?.state === "failed" && <small className="warn">{tr("setup.installationFailedRunCommandBelow")}</small>}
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
  if (login.state === "starting") return <div className="setup-login" role="status"><p className="setup-checking"><span className="setup-spinner" aria-hidden="true" />{tr("setup.preparingSign")}</p></div>;
  if (login.state === "retrying") return <div className="setup-login warn" role="status">
    <p><strong>{loginMessage(login.error)}</strong></p>
    <p className="setup-checking"><span className="setup-spinner" aria-hidden="true" />{tr("setup.tryingAgainAutomaticallyMoment")}</p>
    <div className="setup-login-actions"><button type="button" className="ghost" onClick={onCancel}>{tr("common.cancel")}</button></div>
  </div>;
  if (login.state === "failed") return <div className="setup-login danger" role="alert">
    <p><strong>{loginMessage(login.error)}</strong></p>
    {login.error?.detail && <small className="setup-login-detail">{tr("setup.details", login.error.detail)}</small>}
    <div className="setup-login-actions">
      <button type="button" className="primary" onClick={onRetry}>{tr("common.retry")}</button>
      <button type="button" className="ghost" onClick={onCancel}>{tr("common.later")}</button>
    </div>
  </div>;
  return <div className="setup-login">
    {login.url ? <ol className="setup-login-steps">
      <li>
        <span>{tr("setup.openSignPageSignSubscription")}</span>
        <div className="setup-login-row">
          <a className="primary setup-login-open" href={login.url} target="_blank" rel="noreferrer noopener">{tr("common.openSignPage")}</a>
          <CopyButton value={login.url} label={tr("misc.copyLink")} />
        </div>
      </li>
      {login.userCode && <li>
        <span>{tr("setup.pageEnterCode")}</span>
        <div className="setup-login-row"><code className="setup-login-code">{login.userCode}</code><CopyButton value={login.userCode} /></div>
      </li>}
      {login.needsCode ? <li>
        <span>{tr("setup.pageThenShowsCodePaste")}</span>
        <form className="setup-login-row" onSubmit={send}>
          <input type="text" value={code} onChange={(event) => setCode(event.target.value)} aria-label={tr("common.signCode")} placeholder={tr("setup.pasteCodeHere")} autoComplete="off" spellCheck={false} />
          <button type="submit" className="primary" disabled={sending || code.trim().length < 4}>{tr("common.approve")}</button>
        </form>
        {error && <small className="setup-login-error" role="alert">{error}</small>}
      </li> : <li><span>{tr("setup.screenSwitchesConnectedOwnOnce")}</span></li>}
    </ol> : <>
      <p className="setup-note">{tr("setup.engineWaitingAnswerTerminal")}</p>
      {login.lines?.length > 0 && <pre className="setup-install-log">{login.lines.join("\n")}</pre>}
      <div className="setup-login-row">
        <button type="button" className="ghost" onClick={() => onInput({ key: "Up" })} aria-label={tr("common.upArrow")}>↑</button>
        <button type="button" className="ghost" onClick={() => onInput({ key: "Down" })} aria-label={tr("common.downArrow")}>↓</button>
        <button type="button" className="ghost" onClick={() => onInput({ key: "Enter" })}>{tr("common.enterTranslatedKeyName")}</button>
      </div>
    </>}
    <div className="setup-login-actions"><button type="button" className="ghost" onClick={onCancel}>{tr("common.cancel")}</button></div>
  </div>;
}

function AccountRow({ api, engine, account, onChanged }) {
  const [login, setLogin] = useState(account.login || null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const base = `/api/setup/accounts/${encodeURIComponent(engine.id)}/${encodeURIComponent(account.id)}`;
  // Sign-in abandoned ("Later"): a list reloaded just before must not bring it back.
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
  // Account just added: sign-in starts on its own.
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
  const chip = account.connected ? <Chip ok>{planLabel(account.plan) ? tr("setup.connected", planLabel(account.plan)) : tr("common.connected")}</Chip>
    : login?.state === "failed" ? <Chip danger>{tr("common.signFailed")}</Chip>
    : login?.state === "retrying" ? <Chip warn>{tr("setup.retrying")}</Chip>
    : active ? <Chip warn>{tr("common.signing")}</Chip>
    : <Chip>{tr("common.notConnected")}</Chip>;
  return <li className="setup-account" data-account={account.id}>
    <div className="setup-account-head">
      <span className="setup-account-name">{account.main ? tr("common.primaryAccount") : account.name}</span>
      {chip}
      <span className="setup-account-actions">
        {!account.connected && !login && engine.guided && <button type="button" className="primary" onClick={start}>{tr("common.sign")}</button>}
        {!account.main && !active && (confirming
          ? <><button type="button" className="danger" onClick={remove}>{tr("setup.removeAccount")}</button><button type="button" className="ghost" onClick={() => setConfirming(false)}>{tr("setup.keep")}</button></>
          : <button type="button" className="ghost" onClick={() => setConfirming(true)}>{tr("common.remove")}</button>)}
      </span>
    </div>
    {error && <small className="setup-login-error" role="alert">{error}</small>}
    {login && login.state !== "connected" && <LoginPanel login={login} onInput={input} onRetry={start} onCancel={cancel} />}
  </li>;
}

// The "add" button sits in the card header; the name form opens below the accounts.
function AddAccount({ api, engine, onAdded, open, setOpen }) {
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
  if (!open) return null;
  return <form className="setup-add-form" onSubmit={add}>
    <input type="text" value={name} onChange={(event) => setName(event.target.value)} aria-label={tr("common.accountName")} placeholder={tr("common.accountNameEGWork")} autoFocus maxLength={60} />
    <button type="submit" className="primary" disabled={!name.trim()}>{tr("common.add")}</button>
    <button type="button" className="ghost" onClick={() => { setOpen(false); setError(""); }}>{tr("common.cancel")}</button>
    {error && <small className="setup-login-error" role="alert">{error}</small>}
  </form>;
}

// Engines outside the one-click pair: the registry installs them (npm or their official script), no terminal.
function RegistryInstall({ api, engine, onInstalled }) {
  const [state, setState] = useState("");
  const [error, setError] = useState("");
  async function start() {
    setState("running"); setError("");
    try { await api(`/api/engine-registry/${encodeURIComponent(engine.id)}/install`, { method: "POST", body: "{}" }); setState(""); onInstalled(); window.dispatchEvent(new Event("noyau:engines-changed")); }
    catch (failure) { setState("failed"); setError(failure.message); }
  }
  return <div className="setup-install">
    <button type="button" className="primary" disabled={state === "running"} onClick={start}>{state === "running" ? tr("common.installing") : state === "failed" ? tr("setup.retryInstallation") : tr("setup.install", engine.label)}</button>
    {error && <small className="warn" role="alert">{error}</small>}
  </div>;
}

function EngineCard({ api, engine, legacy, onChanged, onAdded, fresh }) {
  const connected = engine.accounts.filter((account) => account.connected).length;
  const [adding, setAdding] = useState(false);
  const canAdd = engine.installed && engine.multi && engine.guided;
  return <article className={`setup-card setup-engine${connected ? " ready" : ""}`} data-engine={engine.id}>
    <header>
      <strong>{engine.label}</strong>
      {engine.installed ? <Chip ok>{tr("common.installed")}{engine.version ? ` · ${engine.version}` : ""}</Chip> : <Chip>{tr("common.notInstalled")}</Chip>}
      {engine.installed && engine.accounts.length > 1 && <Chip ok={connected > 0}>{trCount(connected, "setup.accountConnected", "setup.accountsConnected")}</Chip>}
      {canAdd && !adding && <button type="button" className="ghost setup-add-account" title={tr("setup.addAnotherAccount", engine.label)} onClick={() => setAdding(true)}>{tr("common.addAccount")}</button>}
    </header>
    {!engine.installed && <div className="setup-install-row">
      {api && (ONE_CLICK.has(engine.id) ? <InstallEngine api={api} engine={engine} onInstalled={onChanged} /> : <RegistryInstall api={api} engine={engine} onInstalled={onChanged} />)}
      {/* The command stays reachable for experts, folded: the button is the way. */}
      {engine.install ? <details className="setup-manual"><summary>{tr("setup.installManually")}</summary><small>{tr("setup.installTerminalMachine")}</small><Code>{engine.install}</Code></details> : engine.docs && <small><a href={engine.docs} target="_blank" rel="noreferrer">{tr("setup.installationInstructions")}</a></small>}
    </div>}
    {engine.installed && <ul className="setup-accounts">
      {engine.accounts.map((account) => <AccountRow key={account.id} api={api} engine={engine} account={{ ...account, autoStart: fresh === `${engine.id}:${account.id}` }} onChanged={onChanged} />)}
    </ul>}
    {engine.installed && !engine.guided && !engine.accounts.every((account) => account.connected) && legacy?.login && <details className="setup-manual">
      <summary>{tr("setup.signManually")}</summary>
      <small>{tr("setup.signRunTerminalMachine")}</small>
      <Code>{legacy.login}</Code>
    </details>}
    {canAdd && <AddAccount api={api} engine={engine} open={adding} setOpen={setAdding} onAdded={(id) => onAdded(`${engine.id}:${id}`)} />}
  </article>;
}

/** View without the accounts API (old server, non-main profile): state and commands, as before. */
function engineFromStatus(agent) {
  return { id: agent.id, label: agent.label, installed: agent.installed, version: agent.version, install: agent.install, docs: agent.docs, multi: false, guided: false, accounts: agent.installed ? [{ id: "main", name: tr("common.primaryAccount"), main: true, connected: agent.signedIn }] : [] };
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
    <p className={`setup-live${ready.length ? " ok" : ""}`} role="status"><i aria-hidden="true" />{ready.length ? tr("setup.ready", ready.map((engine) => engine.label).join(", ")) : tr("setup.noAccountConnectedYet")}</p>
    <div className="setup-engines">{shown.map(card)}</div>
    {others.length > 0 && <details className="setup-more">
      <summary>{trCount(others.length, "setup.otherEngine", "setup.otherEngines")}</summary>
      <div className="setup-engines">{others.map(card)}</div>
    </details>}
  </>;
}
