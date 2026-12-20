// SPDX-License-Identifier: AGPL-3.0-only
// Extra Codex accounts (settings) and account choice for a Codex agent.
import React, { useEffect, useState } from "react";
import { tr } from "./i18n.js";
import { SignInModal } from "./sign-in-modal.jsx";
import { PlanBadge } from "./plan-badge.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { AccountStatus, AccountGroup, AddAccountForm, RemoveAccountButton } from "./account-group.jsx";

const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("common.left2", window.label, window.remainingPercent)).join(" · ");

export function CodexAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState("");
  const [signing, setSigning] = useState(null);
  const load = () => api("/api/codex-accounts").then((result) => setAccounts(result.accounts || [])).catch((error) => { setAccounts(null); setNote(error.message); });
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 15_000);
    return () => clearInterval(timer);
  }, []);
  async function act(request) {
    setBusy(true); setNote("");
    try { await request(); setEditing(null); await load(); window.dispatchEvent(new Event("noyau:codex-accounts-changed")); } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <AccountGroup engine="codex" label={tr("common.codex")} className="codex-accounts-settings"
    addForm={(close) => <AddAccountForm label={tr("codex.codexAccountName")} busy={busy} onCancel={close} onSubmit={async (name) => { let added = false; await act(async () => { const result = await api("/api/codex-accounts", { method: "POST", body: JSON.stringify({ name }) }); setSigning(result.account); added = true; close(); }); return added; }}/>}
    empty={<>
      {accounts && accounts.length === 0 && <small>{tr("common.noAdditionalAccountsAdded")}</small>}
      {note && <small role="status">{note}</small>}
      {signing && <SignInModal api={api} engine="codex" account={signing.id} name={`Codex · ${signing.name}`} onClose={() => setSigning(null)} onConnected={() => { load(); window.dispatchEvent(new Event("noyau:codex-accounts-changed")); }}/>}
    </>}>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("codex.codexAccountName")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)}/> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="codex"/></b>}
        <span className="nyacc-meta">{account.connected ? <AccountStatus tone="ok">{tr("common.connected")}</AccountStatus> : <AccountStatus>{tr("common.signPending")}</AccountStatus>}{account.connected && account.method && <small>{tr(account.method)}</small>}{account.connected && quotaText(account.quota) && <small>{quotaText(account.quota)}</small>}</span>
      </div>
      <span className="engine-row-actions">
        <button type="button" className={account.connected ? "ghost" : "primary"} onClick={() => setSigning(account)}>{account.connected ? tr("common.reconnect") : tr("common.sign")}</button>
        {editing === account.id
          ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ name: editName }) }))}>{tr("common.save")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("common.cancel")}</button></>
          : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("common.rename")}</button>}
        <RemoveAccountButton name={account.name} disabled={busy} onClick={async () => { if (await noyauConfirm(tr("codex.removeCodexAccountSignFiles"), { tone: "danger", confirmLabel: tr("common.remove") })) act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" })); }}/>
      </span>
    </div>)}</div>
  </AccountGroup>;
}

// In a Codex agent's "Model" panel: same thread, restarted on another account.
export function CodexAccountPicker({ api, session, working }) {
  const [data, setData] = useState(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const url = `/api/sessions/${encodeURIComponent(session.id)}/codex-account`;
  useEffect(() => { api(url).then((result) => { setData(result); setChoice(result.current || ""); }).catch(() => setData(null)); }, [session.id]);
  if (!data?.accounts?.length) return null;
  async function apply() {
    if (!(await noyauConfirm(tr("common.agentRestartsAccountResumesConversation"), { confirmLabel: tr("common.restart") }))) return;
    setBusy(true); setNote("");
    try { await api(url, { method: "POST", body: JSON.stringify({ accountId: choice || null }) }); setData((old) => ({ ...old, current: choice || null })); setNote(tr("common.agentRestartedAccount")); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <div className="engine-effort codex-account-picker">
    <label htmlFor="codex-account-select"><strong>{tr("codex.codexAccount")}</strong></label>
    <select id="codex-account-select" value={choice} disabled={busy || working} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{tr("common.pcsUsualAccount")}</option>
      {data.accounts.map((account) => <option key={account.id} value={account.id} disabled={(!account.connected || account.enabled === false) && account.id !== data.current}>{account.name}{account.enabled === false ? ` · ${tr("common.disabled")}` : account.connected ? "" : ` · ${tr("common.signPending")}`}</option>)}
    </select>
    <small>{tr("common.sameConversationResumedOtherAccount")}</small>
    <button type="button" className="ghost" disabled={busy || working || choice === (data.current || "")} onClick={apply}>{tr("common.switchAccount")}</button>
    {note && <small role="status">{note}</small>}
  </div>;
}
