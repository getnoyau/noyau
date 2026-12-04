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
import { InfoTip } from "./info-tip.jsx";
import { EngineMark } from "./engine-mark.jsx";
import { usePhone } from "./use-phone.js";
import "./engine-sheet.css";

const EFFORT_LABELS = { low: "api.lowLevel", medium: "Medium", high: "api.highLevel", xhigh: "Very high", max: "Maximum", ultra: "Ultra" };
const effortLabel = (effort) => (EFFORT_LABELS[effort] ? tr(EFFORT_LABELS[effort]) : effort);
const PICKER_ENGINES = ["claude", "codex", "antigravity"];

export function EnginePicker({ session, api, engines = [], onEngineSwitch }) {
  const phone = usePhone();
  const [target, setTarget] = useState(null);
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
  const chipLabel = current.label || tr("common.default");
  const defaultEntry = options.models.find((item) => item.id === options.defaults?.modelId);
  const show = () => {
    setModel(current.model || null); setEffort(current.effort || null); setAccount(currentClaudeAccountOption(fullAccounts, current.accountId)); setAutoAccount(current.autoClaudeSwitch !== false); setError(""); setTarget(null); setOpen(true);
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
    if (!await noyauConfirm(tr("common.agentWillResumeNewClaude"))) return;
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
  const details = (item) => [item.note ? tr(item.note) : null, item.contextTokens ? tr("engine.kContext", Math.round(item.contextTokens / 1000)) : null].filter(Boolean).join(" · ");
  const modelRow = (item, active, onPick, title) => <button type="button" key={item?.id || "default"} className={active ? "active" : ""} aria-pressed={active} onClick={onPick}>
    <span className="engine-model-head"><b>{title}</b>{item?.cost && <i title={tr("engine.estimatedRelativeCost")} aria-label={tr("engine.estimatedRelativeCost4", item.cost)}>{"€".repeat(item.cost)}</i>}</span>
    {item && details(item) && <small>{details(item)}</small>}
    <span className="engine-model-check" aria-hidden="true">{active && <AppIcon name="check" size={16}/>}</span>
  </button>;
  // Engine cards hand the conversation over with context when switching engines.
  const cards = onEngineSwitch && engines.length > 1 ? engines : [];
  const switching = Boolean(target && target !== session.assistant);
  const targetLabel = engines.find((item) => item.id === target)?.label || target;
  const chosenLabel = chosen?.label || defaultEntry?.label || tr("common.default");
  const switchEngine = () => { setOpen(false); onEngineSwitch?.(target); };
  const liveModelSwitch = ["claude", "codex"].includes(session.assistant) || (session.assistant === "antigravity" && Boolean(model || (defaultEntry?.composed && effort)));
  const applyLabel = busy ? tr("common.applying") : phone ? tr("common.use", chosenLabel) : liveModelSwitch ? tr("common.apply") : tr("engine.applyRestart");
  const action = switching
    ? { key: "switch", variant: "primary", className: "engine-apply", disabled: busy, onClick: switchEngine, label: tr("common.switch2", targetLabel) }
    : { key: "apply", variant: "primary", className: "engine-apply", disabled: busy || (working && !liveModelSwitch) || !changed, busy, onClick: apply, label: applyLabel };
  return <>
    <button type="button" className="agent-chat-tool engine-chip" title={tr("engine.modelEffort")} aria-label={tr("engine.modelEffort2", chipLabel)} onClick={show}><span>{chipLabel}</span><AppIcon name="arrowUp" size={12}/></button>
    {open && <Modal onClose={() => setOpen(false)} size="md" className={`engine-sheet${cards.length ? " has-engine-cards" : ""}`} title={cards.length ? tr("engine.engineModel") : tr("engine.modelEffort")} dismissible={!busy}
      footStart={error ? <small className="engine-error" role="alert">{error}</small> : null}
      actions={[action]}>
        {cards.length > 0 && <div className="engine-cards" role="radiogroup" aria-label={tr("common.engine")}>
          {cards.map((item) => { const selected = (target || session.assistant) === item.id; const level = item.used >= 85 ? "high" : item.used >= 60 ? "mid" : "low"; return <button key={item.id} type="button" role="radio" aria-checked={selected} className={`engine-card${selected ? " active" : ""}`} onClick={() => setTarget(item.id === session.assistant ? null : item.id)}>
            <EngineMark id={item.id} label={item.label}/>
            <b>{item.label}</b>
            {item.used == null ? <small>{tr("engine.quotaUnknown")}</small> : <><span className={`engine-card-meter ${level}`} aria-hidden="true"><i style={{ width: `${item.used}%` }}/></span><small>{tr("engine.used", item.used)}</small></>}
          </button>; })}
        </div>}
        {switching ? <p className="engine-switch-note">{tr("engine.conversationContextHandedOverNew")}</p> : <>
        {cards.length > 0 && <h3 className="engine-sec-title">{tr("common.model")}</h3>}
        <div className="engine-models" role="group" aria-label={tr("common.model")}>
          {modelRow(defaultEntry, model === null, () => pickModel(null), `${tr("common.default")}${options.defaults?.label ? ` · ${defaultEntry?.label || options.defaults.label}` : ""}`)}
          {options.models.map((item) => modelRow(item, model === item.id, () => pickModel(item), item.label))}
        </div>
        {efforts.length > 1 && <div className="engine-effort-options">
          <h3 className="engine-sec-title">{tr("engine.reasoningEffort")}</h3>
          <div className={`engine-effort-seg${efforts.length > 4 ? " scroll" : ""}`} role="radiogroup" aria-label={tr("engine.reasoningEffort")}>
            {efforts.map((item) => <button key={item} type="button" role="radio" aria-checked={item === efforts[effortIndex]} className={item === efforts[effortIndex] ? "active" : ""} onClick={() => setEffort(item)}>{effortLabel(item)}</button>)}
          </div>
        </div>}
        {session.assistant === "claude" && accounts.length > 0 && <div className="engine-effort">
          <label htmlFor="claude-account-select"><strong>{tr("engine.claudeAccount")}</strong></label>
          <select id="claude-account-select" value={account} onChange={(event) => setAccount(event.target.value)} disabled={busy || working}>
            {displayedAccounts.map((item, index) => <option key={item.id} value={item.id} disabled={(!item.connected || item.enabled === false) && item.id !== currentAccountOption}>{`Claude ${index + 1} · ${item.id === "primary" ? tr("common.primaryAccount") : item.name}${planLabel(item.plan) ? ` · ${planLabel(item.plan)}` : ""}${sameClaudeAccountAs(displayedAccounts, item) ? ` · ${tr("common.text", sameClaudeAccountAs(displayedAccounts, item))}` : ""}`}{item.enabled === false ? ` · ${tr("common.disabled")}` : item.connected ? "" : ` · ${tr("common.signPending")}`}</option>)}
          </select>
          <small>{tr("common.sameConversationResumedOtherAccount")}</small>
          <label className="claude-auto-account"><input type="checkbox" checked={autoAccount} disabled={busy} onChange={(event) => changeAutoAccount(event.target.checked)}/><span>{tr("engine.automaticallySwitchWhenQuotaRuns")}</span></label>
          <small>{tr("engine.movesOtherAccountSoonLimit")}</small>
          <button type="button" className="ghost" disabled={busy || working || account === currentAccountOption} onClick={switchAccount}>{tr("common.switchAccount")}</button>
        </div>}
        {session.assistant === "codex" && <CodexAccountPicker api={api} session={session} working={working}/>}
        {!["claude", "codex"].includes(session.assistant) && <EngineAccountPicker api={api} session={session} working={working}/>}
        <small className="engine-note">{working && !liveModelSwitch ? tr("engine.agentWorkingCanChangeOnce") : liveModelSwitch ? tr("engine.changesApplySessionWithoutRestarting") : tr("engine.agentRestartsResumesConversation")}</small>
        </>}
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
  const message = canInstall ? tr("engine.available", update.label, update.latest) : tr("engine.updated2", update.label);
  const action = tr("engine.now");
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
    <span title={error ? undefined : tr("engine.appliedAutomaticallyOnceAgentFree")}>{error || message}</span>
    <button type="button" disabled={busy || working || update.updating} title={working ? tr("engine.availableOnceAgentFinishes") : tr("engine.agentRestartsResumesConversation")} onClick={run}>{busy || update.updating ? tr("engine.updating") : working ? tr("engine.onceFinishes") : action}</button>
    <button type="button" className="engine-update-close" aria-label={tr("common.hide")} onClick={() => { try { localStorage.setItem(dismissKey(session), "1"); } catch {} setDismissed(true); }}>×</button>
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
    <strong>{tr("common.agentEngines")}</strong>
    <p>{tr("engine.claudeCodeCodexAntigravityUpdates")}</p>
    <UpdateAllEngines api={api} onDone={load} />
    <div className="engine-rows">{(engines || []).map((engine) => <div className="engine-row" key={engine.engine}>
      <div><b>{engine.label}</b><small>{engine.installed || tr("common.notDetected")}{engine.available ? ` → ${engine.latest}` : ""}{engine.outdatedAgents ? ` · ${trCount(engine.outdatedAgents, "engine.agentRestart", "engine.agentsRestart")}` : ""}</small>{engine.error && <small className="engine-error">{engine.error}</small>}</div>
      <div className="engine-row-actions">
        {engine.outdatedAgents > 0 && <button type="button" className="ghost" disabled={Boolean(busy)} onClick={() => act(`relaunch-${engine.engine}`, `/api/engines/${engine.engine}/relaunch-idle`, (result) => `${trCount(result.restarted, "engine.agentRestarted", "engine.agentsRestarted")}, ${trCount(result.busy, "engine.busy", "engine.busyPlural")}`)}>{busy === `relaunch-${engine.engine}` ? tr("common.restarting") : tr("engine.restartIdleOnes")}</button>}
        {engine.installed && (engine.available || !engine.checkable) && <button type="button" className={engine.available ? "primary" : "ghost"} disabled={Boolean(busy) || engine.updating} onClick={() => act(`update-${engine.engine}`, `/api/engines/${engine.engine}/update`, (result) => (result.changed ? tr("engine.installed", result.installed) : tr("common.alreadyUpDate")))}>{busy === `update-${engine.engine}` || engine.updating ? tr("engine.updating") : engine.available ? tr("common.update") : tr("engine.checkUpdate")}</button>}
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
    if (remove && !(await noyauConfirm(tr("engine.removeClaudeProfileAuthenticationFiles"), { tone: "danger", confirmLabel: tr("common.remove") }))) return;
    setBusy(true); setNote("");
    try {
      await api(`/api/claude-accounts/${encodeURIComponent(account.id)}`, remove ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ name: editName }) });
      setEditing(null); await load(); changed();
    } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <article className="setting-select-row module-settings engine-settings claude-accounts-settings"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("engine.additionalClaudeAccounts")}<InfoTip>{tr("engine.namesJustLabelsTwoProfiles")}</InfoTip></strong>
    <p>{tr("engine.topMainAccount")}</p>
    <form className="engine-row-actions" onSubmit={add}>
      <input aria-label={tr("common.claudeAccountName")} placeholder={tr("common.claudeAccountName")} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}/>
      <button className="primary" disabled={busy || !name.trim()}>{tr("common.addAccount")}</button>
    </form>
    <AddClaudeRouterAccount api={api} onDone={() => { load(); changed(); }}/>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("common.claudeAccountName")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)} /> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="claude"/></b>}<small>{account.router ? (account.connected ? tr("common.keySaved") : tr("engine.keyMissing")) : account.duplicateOf ? tr("common.reconnectionRequired") : account.tokenExpired ? tr("common.tokenExpired") : account.connected ? tr("common.connected") : tr("common.signPending")}</small>
        {account.router && <ClaudeRouterSummary router={account.router}/>}
        {editingRouter === account.id && <EditClaudeRouter api={api} account={account} onCancel={() => setEditingRouter(null)} onDone={() => { setEditingRouter(null); load(); changed(); }}/>}
      </div>
      {editing === account.id ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => update(account)}>{tr("common.save")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("common.cancel")}</button></> : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("common.edit")}</button>}
      <button type="button" className="ghost" disabled={busy} onClick={() => update(account, true)}>{tr("common.delete")}</button>
      {account.router ? <button type="button" className="ghost" disabled={busy} onClick={() => setEditingRouter(account.id)}>{tr("engine.providerKey")}</button> : <button type="button" className="ghost" onClick={async () => { try { setNote(await writeClipboard(account.loginCommand) ? tr("engine.commandCopiedRunPrivateTerminal") : tr("common.unableCopy")); } catch { setNote(tr("common.unableCopy")); } }}>{account.connected ? tr("common.reconnect") : tr("common.copyCommand")}</button>}
    </div>)}</div>
    {accounts && accounts.length === 0 && <small>{tr("common.noAdditionalAccountsAdded")}</small>}
    {accounts && accounts.length > 0 && <button type="button" className="ghost" onClick={load}>{tr("common.refresh")}</button>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}
