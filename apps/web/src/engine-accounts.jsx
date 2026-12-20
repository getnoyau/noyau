// SPDX-License-Identifier: AGPL-3.0-only
// Accounts of the other engines (Gemini CLI, Antigravity, OpenCode…): settings, in-app sign-in, plan and quota,
// and the account an agent runs on. Each person sees and manages only the accounts they added.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./setup-guide.css";
import "./engine-accounts.css";
import "./subscriptions-settings.css";
import { tr } from "./i18n.js";
import { ManualPlanSelect, PlanBadge } from "./plan-badge.jsx";
import { LoginPanel } from "./setup-accounts.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { InfoTip } from "./info-tip.jsx";
import { AccountStatus, AccountGroup, AddAccountForm, RemoveAccountButton } from "./account-group.jsx";

const ACTIVE = new Set(["starting", "waiting", "retrying"]);
const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("common.left2", window.label, window.remainingPercent)).join(" · ");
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
  const chip = account.connected ? <AccountStatus tone="ok">{tr("common.connected")}</AccountStatus>
    : login?.state === "failed" ? <AccountStatus tone="danger">{tr("common.signFailed")}</AccountStatus>
    : active ? <AccountStatus tone="warn">{tr("common.signing")}</AccountStatus>
    : <AccountStatus>{tr("common.notConnected")}</AccountStatus>;
  const quota = account.connected ? quotaText(account.quota) : "";
  return <div className="engine-row nyacc-row" data-account={account.id}>
    <div>
      {editing
        ? <input aria-label={tr("common.accountName")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} autoFocus/>
        : <b>{account.name}<PlanBadge plan={account.plan} provider={account.engine}/></b>}
      <span className="nyacc-meta">{chip}{quota && <small>{quota}</small>}</span>
    </div>
    <span className="engine-row-actions">
      {!account.connected && !active && guided && <button type="button" className="primary" disabled={busy} onClick={start}>{tr("common.sign")}</button>}
      {account.connected && !active && guided && <button type="button" className="ghost" disabled={busy} onClick={start}>{tr("common.reconnect")}</button>}
      {editing
        ? <><button type="button" className="ghost" disabled={busy || !name.trim()} onClick={() => act(async () => { await api(base, { method: "PATCH", body: JSON.stringify({ name }) }); setEditing(false); })}>{tr("common.save")}</button><button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(false); setName(account.name); }}>{tr("common.cancel")}</button></>
        : <button type="button" className="ghost" disabled={busy} onClick={() => setEditing(true)}>{tr("common.rename")}</button>}
      <RemoveAccountButton name={account.name} disabled={busy || active} onClick={async () => { if (await noyauConfirm(tr("engine.removeAccountSignFilesStay"), { tone: "danger", confirmLabel: tr("common.remove") })) act(() => api(base, { method: "DELETE" })); }}/>
    </span>
    {!account.detectedPlan && <label className="nyacc-plan-row"><span>{tr("engine.plan")}</span>
      <ManualPlanSelect plans={engine?.plans} value={account.manualPlan} disabled={busy} label={tr("common.plan", account.name)} onChange={(plan) => act(() => api(base, { method: "PATCH", body: JSON.stringify({ manualPlan: plan }) }))}/>
      {account.manualPlan && <InfoTip>{tr("engine.setHandDetectedPlanWill")}</InfoTip>}
    </label>}
    {error && <small className="setup-login-error" role="alert">{error}</small>}
    {login && login.state !== "connected" && <div className="nyacc-login"><LoginPanel login={login} onInput={input} onRetry={start} onCancel={cancel}/></div>}
  </div>;
}

export function EngineAccountsSettings({ api }) {
  const [data, setData] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [note, setNote] = useState("");
  const load = useCallback(() => api("/api/engine-accounts").then((result) => { setData({ engines: result?.engines || [], accounts: result?.accounts || [], guided: Boolean(result?.guided) }); setNote(""); }).catch((error) => setNote(error.message)), [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);
  const onChanged = useCallback(() => { void load(); changed(); }, [load]);
  if (!data) return note ? <small role="alert">{note}</small> : null;
  const installed = data.engines.filter((item) => item.installed);
  if (!installed.length && !data.accounts.length) return null;
  async function add(engine, name, close) {
    try {
      const { account } = await api("/api/engine-accounts", { method: "POST", body: JSON.stringify({ engine, name }) });
      setFresh(account.id); close(); onChanged(); return true;
    } catch (error) { setNote(error.message); return false; }
  }
  // Installed engines always show (with their +); an engine that is gone shows only while it still holds accounts.
  const groups = data.engines.map((item) => [item, data.accounts.filter((account) => account.engine === item.id)]).filter(([item, accounts]) => accounts.length || item.installed);
  return <div className="nyacc" id="comptes-moteurs">
    {!data.guided && <small className="nysub-hint">{tr("engine.guidedSignUnavailableMachineTmux")}</small>}
    {groups.map(([item, accounts]) => <AccountGroup key={item.id} engine={item.id} label={item.label} className="nyacc-group" note={!item.quota && tr("engine.quotaNotReportedEngine")}
      addForm={item.installed ? (close) => <AddAccountForm label={tr("accounts.accountNameOf", item.label)} placeholder={tr("common.accountNameEGWork")} onCancel={close} onSubmit={(name) => add(item.id, name, close)}/> : null}
      empty={accounts.length === 0 && <small>{tr("common.noAdditionalAccountsAdded")}</small>}>
      {accounts.length > 0 && <div className="engine-rows">{accounts.map((account) => <AccountRow key={account.id} api={api} engine={item} guided={data.guided && item.installed} account={account.id === fresh ? { ...account, autoStart: true } : account} onChanged={onChanged}/>)}</div>}
    </AccountGroup>)}
    {note && <small role="status">{note}</small>}
  </div>;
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
    if (!await noyauConfirm(tr("common.agentRestartsAccountResumesConversation"))) return;
    setBusy(true); setNote("");
    try { await api(url, { method: "POST", body: JSON.stringify({ accountId: choice || null }) }); setData((old) => ({ ...old, current: choice || null })); setNote(tr("common.agentRestartedAccount")); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <div className="engine-effort engine-account-picker">
    <label htmlFor="engine-account-select"><strong>{tr("engine.engineAccount")}</strong></label>
    <select id="engine-account-select" value={choice} disabled={busy || working} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{tr("common.pcsUsualAccount")}</option>
      {data.accounts.map((account) => <option key={account.id} value={account.id} disabled={(!account.connected || account.enabled === false) && account.id !== data.current}>{account.name}{account.enabled === false ? ` · ${tr("common.disabled")}` : account.connected ? "" : ` · ${tr("common.signPending")}`}</option>)}
    </select>
    <small>{tr("engine.sameWorkingFolderResumedOther")}</small>
    <button type="button" className="ghost" disabled={busy || working || choice === (data.current || "")} onClick={apply}>{tr("common.switchAccount")}</button>
    {note && <small role="status">{note}</small>}
  </div>;
}
