// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Accounts and engines: automatic profile switch at the quota limit, enabled subscriptions.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./subscriptions-settings.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { ManualPlanSelect, PlanBadge } from "./plan-badge.jsx";
import { InfoTip } from "./info-tip.jsx";
import { SignInModal } from "./sign-in-modal.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { moveTo, useSortable } from "./ui/use-sortable.js";

const ENGINE = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", gemini: "Gemini CLI", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", pi: "Pi" };
// [mode, label, what it does, short label for the compact Settings control]
const MODES = [
  ["off", "todos.disabledFeminine", "The agent stops at its limit; the thread offers options.", "todos.disabledFeminine"],
  ["account", "Another account of the same engine", "Another account on the same engine, with confirmed quota.", "Another account"],
  ["engine", "Another account, then another engine", "With no other account, another engine takes over the thread with its history.", "Another account or engine"],
];

// Switching accounts or engines on quota may breach a provider's terms: the user decides, knowingly.
export const TERMS_WARNING = "Switching accounts or engines automatically when a quota runs out may breach the terms of service of Anthropic, OpenAI or other providers, for example on using several accounts. Check their terms: turning it on is your sole responsibility.";

// compact: one line in Settings, the full text behind the "i".
export function TermsWarning({ compact = false }) {
  return <p className={`nysub-terms${compact ? " compact" : ""}`} role="note"><AppIcon name="alert" size={15}/>
    {compact ? <span>{tr("subscriptions.mayBreachProvidersTermsOwn")}<InfoTip label={tr("common.termsUse")}>{tr(TERMS_WARNING)}</InfoTip></span> : <span>{tr(TERMS_WARNING)}</span>}
  </p>;
}

// Install step: the same choice as in Settings, with the warning, so the switch is never on without the user knowing.
export function AutoSwitchStep({ api, folded = false }) {
  const [mode, setMode] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { let live = true; api("/api/subscriptions").then((data) => { if (live) setMode(data?.autoSwitch || "off"); }).catch((err) => { if (live) setError(err.message); }); return () => { live = false; }; }, [api]);
  const choose = async (next) => {
    const previous = mode; setMode(next); setError("");
    try { await api("/api/auto-switch", { method: "PUT", body: JSON.stringify({ mode: next }) }); window.dispatchEvent(new Event("noyau:subscriptions-changed")); }
    catch (err) { setMode(previous); setError(err.message); }
  };
  const body = <>
    <TermsWarning />
    <div className="nysub-modes" role="radiogroup" aria-label={tr("subscriptions.automaticSwitching")}>
      {MODES.map(([value, label, hint]) => <button key={value} type="button" role="radio" aria-checked={mode === value} className={`nysub-mode${mode === value ? " on" : ""}`} disabled={mode === null} onClick={() => mode !== value && choose(value)}>
        <b>{tr(label)}</b><small>{tr(hint)}</small>
      </button>)}
    </div>
    {error && <small role="alert" className="nysub-hint">{error}</small>}
  </>;
  // Setup guide: the choice and its terms warning fold under their title, the step stays one screen.
  if (folded) return <details className="nysub-setup nysub-setup-folded"><summary id="nysub-setup-title">{tr("subscriptions.whenQuotaRunsOut")}</summary>{body}</details>;
  return <section className="nysub-setup" aria-labelledby="nysub-setup-title">
    <strong id="nysub-setup-title">{tr("subscriptions.whenQuotaRunsOut")}</strong>
    {body}
  </section>;
}

// Why a Claude account cannot serve right now; the row then offers Reconnect.
const STATUS = { tokenExpired: "common.tokenExpired", disconnected: "common.signPending", duplicate: "common.reconnectionRequired" };

function itemLabel(item) {
  if (item.engine === "antigravity") return tr("subscriptions.pcsAntigravityAccount");
  if (!item.accountId) return tr("common.pcsUsualAccount");
  return item.name;
}

// Quota left as a small ring; an unknown quota shows an empty ring.
function QuotaRing({ left }) {
  if (left == null) return <span className="nysub-ring unknown" role="img" aria-label={tr("subscriptions.quotaUnknown")} title={tr("subscriptions.quotaUnknown")}/>;
  const level = left === 0 ? "out" : left < 20 ? "low" : "ok";
  const label = tr("subscriptions.quotaLeft", left);
  return <span className={`nysub-ring ${level}`} role="img" aria-label={label} title={label}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" pathLength="100"/><circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={`${left} 100`}/></svg>
  </span>;
}

