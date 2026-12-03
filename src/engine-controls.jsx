// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { Modal } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount } from "./i18n.js";
import { writeClipboard } from "./copy-text.js";
import { UpdateAllEngines } from "./engine-providers.jsx";
import { CodexAccountPicker } from "./codex-accounts.jsx";
import { EngineAccountPicker } from "./engine-accounts.jsx";
import { AddClaudeRouterAccount, ClaudeRouterSummary, EditClaudeRouter } from "./claude-router-accounts.jsx";
import { visibleClaudeAccounts, currentClaudeAccountOption, sameClaudeAccountAs } from "./claude-account-view.js";
import { noyauConfirm } from "./dialog-host.jsx";
import { PlanBadge, planLabel } from "./plan-badge.jsx";

const EFFORT_LABELS = { low: "Faible", medium: "Moyen", high: "Élevé", xhigh: "Très élevé", max: "Maximum", ultra: "Ultra" };
const effortLabel = (effort) => (EFFORT_LABELS[effort] ? tr(EFFORT_LABELS[effort]) : effort);
const PICKER_ENGINES = ["claude", "codex", "antigravity"];

export function EnginePicker({ session, api }) {
  const [options, setOptions] = useState(null);
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState(null);
  const [effort, setEffort] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [account, setAccount] = useState("");
  const [autoAccount, setAutoAccount] = useState(true);
  const available = PICKER_ENGINES.includes(session.assistant) && session.managed !== false && session.canEdit !== false && !session.autonomous;
  const load = () => api(`/api/sessions/${encodeURIComponent(session.id)}/engine-options`).then((result) => { setOptions(result); return result; });
  useEffect(() => {
    setOptions(null);
    setOpen(false);
    if (available) load().catch(() => {});
  }, [session.id, session.assistant, available]);
  if (!available || !options?.models?.length) return null;
  const current = options.current || {};
  const fullAccounts = [{ id: "primary", connected: true }, ...accounts];
  const displayedAccounts = visibleClaudeAccounts(fullAccounts);
  const currentAccountOption = currentClaudeAccountOption(fullAccounts, current.accountId);
  const chosen = options.models.find((item) => item.id === model);
  const working = session.agentStatus?.state === "working";
  const changed = model !== (current.model || null) || effort !== (current.effort || null);
  const chipLabel = current.label || tr("Par défaut");
  const defaultEntry = options.models.find((item) => item.id === options.defaults?.modelId);
  const show = () => {
    setModel(current.model || null); setEffort(current.effort || null); setAccount(currentClaudeAccountOption(fullAccounts, current.accountId)); setAutoAccount(current.autoClaudeSwitch !== false); setError(""); setOpen(true);
    if (session.assistant === "claude") api("/api/claude-accounts").then((result) => { const items = result.accounts || []; setAccounts(items); setAccount(currentClaudeAccountOption([{ id: "primary", connected: true }, ...items], current.accountId)); }).catch(() => setAccounts([]));
  };
  const pickModel = (item) => {
    setModel(item?.id || null);
    setEffort((old) => (item ? (item.efforts.includes(old) ? old : item.defaultEffort) : old && defaultEntry?.efforts.includes(old) ? old : null));
  };
  async function apply() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/engine-options`, { method: "POST", body: JSON.stringify({ model, effort }) });
      await load();
      setOpen(false);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  async function switchAccount() {
    if (!await noyauConfirm(tr("L'agent reprendra dans une nouvelle session Claude avec son contexte transmis. Continuer ?"))) return;
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account`, { method: "POST", body: JSON.stringify({ accountId: account === "primary" ? null : account || null }) });
      await load(); setOpen(false);
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  async function changeAutoAccount(enabled) {
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-auto-switch`, { method: "PATCH", body: JSON.stringify({ enabled }) });
      setAutoAccount(enabled);
      setOptions((old) => ({ ...old, current: { ...old.current, autoClaudeSwitch: enabled } }));
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  const efforts = (chosen || defaultEntry)?.efforts || [];
  const shownEffort = effort || (chosen ? chosen.defaultEffort : options.defaults?.effort) || efforts[0];
  const effortIndex = Math.max(0, efforts.indexOf(shownEffort));
  const details = (item) => [item.note ? tr(item.note) : null, item.contextTokens ? tr("{0}k de contexte", Math.round(item.contextTokens / 1000)) : null].filter(Boolean).join(" · ");
  const modelRow = (item, active, onPick, title) => <button type="button" key={item?.id || "default"} className={active ? "active" : ""} aria-pressed={active} onClick={onPick}>
    <span className="engine-model-head"><b>{title}</b>{item?.cost && <i title={tr("Coût relatif estimé")} aria-label={tr("Coût relatif estimé : {0} sur 4", item.cost)}>{"€".repeat(item.cost)}</i>}</span>
    {item && details(item) && <small>{details(item)}</small>}
  </button>;
  return <>
    <button type="button" className="agent-chat-tool engine-chip" title={tr("Modèle et effort")} aria-label={tr("Modèle et effort : {0}", chipLabel)} onClick={show}><span>{chipLabel}</span><AppIcon name="arrowUp" size={12}/></button>
    {open && <Modal onClose={() => setOpen(false)} size="sm" className="engine-sheet" title={tr("Modèle et effort")} dismissible={!busy}
      footStart={error ? <small className="engine-error" role="alert">{error}</small> : null}
      actions={[{ key: "apply", variant: "primary", className: "engine-apply", disabled: busy || working || !changed, busy, onClick: apply, label: busy ? tr("Application…") : session.assistant === "claude" ? tr("Appliquer") : tr("Appliquer et relancer") }]}>
        <div className="engine-models" role="group" aria-label={tr("Modèle")}>
          {modelRow(defaultEntry, model === null, () => pickModel(null), `${tr("Par défaut")}${options.defaults?.label ? ` · ${defaultEntry?.label || options.defaults.label}` : ""}`)}
          {options.models.map((item) => modelRow(item, model === item.id, () => pickModel(item), item.label))}
        </div>
        {efforts.length > 1 && <div className="engine-effort">
          <label htmlFor="engine-effort-range"><strong>{tr("Effort")}</strong><span>{effortLabel(efforts[effortIndex])}</span></label>
          <input id="engine-effort-range" type="range" min="0" max={efforts.length - 1} step="1" value={effortIndex} aria-valuetext={effortLabel(efforts[effortIndex])} onChange={(event) => setEffort(efforts[Number(event.target.value)])}/>
          <div className="engine-effort-ends"><small>{effortLabel(efforts[0])}</small><small>{effortLabel(efforts[efforts.length - 1])}</small></div>
          <small>{tr("Plus d'effort : réponses plus poussées, mais plus lentes et plus coûteuses en quota.")}</small>
        </div>}
        {session.assistant === "claude" && accounts.length > 0 && <div className="engine-effort">
          <label htmlFor="claude-account-select"><strong>{tr("Compte Claude")}</strong></label>
          <select id="claude-account-select" value={account} onChange={(event) => setAccount(event.target.value)} disabled={busy || working}>
            {displayedAccounts.map((item, index) => <option key={item.id} value={item.id} disabled={(!item.connected || item.enabled === false) && item.id !== currentAccountOption}>{`Claude ${index + 1} · ${item.id === "primary" ? tr("Compte principal") : item.name}${planLabel(item.plan) ? ` · ${planLabel(item.plan)}` : ""}${sameClaudeAccountAs(displayedAccounts, item) ? ` · ${tr("= {0}", sameClaudeAccountAs(displayedAccounts, item))}` : ""}`}{item.enabled === false ? ` · ${tr("Désactivé")}` : item.connected ? "" : ` · ${tr("Connexion à terminer")}`}</option>)}
          </select>
          <small>{tr("Même conversation, reprise sur l'autre compte.")}</small>
          <label className="claude-auto-account"><input type="checkbox" checked={autoAccount} disabled={busy} onChange={(event) => changeAutoAccount(event.target.checked)}/><span>{tr("Bascule automatique si quota épuisé")}</span></label>
          <small>{tr("Passe sur l'autre compte dès que la limite est atteinte.")}</small>
          <button type="button" className="ghost" disabled={busy || working || account === currentAccountOption} onClick={switchAccount}>{tr("Changer de compte")}</button>
        </div>}
        {session.assistant === "codex" && <CodexAccountPicker api={api} session={session} working={working}/>}
        {!["claude", "codex"].includes(session.assistant) && <EngineAccountPicker api={api} session={session} working={working}/>}
        <small className="engine-note">{working ? tr("L'agent travaille : le changement sera possible dès qu'il aura fini.") : session.assistant === "claude" ? tr("Changement dans la session, sans redémarrage.") : tr("L'agent redémarre et reprend sa conversation.")}</small>
    </Modal>}
  </>;
}

const dismissKey = (session) => `noyau:engine-bar:${session.id}:${session.engineUpdate?.latest || ""}:${session.engineUpdate?.outdated ? "outdated" : ""}`;

export function EngineUpdateBar({ session, api, onDone }) {
  const update = session.engineUpdate;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    setError("");
    try { setDismissed(localStorage.getItem(dismissKey(session)) === "1"); } catch { setDismissed(false); }
  }, [session.id, update?.latest, update?.outdated]);
  if (!update || session.canEdit === false || session.autonomous) return null;
  const canInstall = update.available && update.canInstall;
  if ((!canInstall && !update.outdated) || dismissed) return null;
  const working = session.agentStatus?.state === "working";
  // Le serveur applique seul la mise a jour des que l'agent est libre; le bouton force tout de suite.
  const message = `${canInstall ? tr("{0} {1} disponible", update.label, update.latest) : tr("{0} a été mis à jour", update.label)} · ${tr("appliquée automatiquement dès que l'agent est libre")}`;
  const action = tr("Maintenant");
  async function run() {
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/engine-refresh`, { method: "POST", body: "{}" });
      if (result.restarted === false) setError(result.reason || "");
      onDone?.();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <div className="engine-update-bar" role="status">
    <AppIcon name="arrowUp" size={15}/>
    <span>{error || message}</span>
    <button type="button" disabled={busy || working || update.updating} title={working ? tr("Disponible dès que l'agent a fini") : tr("L'agent redémarre et reprend sa conversation.")} onClick={run}>{busy || update.updating ? tr("Mise à jour…") : working ? tr("Dès qu'il a fini") : action}</button>
    <button type="button" className="engine-update-close" aria-label={tr("Masquer")} onClick={() => { try { localStorage.setItem(dismissKey(session), "1"); } catch {} setDismissed(true); }}>×</button>
  </div>;
}

