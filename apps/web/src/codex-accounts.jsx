// SPDX-License-Identifier: AGPL-3.0-only
// Comptes Codex supplémentaires (réglages) et choix du compte d'un agent Codex.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { SignInModal } from "./sign-in-modal.jsx";
import { PlanBadge } from "./plan-badge.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { InfoTip } from "./info-tip.jsx";

const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("common.left2", window.label, window.remainingPercent)).join(" · ");

export function CodexAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [name, setName] = useState("");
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
  return <article className="setting-select-row module-settings engine-settings codex-accounts-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("codex.additionalCodexAccounts")}<InfoTip>{tr("codex.conversationsConfigurationSkillsStayShared")}</InfoTip></strong>
    <p>{tr("codex.eachAccountKeepsOwnChatgpt")}</p>
    <form className="engine-row-actions" onSubmit={(event) => { event.preventDefault(); act(async () => { const result = await api("/api/codex-accounts", { method: "POST", body: JSON.stringify({ name }) }); setName(""); setSigning(result.account); }); }}>
      <input aria-label={tr("codex.codexAccountName")} placeholder={tr("codex.codexAccountName")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
      <button className="primary" disabled={busy || !name.trim()}>{tr("common.addAccount")}</button>
    </form>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("codex.codexAccountName")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)}/> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="codex"/></b>}
        <small>{account.connected ? [tr("common.connected"), account.method ? tr(account.method) : null].filter(Boolean).join(" · ") : tr("common.signPending")}</small>
        {account.connected && quotaText(account.quota) && <small>{quotaText(account.quota)}</small>}
      </div>
      {editing === account.id
        ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ name: editName }) }))}>{tr("common.save")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("common.cancel")}</button></>
        : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("common.edit")}</button>}
      <button type="button" className="ghost" disabled={busy} onClick={async () => { if (await noyauConfirm(tr("codex.removeCodexAccountSignFiles"), { tone: "danger", confirmLabel: tr("common.remove") })) act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" })); }}>{tr("common.delete")}</button>
      <button type="button" className={account.connected ? "ghost" : "primary"} onClick={() => setSigning(account)}>{account.connected ? tr("common.reconnect") : tr("common.sign")}</button>
    </div>)}</div>
    {accounts && accounts.length === 0 && <small>{tr("common.noAdditionalAccountsAdded")}</small>}
    {note && <small role="status">{note}</small>}
    {signing && <SignInModal api={api} engine="codex" account={signing.id} name={`Codex · ${signing.name}`} onClose={() => setSigning(null)} onConnected={() => { load(); window.dispatchEvent(new Event("noyau:codex-accounts-changed")); }}/>}
  </div></article>;
}

// Dans le panneau « Modèle » d'un agent Codex : même fil, relancé sur un autre compte.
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