// One list, first used first: by a new agent without a named engine, then by switching at the quota limit.
function PriorityList({ items, busy, onOrder, onToggle, onPlan, onSign }) {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const order = items.map((item) => item.key);
  const name = (key) => { const item = byKey.get(key); return `${ENGINE[item.engine] ? tr(ENGINE[item.engine]) : item.engine} · ${itemLabel(item)}`; };
  const sort = useSortable({ order, label: name, grip: ".nysub-grip", actions: "button:not(.nysub-grip), select", onCommit: onOrder });
  const { drag, announce, listRef, visible } = sort;
  const row = (key, ghost = false) => {
    const item = byKey.get(key), index = visible.indexOf(key), label = name(key), off = ghost ? -1 : 0;
    return <>
      <button type="button" className="nysub-grip" {...sort.gripProps(key, ghost)} aria-label={tr("common.move", label)} title={tr("common.dragMove")}>
        {hasEngineLogo(item.engine) ? <EngineLogo id={item.engine} size={18}/> : <AppIcon name="grip" size={16}/>}
      </button>
      <div><b>{itemLabel(item)}<PlanBadge plan={item.plan} provider={item.engine}/></b>
        {item.status && <small className="nysub-status">{tr(STATUS[item.status])}</small>}
      </div>
      <span className="nysub-controls">
        <QuotaRing left={item.left}/>
        <button type="button" className="ghost nysub-step" tabIndex={off} disabled={busy || index === 0} aria-label={tr("subscriptions.moveUp", label)} title={tr("subscriptions.moveUp", label)} onClick={() => onOrder(moveTo(order, key, index - 1))}><AppIcon name="chevron" size={16}/></button>
        <button type="button" className="ghost nysub-step down" tabIndex={off} disabled={busy || index === order.length - 1} aria-label={tr("subscriptions.moveDown", label)} title={tr("subscriptions.moveDown", label)} onClick={() => onOrder(moveTo(order, key, index + 1))}><AppIcon name="chevron" size={16}/></button>
        <button type="button" role="switch" tabIndex={off} aria-checked={item.enabled} aria-label={tr("common.use", label)} disabled={busy} className={`ny-switch${item.enabled ? " on" : ""}`} onClick={() => onToggle(item)}><span aria-hidden="true" /></button>
      </span>
      {(item.loginCommand || (!item.planDetected && item.plans?.length > 0)) && <span className="nysub-extra">
        {item.loginCommand && <button type="button" className="ghost nysub-reconnect" tabIndex={off} onClick={() => onSign(item)}>{tr("common.reconnect")}</button>}
        {!item.planDetected && item.plans?.length > 0 && <ManualPlanSelect plans={item.plans} value={item.manualPlan} disabled={busy || ghost} label={tr("common.plan", label)} onChange={(plan) => onPlan(item, plan)}/>}
      </span>}
    </>;
  };
  const rowClass = (key) => `nysub-item${byKey.get(key).enabled ? "" : " off"}`;
  return <>
    <ol className={`nysub-list${drag ? " is-sorting" : ""}`} ref={listRef}>
      {visible.map((key) => <li key={key} data-key={key} {...sort.rowProps(key)} className={`${rowClass(key)}${sort.rowState(key)}`}>{row(key)}</li>)}
    </ol>
    {sort.ghostStyle && <div className={`${rowClass(drag.key)} nysub-ghost`} aria-hidden="true" style={sort.ghostStyle}>{row(drag.key, true)}</div>}
    <div className="nysub-live" aria-live="assertive">{announce}</div>
  </>;
}