export function EngineSettings({ api }) {
  const [engines, setEngines] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const load = () => api("/api/engines").then((result) => setEngines(result.engines)).catch((reason) => setNote(reason.message));
  useEffect(() => { load(); }, []);
  async function act(key, url, success) {
    setBusy(key);
    setNote("");
    try {
      const result = await api(url, { method: "POST", body: "{}" });
      setNote(success(result));
      await load();
    } catch (reason) { setNote(reason.message); await load(); }
    finally { setBusy(""); window.dispatchEvent(new Event("noyau:engines-changed")); }
  }
  return <article className="setting-select-row module-settings engine-settings"><span className="setting-symbol"><AppIcon name="refresh"/></span><div>
    <strong>{tr("Moteurs d'agents")}</strong>
    <p>{tr("Mises à jour de Claude Code, Codex et Antigravity. Un agent déjà lancé garde l'ancienne version jusqu'à sa relance.")}</p>
    <UpdateAllEngines api={api} onDone={load} />
    <div className="engine-rows">{(engines || []).map((engine) => <div className="engine-row" key={engine.engine}>
      <div><b>{engine.label}</b><small>{engine.installed || tr("Non détecté")}{engine.available ? ` → ${engine.latest}` : ""}{engine.outdatedAgents ? ` · ${trCount(engine.outdatedAgents, "{0} agent à relancer", "{0} agents à relancer")}` : ""}</small>{engine.error && <small className="engine-error">{engine.error}</small>}</div>
      <div className="engine-row-actions">
        {engine.outdatedAgents > 0 && <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => act(`relaunch-${engine.engine}`, `/api/engines/${engine.engine}/relaunch-idle`, (result) => `${trCount(result.restarted, "{0} agent relancé", "{0} agents relancés")}, ${trCount(result.busy, "{0} occupé.", "{0} occupés.")}`)}>{busy === `relaunch-${engine.engine}` ? tr("Redémarrage…") : tr("Relancer ceux au repos")}</button>}
        {engine.installed && (engine.available || !engine.checkable) && <button type="button" className={engine.available ? "primary" : "ghost"} disabled={Boolean(busy) || engine.updating} onClick={() => act(`update-${engine.engine}`, `/api/engines/${engine.engine}/update`, (result) => (result.changed ? tr("{0} installé.", result.installed) : tr("Déjà à jour.")))}>{busy === `update-${engine.engine}` || engine.updating ? tr("Mise à jour…") : engine.available ? tr("Mettre à jour") : tr("Vérifier et mettre à jour")}</button>}
      </div>
    </div>)}</div>
    {!engines && (note ? <small role="status">{note}</small> : <AdminSkeleton kind="list" count={3} />)}
    {engines && note && <small role="status">{note}</small>}
  </div></article>;
}

