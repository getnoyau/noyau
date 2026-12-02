// SPDX-License-Identifier: AGPL-3.0-only
// Accounts of the other engines (Gemini CLI, Antigravity, OpenCode…): settings, in-app sign-in, plan and quota,
// and the account an agent runs on. Each person sees and manages only the accounts they added.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./setup-guide.css";
import "./engine-accounts.css";
import "./subscriptions-settings.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { ManualPlanSelect, PlanBadge } from "./plan-badge.jsx";
import { Chip, LoginPanel } from "./setup-accounts.jsx";
import { noyauConfirm } from "./dialog-host.jsx";

const ACTIVE = new Set(["starting", "waiting", "retrying"]);
const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("{0} : {1} % restant", window.label, window.remainingPercent)).join(" · ");
const changed = () => window.dispatchEvent(new Event("noyau:engine-accounts-changed"));

function AccountRow({ api, account, engine, guided, onChanged }) {
  const base = `/api/engine-accounts/${encodeURIComponent(account.id)}`;
  const [login, setLogin] = useState(account.login || null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dismissed = useRef(0);
  useEffect(() => { if (account.login && (account.login.startedAt ?? 0) > dismissed.current) setLogin(account.login); }, [account.login]);
  const active = ACTIVE.has(login?.state);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(async () => {
      const next = await api(`${base}/login`).catch(() => null);
      if (!next?.login) return;
      if (next.login.state === "connected") { setLogin(null); onChanged(); } else setLogin(next.login);
    }, 1500);
    return () => clearInterval(timer);
  }, [active, api, base, onChanged]);
  async function act(request) {
    setBusy(true); setError("");
    try { await request(); onChanged(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const start = useCallback(async () => {
    setError("");
    try { setLogin((await api(`${base}/login`, { method: "POST" })).login); } catch (failure) { setError(failure.message); }
  }, [api, base]);
  useEffect(() => { if (account.autoStart && !account.connected && guided) void start(); }, [account.autoStart, account.connected, guided, start]);
  async function input(payload) {
    const next = (await api(`${base}/login/input`, { method: "POST", body: JSON.stringify(payload) })).login;
    if (next?.state === "connected") { setLogin(null); onChanged(); } else setLogin(next);
  }
  async function cancel() {
    dismissed.current = Math.max(dismissed.current, login?.startedAt ?? 0);
    setLogin(null);
    await api(`${base}/login`, { method: "DELETE" }).catch(() => {});
  }
  const chip = account.connected ? <Chip ok>{tr("Connecté")}</Chip>
    : login?.state === "failed" ? <Chip danger>{tr("Échec de connexion")}</Chip>
    : active ? <Chip warn>{tr("Connexion en cours")}</Chip>
    : <Chip>{tr("Non connecté")}</Chip>;
  const quota = account.connected ? quotaText(account.quota) : "";
  return <div className="engine-row nyacc-row" data-account={account.id}>
    <div>
      {editing
        ? <input aria-label={tr("Nom du compte")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} autoFocus/>
        : <b>{account.name}<PlanBadge plan={account.plan} provider={account.engine}/></b>}
      <span className="nyacc-meta">{chip}{quota && <small>{quota}</small>}</span>
    </div>
    <span className="engine-row-actions">
      {!account.connected && !active && guided && <button type="button" className="primary" disabled={busy} onClick={start}>{tr("Se connecter")}</button>}
      {account.connected && !active && guided && <button type="button" className="ghost" disabled={busy} onClick={start}>{tr("Reconnecter")}</button>}
      {editing
        ? <><button type="button" className="ghost" disabled={busy || !name.trim()} onClick={() => act(async () => { await api(base, { method: "PATCH", body: JSON.stringify({ name }) }); setEditing(false); })}>{tr("Enregistrer")}</button><button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(false); setName(account.name); }}>{tr("Annuler")}</button></>
        : <button type="button" className="ghost" disabled={busy} onClick={() => setEditing(true)}>{tr("Renommer")}</button>}
      <button type="button" className="ghost" disabled={busy || active} onClick={async () => { if (await noyauConfirm(tr("Retirer ce compte ? Ses fichiers de connexion restent sur le serveur."))) act(() => api(base, { method: "DELETE" })); }}>{tr("Retirer")}</button>
    </span>
    {!account.detectedPlan && <label className="nyacc-plan-row"><span>{tr("Offre")}</span>
      <ManualPlanSelect plans={engine?.plans} value={account.manualPlan} disabled={busy} label={tr("Offre de {0}", account.name)} onChange={(plan) => act(() => api(base, { method: "PATCH", body: JSON.stringify({ manualPlan: plan }) }))}/>
      {account.manualPlan && <small>{tr("Choisie à la main : l'offre détectée la remplacera dès que le moteur la donne.")}</small>}
    </label>}
    {error && <small className="setup-login-error" role="alert">{error}</small>}
    {login && login.state !== "connected" && <div className="nyacc-login"><LoginPanel login={login} onInput={input} onRetry={start} onCancel={cancel}/></div>}
  </div>;
}

