// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { Modal } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, trKey } from "./i18n.js";
import { RefusedSaves, useRefusedSaves } from "./ui/refused-saves.jsx";
import { SignInModal } from "./sign-in-modal.jsx";
import { UpdateAllEngines } from "./engine-providers.jsx";
import { CodexAccountPicker } from "./codex-accounts.jsx";
import { EngineAccountPicker } from "./engine-accounts.jsx";
import { AddClaudeRouterAccount, ClaudeRouterSummary, EditClaudeRouter } from "./claude-router-accounts.jsx";
import { visibleClaudeAccounts, currentClaudeAccountOption, sameClaudeAccountAs } from "./claude-account-view.js";
import { noyauConfirm } from "./dialog-host.jsx";
import { PlanBadge, planLabel } from "./plan-badge.jsx";
import { AccountStatus, AccountGroup, AddAccountForm, RemoveAccountButton } from "./account-group.jsx";
import { EngineMark } from "./engine-mark.jsx";
import { usePhone } from "./use-phone.js";
import "./engine-sheet.css";

const EFFORT_LABELS = { low: "api.lowLevel", medium: trKey("misc.medium"), high: "api.highLevel", xhigh: trKey("misc.veryHigh"), max: trKey("common.maximum"), ultra: trKey("api.ultra") };
export const effortLabel = (effort) => (EFFORT_LABELS[effort] ? tr(EFFORT_LABELS[effort]) : effort);
const PICKER_ENGINES = ["claude", "codex", "antigravity"];
const FAVORITE_MODELS_KEY = "noyau:favorite-models";

export function readFavoriteModels() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITE_MODELS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch { return []; }
}

export function toggleFavoriteModel(list, key) {
  const next = list.includes(key) ? list.filter((item) => item !== key) : [key, ...list].slice(0, 24);
  try { localStorage.setItem(FAVORITE_MODELS_KEY, JSON.stringify(next)); } catch {}
  return next;
}

export function engineAvailable(session) {
  const owner = session.canEdit !== false;
  // Anyone who can drive a shared agent switches its model and engine; Claude accounts stay the owner's.
  return PICKER_ENGINES.includes(session.assistant) && session.managed !== false && !session.autonomous && (owner || Boolean(session.canDrive));
}

// Models, efforts and the current choice of a session, shared by the composer pills and the full dialog.
export function useEngineOptions(session, api) {
  const available = engineAvailable(session);
  const [options, setOptions] = useState(null);
  const load = () => api(`/api/sessions/${encodeURIComponent(session.id)}/engine-options`).then((result) => { setOptions(result); return result; });
  useEffect(() => {
    setOptions(null);
    if (available) load().catch(() => {});
  }, [session.id, session.assistant, available]);
  // A turn that ends may have run another model (/model typed in the terminal): read it again.
  const isWorking = session.agentStatus?.state === "working";
  const wasWorking = useRef(isWorking);
  useEffect(() => {
    if (available && wasWorking.current && !isWorking) load().catch(() => {});
    wasWorking.current = isWorking;
  }, [isWorking]);
  return { available, options, load, setOptions };
}

export function modelEfforts(options, modelId) {
  const models = options?.models || [];
  const entry = models.find((item) => item.id === modelId) || models.find((item) => item.id === options?.defaults?.modelId);
  return { entry, efforts: entry?.efforts || [], defaultEffort: entry?.defaultEffort || options?.defaults?.effort || null };
}

// Whether a model change applies to the running session without a restart.
export function liveModelSwitch(session, { model = null, composedDefault = false } = {}) {
  return ["claude", "codex"].includes(session.assistant) || (session.assistant === "antigravity" && Boolean(model || composedDefault));
}