export function ClaudeAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState("");
  const [editingRouter, setEditingRouter] = useState(null);
  const changed = () => window.dispatchEvent(new Event("noyau:claude-accounts-changed"));
  const load = () => api("/api/claude-accounts").then((result) => { setAccounts(result.accounts); }).catch((error) => { setAccounts(null); setNote(error.message); });
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 10_000);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  async function add(event) {
    event.preventDefault(); setBusy(true); setNote("");
    try { await api("/api/claude-accounts", { method: "POST", body: JSON.stringify({ name }) }); setName(""); await load(); changed(); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  async function update(account, remove = false) {
    if (remove && !(await noyauConfirm(tr("Retirer ce profil Claude ? Ses fichiers de connexion seront conservés sur le serveur."), { tone: "danger", confirmLabel: tr("Retirer") }))) return;
    setBusy(true); setNote("");
    try {
      await api(`/api/claude-accounts/${encodeURIComponent(account.id)}`, remove ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ name: editName }) });
      setEditing(null); await load(); changed();
    } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <article className="setting-select-row module-settings engine-settings claude-accounts-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("Comptes Claude supplémentaires")}</strong>
    <p>{tr("Les noms sont des étiquettes : deux profils peuvent être connectés au même compte. Le compte principal existe en plus.")}</p>
    <form className="engine-row-actions" onSubmit={add}>
      <input aria-label={tr("Nom du compte Claude")} placeholder={tr("Nom du compte Claude")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
      <button className="primary" disabled={busy || !name.trim()}>{tr("Ajouter un compte")}</button>
    </form>
    <AddClaudeRouterAccount api={api} onDone={() => { load(); changed(); }}/>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("Nom du compte Claude")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)} /> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="claude"/></b>}<small>{account.router ? (account.connected ? tr("Clé enregistrée") : tr("Clé manquante")) : account.duplicateOf ? tr("Reconnexion nécessaire") : account.tokenExpired ? tr("Jeton expiré") : account.connected ? tr("Connecté") : tr("Connexion à terminer")}</small>
        {account.router && <ClaudeRouterSummary router={account.router}/>}
        {editingRouter === account.id && <EditClaudeRouter api={api} account={account} onCancel={() => setEditingRouter(null)} onDone={() => { setEditingRouter(null); load(); changed(); }}/>}
        {!account.router && (!account.connected || account.duplicateOf || account.tokenExpired) && <small>{tr("Pour reconnecter ce profil, copie la commande puis exécute-la dans un terminal privé sur le serveur. Ne partage aucun code de connexion.")}</small>}
      </div>
      {editing === account.id ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => update(account)}>{tr("Enregistrer")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("Annuler")}</button></> : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("Modifier")}</button>}
      <button type="button" className="ghost" disabled={busy} onClick={() => update(account, true)}>{tr("Supprimer")}</button>
      {account.router ? <button type="button" className="ghost" disabled={busy} onClick={() => setEditingRouter(account.id)}>{tr("Fournisseur et clé")}</button> : <button type="button" className="ghost" onClick={async () => { try { setNote(await writeClipboard(account.loginCommand) ? tr("Commande copiée : colle-la dans un terminal privé pour te reconnecter.") : tr("Copie impossible")); } catch { setNote(tr("Copie impossible")); } }}>{account.connected ? tr("Reconnecter") : tr("Copier la commande")}</button>}
    </div>)}</div>
    {accounts && accounts.length === 0 && <small>{tr("Aucun compte supplémentaire ajouté.")}</small>}
    {accounts && accounts.length > 0 && <button type="button" className="ghost" onClick={load}>{tr("Actualiser")}</button>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}