export function EngineAccountsSettings({ api }) {
  const [data, setData] = useState(null);
  const [engine, setEngine] = useState("");
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState(null);
  const [note, setNote] = useState("");
  const load = useCallback(() => api("/api/engine-accounts").then((result) => { setData({ engines: result?.engines || [], accounts: result?.accounts || [], guided: Boolean(result?.guided) }); setNote(""); }).catch((error) => setNote(error.message)), [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);
  const onChanged = useCallback(() => { void load(); changed(); }, [load]);
  if (!data) return note ? <article className="setting-select-row nyacc"><div><small role="alert">{note}</small></div></article> : null;
  const installed = data.engines.filter((item) => item.installed);
  if (!installed.length && !data.accounts.length) return null;
  const selected = engine || installed[0]?.id || "";
  async function add(event) {
    event.preventDefault();
    try {
      const { account } = await api("/api/engine-accounts", { method: "POST", body: JSON.stringify({ engine: selected, name: name.trim() }) });
      setName(""); setFresh(account.id); onChanged();
    } catch (error) { setNote(error.message); }
  }
  const groups = data.engines.map((item) => [item, data.accounts.filter((account) => account.engine === item.id)]).filter(([item, accounts]) => accounts.length || item.installed);
  return <article className="setting-select-row module-settings engine-settings codex-accounts-settings nyacc" id="comptes-moteurs"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("Comptes des autres moteurs")}</strong>
    <p>{tr("Plusieurs comptes Antigravity, Gemini CLI, OpenCode, Cursor, Grok ou Pi : chacun garde sa propre connexion, dans son propre dossier. Ces comptes sont à toi : les autres profils ne les voient pas. Sans compte choisi, un agent utilise la connexion habituelle de ce PC.")}</p>
    {installed.length > 0 && <form className="engine-row-actions nyacc-add" onSubmit={add}>
      <select aria-label={tr("Moteur du compte")} value={selected} onChange={(event) => setEngine(event.target.value)}>
        {installed.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <input aria-label={tr("Nom du compte")} placeholder={tr("Nom du compte (ex. Travail)")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
      <button className="primary" disabled={!name.trim() || !selected}>{tr("Ajouter un compte")}</button>
    </form>}
    {!data.guided && <small className="nysub-hint">{tr("Connexion guidée indisponible sur cette machine (tmux manquant).")}</small>}
    {groups.map(([item, accounts]) => accounts.length > 0 && <div className="nyacc-group" key={item.id} data-engine={item.id}>
      <span className="nysub-engine">{item.label}{!item.quota && <small> · {tr("quota non communiqué par ce moteur")}</small>}</span>
      <div className="engine-rows">{accounts.map((account) => <AccountRow key={account.id} api={api} engine={item} guided={data.guided && item.installed} account={account.id === fresh ? { ...account, autoStart: true } : account} onChanged={onChanged}/>)}</div>
    </div>)}
    {note && <small role="status">{note}</small>}
  </div></article>;
}

// Model panel of an agent on one of these engines: same thread, relaunched on another account.
export function EngineAccountPicker({ api, session, working }) {
  const [data, setData] = useState(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const url = `/api/sessions/${encodeURIComponent(session.id)}/engine-account`;
  useEffect(() => { api(url).then((result) => { setData(result); setChoice(result.current || ""); }).catch(() => setData(null)); }, [session.id]);
  if (!data?.accounts?.length) return null;
  async function apply() {
    if (!await noyauConfirm(tr("L'agent redémarre sur ce compte et reprend sa conversation. Continuer ?"))) return;
    setBusy(true); setNote("");
    try { await api(url, { method: "POST", body: JSON.stringify({ accountId: choice || null }) }); setData((old) => ({ ...old, current: choice || null })); setNote(tr("Agent relancé sur ce compte.")); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <div className="engine-effort engine-account-picker">
    <label htmlFor="engine-account-select"><strong>{tr("Compte du moteur")}</strong></label>
    <select id="engine-account-select" value={choice} disabled={busy || working} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{tr("Compte habituel de ce PC")}</option>
      {data.accounts.map((account) => <option key={account.id} value={account.id} disabled={(!account.connected || account.enabled === false) && account.id !== data.current}>{account.name}{account.enabled === false ? ` · ${tr("Désactivé")}` : account.connected ? "" : ` · ${tr("Connexion à terminer")}`}</option>)}
    </select>
    <small>{tr("Même dossier de travail, reprise sur l'autre compte.")}</small>
    <button type="button" className="ghost" disabled={busy || working || choice === (data.current || "")} onClick={apply}>{tr("Changer de compte")}</button>
    {note && <small role="status">{note}</small>}
  </div>;
}