export function SubscriptionsSettings({ api }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [signing, setSigning] = useState(null);
  const mounted = useRef(true);
  const orderTurn = useRef(0);
  const load = useCallback(() => api("/api/subscriptions").then((next) => { if (mounted.current) setData(next && Array.isArray(next.items) ? next : null); }).catch((error) => { if (mounted.current) setNote(error.message); }), [api]);
  useEffect(() => {
    mounted.current = true; void load();
    const events = ["noyau:claude-accounts-changed", "noyau:codex-accounts-changed", "noyau:engine-accounts-changed", "noyau:engines-changed"];
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    for (const name of events) window.addEventListener(name, load);
    document.addEventListener("visibilitychange", onVisible);
    return () => { mounted.current = false; for (const name of events) window.removeEventListener(name, load); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);
  async function act(request, saved) {
    setBusy(true); setNote("");
    try { await request(); await load(); window.dispatchEvent(new Event("noyau:subscriptions-changed")); setNote(saved); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  if (!data) return note ? <article className="setting-select-row nysub"><div><small role="alert">{note}</small></div></article> : null;
  const subscription = (item, body) => api(`/api/subscriptions/${encodeURIComponent(item.key)}`, { method: "PUT", body: JSON.stringify(body) });
  // Saved at once; the list moves before the answer so a drag never snaps back, and only the latest answer is applied.
  const reorder = async (keys) => {
    const turn = ++orderTurn.current;
    setNote("");
    setData((current) => current && { ...current, customOrder: keys !== null, items: keys ? keys.map((key) => current.items.find((item) => item.key === key)).filter(Boolean) : current.items });
    try {
      const next = await api("/api/subscriptions/order", { method: "PUT", body: JSON.stringify({ keys }) });
      if (!mounted.current || turn !== orderTurn.current) return;
      if (Array.isArray(next?.items)) setData((current) => current && { ...current, customOrder: Boolean(next.customOrder), items: next.items });
      setNote(keys ? tr("subscriptions.orderSaved") : tr("subscriptions.defaultOrderBack"));
      window.dispatchEvent(new Event("noyau:subscriptions-changed"));
    } catch (error) { if (mounted.current) { setNote(error.message); void load(); } }
  };
  return <article className="setting-select-row module-settings engine-settings nysub" id="abonnements"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("subscriptions.switchQuotaLimit")}<InfoTip>
      <p>{tr("subscriptions.noyauNeverSwitchesAccountEngine")}</p>
      {MODES.map(([mode, label, hint]) => <p key={mode}><b>{tr(label)}</b> : {tr(hint)}</p>)}
    </InfoTip></strong>
    <p>{tr("subscriptions.anotherAvailableAccountEngine")}</p>
    <div className="nysub-modes compact" role="radiogroup" aria-label={tr("subscriptions.automaticSwitching")}>
      {MODES.map(([mode, , , short]) => <button key={mode} type="button" role="radio" aria-checked={data.autoSwitch === mode} className={`nysub-mode${data.autoSwitch === mode ? " on" : ""}`} disabled={busy} onClick={() => data.autoSwitch !== mode && act(() => api("/api/auto-switch", { method: "PUT", body: JSON.stringify({ mode }) }), tr("subscriptions.automaticSwitchingSaved"))}>
        <b>{tr(short)}</b>
      </button>)}
    </div>
    <TermsWarning compact />
    {!data.accountsAvailable && data.autoSwitch === "account" && <small className="nysub-hint">{tr("subscriptions.extraAccountsBelongMainProfile")}</small>}
    {data.accountsAvailable && <>
      <div className="nysub-order-head">
        <strong className="nysub-title">{tr("subscriptions.orderOfUse")}<InfoTip>{tr("subscriptions.disabledSubscriptionNoLongerOffered")}</InfoTip></strong>
        {data.customOrder && <button type="button" className="ghost nysub-reset" disabled={busy} aria-label={tr("subscriptions.defaultOrder")} title={tr("subscriptions.defaultOrder")} onClick={() => reorder(null)}><AppIcon name="rewind" size={16}/></button>}
      </div>
      {data.items.length === 0 ? <small>{tr("subscriptions.noSubscriptionDetected")}</small> : <PriorityList items={data.items} busy={busy} onOrder={reorder} onSign={setSigning}
        onToggle={(item) => act(() => subscription(item, { enabled: !item.enabled }), item.enabled ? tr("subscriptions.subscriptionDisabled") : tr("subscriptions.subscriptionEnabled"))}
        onPlan={(item, plan) => act(() => subscription(item, { plan }), tr("subscriptions.planSaved"))}/>}
    </>}
    {note && <small role="status">{note}</small>}
    {signing && <SignInModal api={api} engine={signing.engine} account={signing.accountId || "main"} name={`${tr(ENGINE[signing.engine])} · ${itemLabel(signing)}`} onClose={() => setSigning(null)} onConnected={() => { void api("/api/quotas/refresh", { method: "POST" }).catch(() => {}).finally(() => { void load(); window.dispatchEvent(new Event("noyau:claude-accounts-changed")); }); }}/>}
  </div></article>;
}