// Full model dialog: engines, every model with its details, reasoning effort and the account.
export function EngineDialog({ session, api, options, load, setOptions, engines = [], onEngineSwitch, onClose }) {
  const phone = usePhone();
  const current = options.current || {};
  const owner = session.canEdit !== false;
  const [target, setTarget] = useState(null);
  const [model, setModel] = useState(current.model || null);
  const [effort, setEffort] = useState(current.effort || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [account, setAccount] = useState(() => currentClaudeAccountOption([{ id: "primary", connected: true }], current.accountId));
  const [autoAccount, setAutoAccount] = useState(current.autoClaudeSwitch !== false);
  const [favorites, setFavorites] = useState(() => readFavoriteModels());
  useEffect(() => {
    if (owner && session.assistant === "claude") api("/api/claude-accounts").then((result) => { const items = result.accounts || []; setAccounts(items); setAccount(currentClaudeAccountOption([{ id: "primary", connected: true }, ...items], current.accountId)); }).catch(() => setAccounts([]));
  }, []);
  const switching = Boolean(target && target !== session.assistant);
  const activeEngine = switching ? target : session.assistant;
  const activeOptions = switching ? (options.catalogs?.[target] || { models: [], defaults: {} }) : options;
  const activeModels = activeOptions.models || [];
  const fullAccounts = [{ id: "primary", connected: true }, ...accounts];
  const displayedAccounts = visibleClaudeAccounts(fullAccounts);
  const currentAccountOption = currentClaudeAccountOption(fullAccounts, current.accountId);
  const chosen = activeModels.find((item) => item.id === model);
  const working = session.agentStatus?.state === "working";
  const changed = model !== (current.model || null) || effort !== (current.effort || null);
  const defaultEntry = activeModels.find((item) => item.id === activeOptions.defaults?.modelId);
  const selectEngineCard = (id) => {
    if (id === session.assistant) {
      setTarget(null);
      setModel(current.model || null);
      setEffort(current.effort || null);
    } else {
      const cat = options.catalogs?.[id];
      setTarget(id);
      setModel(null);
      setEffort(cat?.defaults?.effort || null);
    }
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
      onClose();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  async function switchAccount() {
    if (!await noyauConfirm(tr("common.agentWillResumeNewClaude"))) return;
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-account`, { method: "POST", body: JSON.stringify({ accountId: account === "primary" ? null : account || null }) });
      await load(); onClose();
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
  const efforts = (chosen || defaultEntry || activeModels.find((item) => item.efforts?.length > 1))?.efforts || [];
  const shownEffort = effort || (chosen ? chosen.defaultEffort : activeOptions.defaults?.effort) || efforts[0];
  const effortIndex = Math.max(0, efforts.indexOf(shownEffort));
  const details = (item) => [item.note ? tr(item.note) : null, item.contextTokens ? tr("engine.kContext", Math.round(item.contextTokens / 1000)) : null].filter(Boolean).join(" · ");
  const favKey = (id) => `${activeEngine}:${id}`;
  // Pinned favorite models float smoothly to the top of the single list without duplicating rows.
  const orderedModels = [
    ...activeModels.filter((item) => favorites.includes(favKey(item.id))),
    ...activeModels.filter((item) => !favorites.includes(favKey(item.id))),
  ];
  const modelRow = (item, active, onPick, title, allowStar = false) => {
    const starred = allowStar && item?.id ? favorites.includes(favKey(item.id)) : false;
    return <button type="button" key={`${allowStar ? "m" : "d"}-${item?.id || "default"}`} className={active ? "active" : ""} aria-pressed={active} onClick={onPick}>
      <span className="engine-model-head">
        <b>{title}</b>
        {item?.cost && <i title={tr("engine.estimatedRelativeCost")} aria-label={tr("engine.estimatedRelativeCost4", item.cost)}>{"€".repeat(item.cost)}</i>}
      </span>
      {item && details(item) && <small>{details(item)}</small>}
      <span className="engine-model-tail">
        {allowStar && item?.id && (
          <span
            role="button"
            tabIndex={0}
            className={`engine-model-star${starred ? " active" : ""}`}
            aria-label={tr(starred ? "engine.removeFavoriteModel" : "engine.pinFavoriteModel")}
            title={tr(starred ? "engine.removeFavoriteModel" : "engine.pinFavoriteModel")}
            onClick={(event) => { event.stopPropagation(); setFavorites((prev) => toggleFavoriteModel(prev, favKey(item.id))); }}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); setFavorites((prev) => toggleFavoriteModel(prev, favKey(item.id))); } }}
          >★</span>
        )}
        <span className="engine-model-check" aria-hidden="true">{active && <AppIcon name="check" size={16}/>}</span>
      </span>
    </button>;
  };
  // Engine cards hand the conversation over with context when switching engines.
  const cards = onEngineSwitch && engines.length > 1 ? engines : [];
  const targetLabel = engines.find((item) => item.id === target)?.label || target;
  const chosenLabel = chosen?.label || defaultEntry?.label || tr("common.default");
  const switchEngine = () => {
    const composedModel = chosen ? (chosen.composed && shownEffort ? `${chosen.id}-${shownEffort}` : chosen.id) : (defaultEntry?.composed && effort ? `${defaultEntry.id}-${effort}` : null);
    onClose();
    onEngineSwitch?.(target, { model: composedModel, effort: effort || null });
  };
  const live = liveModelSwitch(session, { model, composedDefault: Boolean(defaultEntry?.composed && effort) });
  const applyLabel = busy ? tr("common.applying") : phone ? tr("common.use", chosenLabel) : live ? tr("common.apply") : tr("engine.applyRestart");
  const switchLabel = chosen ? `${tr("common.switch2", targetLabel)} · ${chosen.label}` : tr("common.switch2", targetLabel);
  const action = switching
    ? { key: "switch", variant: "primary", className: "engine-apply", disabled: busy, onClick: switchEngine, label: switchLabel }
    : { key: "apply", variant: "primary", className: "engine-apply", disabled: busy || (working && !live) || !changed, busy, onClick: apply, label: applyLabel };
  return <Modal onClose={onClose} size="md" className={`engine-sheet${cards.length ? " has-engine-cards" : ""}`} title={cards.length ? tr("engine.engineModel") : tr("engine.modelEffort")} dismissible={!busy}
    footStart={error ? <small className="engine-error" role="alert">{error}</small> : null}
    actions={[action]}>
      {cards.length > 0 && <div className="engine-cards" role="radiogroup" aria-label={tr("common.engine")}>
        {cards.map((item) => { const selected = activeEngine === item.id; const level = item.used >= 85 ? "high" : item.used >= 60 ? "mid" : "low"; return <button key={item.id} type="button" role="radio" aria-checked={selected} className={`engine-card${selected ? " active" : ""}`} onClick={() => selectEngineCard(item.id)}>
          <EngineMark id={item.id} label={item.label}/>
          <b>{item.label}</b>
          {item.used == null ? <small>{tr("engine.quotaUnknown")}</small> : <><span className={`engine-card-meter ${level}`} aria-hidden="true"><i style={{ width: `${item.used}%` }}/></span><small>{tr("engine.used", item.used)}</small></>}
        </button>; })}
      </div>}
      {activeModels.length > 0 && <>
        {cards.length > 0 && <h3 className="engine-sec-title">{tr("common.model")}</h3>}
        <div className="engine-models" role="group" aria-label={tr("common.model")}>
          {modelRow(defaultEntry, model === null, () => pickModel(null), `${tr("common.default")}${activeOptions.defaults?.label ? ` · ${defaultEntry?.label || activeOptions.defaults.label}` : ""}`)}
          {orderedModels.map((item) => modelRow(item, model === item.id, () => pickModel(item), item.label, true))}
        </div>
        {efforts.length > 1 && <div className="engine-effort-options">
          <h3 className="engine-sec-title">{tr("engine.reasoningEffort")}</h3>
          <div className={`engine-effort-seg${efforts.length > 4 ? " scroll" : ""}`} role="radiogroup" aria-label={tr("engine.reasoningEffort")}>
            {efforts.map((item) => <button key={item} type="button" role="radio" aria-checked={item === efforts[effortIndex]} className={item === efforts[effortIndex] ? "active" : ""} onClick={() => setEffort(item)}>{effortLabel(item)}</button>)}
          </div>
        </div>}
      </>}
      {switching ? (
        <small className="engine-note">{tr("engine.conversationContextHandedOverNew")}</small>
      ) : <>
        {session.assistant === "claude" && accounts.length > 0 && <div className="engine-effort">
          <label htmlFor="claude-account-select"><strong>{tr("engine.claudeAccount")}</strong></label>
          <select id="claude-account-select" value={account} onChange={(event) => setAccount(event.target.value)} disabled={busy || working}>
            {displayedAccounts.map((item, index) => <option key={item.id} value={item.id} disabled={(!item.connected || item.enabled === false) && item.id !== currentAccountOption}>{`Claude ${index + 1} · ${item.id === "primary" ? tr("common.primaryAccount") : item.name}${planLabel(item.plan) ? ` · ${planLabel(item.plan)}` : ""}${sameClaudeAccountAs(displayedAccounts, item) ? ` · ${tr("common.text", sameClaudeAccountAs(displayedAccounts, item))}` : ""}`}{item.enabled === false ? ` · ${tr("common.disabled")}` : item.connected ? "" : ` · ${tr(item.tokenExpired ? "common.tokenExpired" : "common.signPending")}`}</option>)}
          </select>
          <small>{tr("common.sameConversationResumedOtherAccount")}</small>
          <label className="claude-auto-account"><input type="checkbox" checked={autoAccount} disabled={busy} onChange={(event) => changeAutoAccount(event.target.checked)}/><span>{tr("engine.automaticallySwitchWhenQuotaRuns")}</span></label>
          <small>{tr("engine.movesOtherAccountSoonLimit")}</small>
          <button type="button" className="ghost" disabled={busy || working || account === currentAccountOption} onClick={switchAccount}>{tr("common.switchAccount")}</button>
        </div>}
        {session.assistant === "codex" && <CodexAccountPicker api={api} session={session} working={working}/>}
        {!["claude", "codex"].includes(session.assistant) && <EngineAccountPicker api={api} session={session} working={working}/>}
        <small className="engine-note">{working && !live ? tr("engine.agentWorkingCanChangeOnce") : live ? tr("engine.changesApplySessionWithoutRestarting") : tr("engine.agentRestartsResumesConversation")}</small>
      </>}
  </Modal>;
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
  // The server applies the update on its own once the agent is idle; the button forces it right away.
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

const LOGIN_WARNING_MS = 7 * 86_400_000;

export function ClaudeAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState("");
  const [editingRouter, setEditingRouter] = useState(null);
  const refusedRouters = useRefusedSaves();
  const [signing, setSigning] = useState(null);
  const changed = () => window.dispatchEvent(new Event("noyau:claude-accounts-changed"));
  const load = () => api("/api/claude-accounts").then((result) => { setAccounts(result.accounts); }).catch((error) => { setAccounts(null); setNote(error.message); });
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 10_000);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  async function add(name, close) {
    setBusy(true); setNote("");
    try { const result = await api("/api/claude-accounts", { method: "POST", body: JSON.stringify({ name }) }); close(); await load(); changed(); if (result?.account && !result.account.connected) setSigning(result.account); return true; }
    catch (error) { setNote(error.message); return false; } finally { setBusy(false); }
  }
  async function update(account, remove = false) {
    if (remove && !(await noyauConfirm(tr("engine.removeClaudeProfileAuthenticationFiles"), { tone: "danger", confirmLabel: tr("common.remove") }))) return;
    setBusy(true); setNote("");
    try {
      await api(`/api/claude-accounts/${encodeURIComponent(account.id)}`, remove ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ name: editName }) });
      setEditing(null); await load(); changed();
    } catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <AccountGroup engine="claude" label={tr("common.claude")} className="claude-accounts-settings"
    addForm={(close) => <>
      <AddAccountForm label={tr("common.claudeAccountName")} busy={busy} onSubmit={(name) => add(name, close)} onCancel={close}/>
      <AddClaudeRouterAccount api={api} onDone={() => { load(); changed(); }}/>
    </>}
    empty={<>
      <RefusedSaves saves={refusedRouters} />
      {accounts && accounts.length === 0 && <small>{tr("common.noAdditionalAccountsAdded")}</small>}
      {note && <small role="status">{note}</small>}
      {signing && <SignInModal api={api} engine="claude" account={signing.id} name={`Claude · ${signing.name}`} onClose={() => setSigning(null)} onConnected={() => { load(); changed(); }}/>}
    </>}>
    <div className="engine-rows">{(accounts || []).map((account) => <div className="engine-row" key={account.id}>
      <div>{editing === account.id ? <input aria-label={tr("common.claudeAccountName")} maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)} /> : <b>{account.name}<PlanBadge plan={account.connected ? account.plan : null} provider="claude"/></b>}
        <span className="nyacc-meta">{account.router ? (account.connected ? <AccountStatus tone="ok">{tr("common.keySaved")}</AccountStatus> : <AccountStatus tone="danger">{tr("engine.keyMissing")}</AccountStatus>) : account.duplicateOf ? <AccountStatus tone="warn">{tr("common.reconnectionRequired")}</AccountStatus> : account.tokenExpired ? <AccountStatus tone="danger">{tr("common.tokenExpired")}</AccountStatus> : account.connected ? <AccountStatus tone="ok">{tr("common.connected")}</AccountStatus> : <AccountStatus>{tr("common.signPending")}</AccountStatus>}</span>
        {account.connected && account.loginExpiresAt && !account.tokenExpired && <small>{tr("common.loginUntil", new Date(account.loginExpiresAt).toLocaleDateString())}
          {account.loginExpiresAt - Date.now() <= LOGIN_WARNING_MS && <strong> {tr("common.loginWarning")}</strong>}
        </small>}
        {account.router && <ClaudeRouterSummary router={account.router}/>}
        {editingRouter === account.id && <EditClaudeRouter api={api} refused={refusedRouters} account={account} onCancel={() => setEditingRouter(null)} onDone={() => { setEditingRouter((current) => (current === account.id ? null : current)); load(); changed(); }}/>}
      </div>
      <span className="engine-row-actions">
        {account.router ? <button type="button" className="ghost" disabled={busy} onClick={() => setEditingRouter(account.id)}>{tr("engine.providerKey")}</button> : <button type="button" className={account.connected && !account.tokenExpired && !account.duplicateOf ? "ghost" : "primary"} onClick={() => setSigning(account)}>{account.connected ? tr("common.reconnect") : tr("common.sign")}</button>}
        {editing === account.id ? <><button type="button" className="ghost" disabled={busy || !editName.trim()} onClick={() => update(account)}>{tr("common.save")}</button><button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>{tr("common.cancel")}</button></> : <button type="button" className="ghost" disabled={busy} onClick={() => { setEditing(account.id); setEditName(account.name); }}>{tr("common.rename")}</button>}
        <RemoveAccountButton name={account.name} disabled={busy} onClick={() => update(account, true)}/>
      </span>
    </div>)}</div>
  </AccountGroup>;
}
