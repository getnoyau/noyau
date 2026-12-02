// SPDX-License-Identifier: AGPL-3.0-only
// Comptes Codex supplémentaires (réglages) et choix du compte d'un agent Codex.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { writeClipboard } from "./copy-text.js";
import { PlanBadge } from "./plan-badge.jsx";
import { noyauConfirm } from "./dialog-host.jsx";

const quotaText = (quota) => (quota || []).filter((window) => Number.isFinite(window.remainingPercent)).map((window) => tr("{0} : {1} % restant", window.label, window.remainingPercent)).join(" · ");

export function CodexAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState("");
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
  const copy = async (command) => { try { setNote(await writeClipboard(command) ? tr("Commande copiée : colle-la dans un terminal privé sur le serveur, puis suis le lien affiché.") : tr("Copie impossible")); } catch { setNote(tr("Copie impossible")); } };
  return <article className="setting-select-row module-settings engine-settings codex-accounts-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("Comptes Codex supplémentaires")}</strong>
    <p>{tr("Chaque compte garde sa propre connexion ChatGPT ; les conversations, la configuration et les skills restent communs. Sans compte choisi, un agent Codex utilise le compte habituel de ce PC.")}</p>
    <form className="engine-row-actions" onSubmit={(event) => { event.preventDefault(); act(async () => { const result = await api("/api/codex-accounts", { method: "POST", body: JSON.stringify({ name }) }); setName(""); await copy(result.account.loginCommand); }); }}>
      <input aria-label={tr("Nom du compte Codex")} placeholder={tr("Nom du compte Codex")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
      <button className="primary" disabled={busy || !name.trim()}>{tr("Ajouter un compte")}</button>
    </form>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("Nom du compte Codex")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)}/> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="codex"/></b>}
        <small>{account.connected ? [tr("Connecté"), account.method ? tr(account.method) : null].filter(Boolean).join(" · ") : tr("Connexion à terminer")}</small>
        {account.connected && quotaText(account.quota) && <small>{quotaText(account.quota)}</small>}
      </div>
      {editing === account.id
        ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ name: editName }) }))}>{tr("Enregistrer")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("Annuler")}</button></>
        : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("Modifier")}</button>}
      <button type="button" className="ghost" disabled={busy} onClick={async () => { if (await noyauConfirm(tr("Retirer ce compte Codex ? Ses fichiers de connexion restent sur le serveur."), { tone: "danger", confirmLabel: tr("Retirer") })) act(() => api(`/api/codex-accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" })); }}>{tr("Supprimer")}</button>
      <button type="button" className="ghost" onClick={() => copy(account.loginCommand)}>{account.connected ? tr("Reconnecter") : tr("Copier la commande")}</button>
    </div>)}</div>
    {accounts && accounts.length === 0 && <small>{tr("Aucun compte supplémentaire ajouté.")}</small>}
    {note && <small role="status">{note}</small>}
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
    if (!(await noyauConfirm(tr("L'agent redémarre sur ce compte et reprend sa conversation. Continuer ?"), { confirmLabel: tr("Relancer") }))) return;
    setBusy(true); setNote("");
    try { await api(url, { method: "POST", body: JSON.stringify({ accountId: choice || null }) }); setData((old) => ({ ...old, current: choice || null })); setNote(tr("Agent relancé sur ce compte.")); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <div className="engine-effort codex-account-picker">
    <label htmlFor="codex-account-select"><strong>{tr("Compte Codex")}</strong></label>
    <select id="codex-account-select" value={choice} disabled={busy || working} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{tr("Compte habituel de ce PC")}</option>
      {data.accounts.map((account) => <option key={account.id} value={account.id} disabled={(!account.connected || account.enabled === false) && account.id !== data.current}>{account.name}{account.enabled === false ? ` · ${tr("Désactivé")}` : account.connected ? "" : ` · ${tr("Connexion à terminer")}`}</option>)}
    </select>
    <small>{tr("Même conversation, reprise sur l'autre compte.")}</small>
    <button type="button" className="ghost" disabled={busy || working || choice === (data.current || "")} onClick={apply}>{tr("Changer de compte")}</button>
    {note && <small role="status">{note}</small>}
  </div>;
}
