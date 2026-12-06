// SPDX-License-Identifier: AGPL-3.0-only
// Subscription sharing: each person shares all, some or none of their subscriptions with each other person, both ways.
import React, { useCallback, useEffect, useState } from "react";
import "./subscription-shares.css";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo } from "./engine-logo.jsx";
import { tr } from "./i18n.js";

const ENGINE = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", gemini: "Gemini CLI", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", pi: "Pi" };
const engineName = (engine) => ENGINE[engine] || engine;
export const subscriptionLabel = (item) => (item.name ? `${engineName(item.engine)} · ${item.name}` : tr("subshare.machineSignIn", engineName(item.engine)));

// An older server, or one without sharing, answers without these lists: never crash Settings for it.
const normalizeShares = (value) => ({ ...value, people: value?.people || [], mine: value?.mine || [], given: value?.given || [], received: value?.received || [] });

export function useSubscriptionShares(api) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api("/api/subscription-shares").then((value) => { setData(normalizeShares(value)); setError(""); }).catch((failure) => { setData(null); setError(failure.message); }), [api]);
  useEffect(() => {
    void load();
    const events = ["noyau:claude-accounts-changed", "noyau:codex-accounts-changed", "noyau:engine-accounts-changed", "noyau:subscription-shares-changed"];
    for (const name of events) window.addEventListener(name, load);
    return () => { for (const name of events) window.removeEventListener(name, load); };
  }, [load]);
  return { data, error, load };
}

function Chips({ items }) {
  return <span className="nyss-chips">{items.map((item) => <span key={item.key} className="nyss-chip"><EngineLogo id={item.engine} size={13}/>{subscriptionLabel(item)}</span>)}</span>;
}

// One person: nothing, all my subscriptions, or the ones I tick.
function PersonGrant({ api, person, grant, mine, onSaved }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState(grant === "all" ? "all" : grant?.length ? "some" : "none");
  const [picked, setPicked] = useState(() => new Set(Array.isArray(grant) ? grant : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setMode(grant === "all" ? "all" : grant?.length ? "some" : "none"); setPicked(new Set(Array.isArray(grant) ? grant : [])); }, [grant]);
  const shared = grant === "all" ? mine : mine.filter((item) => Array.isArray(grant) && grant.includes(item.key));
  async function save() {
    setBusy(true); setError("");
    const accounts = mode === "all" ? "all" : mode === "some" ? [...picked] : [];
    try {
      await api(`/api/subscription-shares/${encodeURIComponent(person.id)}`, { method: "PUT", body: JSON.stringify({ accounts }) });
      window.dispatchEvent(new Event("noyau:subscription-shares-changed"));
      setOpen(false); await onSaved?.();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const toggle = (key) => setPicked((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  return <div className="nyss-person">
    <div className="nyss-row">
      <span className="nyss-avatar" aria-hidden="true">{(person.name || "?").slice(0, 1).toUpperCase()}</span>
      <div className="nyss-text">
        <strong>{person.name}</strong>
        <small>{grant === "all" ? tr("subshare.allMySubscriptions") : shared.length ? <Chips items={shared}/> : tr("subshare.nothingShared")}</small>
      </div>
      <button type="button" className="nyss-button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? tr("common.cancel") : tr("common.edit")}</button>
    </div>
    {open && <div className="nyss-editor">
      <div className="nyss-modes" role="radiogroup" aria-label={tr("subshare.shareWith", person.name)}>
        {[["none", tr("subshare.nothing")], ["all", tr("subshare.all")], ["some", tr("subshare.some")]].map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={mode === value} className={`nyss-mode${mode === value ? " on" : ""}`} onClick={() => setMode(value)}>{label}</button>
        ))}
      </div>
      {mode === "all" && <small className="nyss-hint">{tr("subshare.allIncludesFuture")}</small>}
      {mode === "some" && <div className="nyss-picks">
        {mine.map((item) => <label key={item.key} className="nyss-pick">
          <input type="checkbox" checked={picked.has(item.key)} onChange={() => toggle(item.key)}/>
          <EngineLogo id={item.engine} size={14}/><span>{subscriptionLabel(item)}</span>
        </label>)}
      </div>}
      {error && <small className="nyss-error" role="alert">{error}</small>}
      <div className="nyss-actions"><button type="button" className="primary" disabled={busy || (mode === "some" && !picked.size)} onClick={save}>{busy ? tr("common.saving") : tr("common.save")}</button></div>
    </div>}
  </div>;
}

// What I share, person by person.
export function SubscriptionSharesGiven({ api, data, onChanged }) {
  if (!data) return null;
  const grants = new Map((data.given || []).map((entry) => [entry.profileId, entry.grant]));
  if (!data.people.length) return <p className="nyss-empty">{tr("subshare.noOneElse")}</p>;
  if (!data.mine.length) return <p className="nyss-empty">{tr("subshare.noSubscriptionYet")}</p>;
  return <div className="nyss-card">{data.people.map((person) => <PersonGrant key={person.id} api={api} person={person} grant={grants.get(person.id) || null} mine={data.mine} onSaved={onChanged}/>)}</div>;
}

// What others share with me.
export function SubscriptionSharesReceived({ data }) {
  if (!data) return null;
  const names = new Map(data.people.map((person) => [person.id, person.name]));
  if (!data.received?.length) return <p className="nyss-empty">{tr("subshare.nobodySharesWithYou")}</p>;
  return <div className="nyss-card">{data.received.map((entry) => <div key={entry.profileId} className="nyss-person"><div className="nyss-row">
    <span className="nyss-avatar" aria-hidden="true">{(names.get(entry.profileId) || "?").slice(0, 1).toUpperCase()}</span>
    <div className="nyss-text">
      <strong>{tr("subshare.from", names.get(entry.profileId) || entry.profileId)}</strong>
      <small>{entry.items.length ? <Chips items={entry.items}/> : tr("subshare.nothingUsableYet")}</small>
    </div>
  </div></div>)}</div>;
}

// Settings > Accounts and engines: both directions in one place.
export function SubscriptionSharesSettings({ api }) {
  const { data, error, load } = useSubscriptionShares(api);
  if (!data) return error ? <article className="setting-select-row nyss-settings"><div><small role="alert">{error}</small></div></article> : null;
  if (!data.people.length) return null;
  return <article className="setting-select-row module-settings engine-settings nyss-settings" id="partage-abonnements"><span className="setting-symbol"><AppIcon name="people"/></span><div>
    <strong>{tr("subshare.title")}</strong>
    <p>{tr("subshare.intro")}</p>
    <span className="nyss-section">{tr("subshare.iShare")}</span>
    <SubscriptionSharesGiven api={api} data={data} onChanged={load}/>
    <span className="nyss-section">{tr("subshare.sharedWithMe")}</span>
    <SubscriptionSharesReceived data={data}/>
  </div></article>;
}
