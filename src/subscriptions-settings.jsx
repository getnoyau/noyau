// SPDX-License-Identifier: AGPL-3.0-only
// Réglages > Comptes et moteurs : bascule automatique du profil à la limite de quota, abonnements activés.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./subscriptions-settings.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { ManualPlanSelect, PlanBadge } from "./plan-badge.jsx";

const ENGINE = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", gemini: "Gemini CLI", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", pi: "Pi" };
const MODES = [
  ["off", "Désactivée", "L'agent s'arrête à sa limite ; le bandeau du fil propose les solutions disponibles."],
  ["account", "Autre compte du même moteur", "Passe sur un autre compte du même moteur (Claude, Codex, Antigravity…) dont le quota restant est confirmé."],
  ["engine", "Autre compte, puis autre moteur", "Sans autre compte, le fil passe à un autre moteur au quota confirmé, avec son historique."],
];

// Switching accounts or engines on quota may breach a provider's terms: the user decides, knowingly.
export const TERMS_WARNING = "Changer automatiquement de compte ou de moteur quand un quota est atteint peut enfreindre les conditions d'utilisation d'Anthropic, d'OpenAI ou d'autres fournisseurs, par exemple sur l'usage de plusieurs comptes. Vérifie leurs conditions : l'activer relève de ta seule responsabilité.";

export function TermsWarning() {
  return <p className="nysub-terms" role="note"><AppIcon name="alert" size={15}/><span>{tr(TERMS_WARNING)}</span></p>;
}

// Install step: the same choice as in Settings, with the warning, so the switch is never on without the user knowing.
export function AutoSwitchStep({ api }) {
  const [mode, setMode] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { let live = true; api("/api/subscriptions").then((data) => { if (live) setMode(data?.autoSwitch || "off"); }).catch((err) => { if (live) setError(err.message); }); return () => { live = false; }; }, [api]);
  const choose = async (next) => {
    const previous = mode; setMode(next); setError("");
    try { await api("/api/auto-switch", { method: "PUT", body: JSON.stringify({ mode: next }) }); window.dispatchEvent(new Event("noyau:subscriptions-changed")); }
    catch (err) { setMode(previous); setError(err.message); }
  };
  return <section className="nysub-setup" aria-labelledby="nysub-setup-title">
    <strong id="nysub-setup-title">{tr("Quand un quota est atteint")}</strong>
    <TermsWarning />
    <div className="nysub-modes" role="radiogroup" aria-label={tr("Basculement automatique")}>
      {MODES.map(([value, label, hint]) => <button key={value} type="button" role="radio" aria-checked={mode === value} className={`nysub-mode${mode === value ? " on" : ""}`} disabled={mode === null} onClick={() => mode !== value && choose(value)}>
        <b>{tr(label)}</b><small>{tr(hint)}</small>
      </button>)}
    </div>
    {error && <small role="alert" className="nysub-hint">{error}</small>}
    <small className="nysub-hint">{tr("Modifiable à tout moment dans Réglages > Comptes et moteurs.")}</small>
  </section>;
}

function itemLabel(item) {
  if (item.engine === "antigravity") return tr("Compte Antigravity de ce PC");
  if (!item.accountId) return tr("Compte habituel de ce PC");
  return item.name;
}

export function SubscriptionsSettings({ api }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const mounted = useRef(true);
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
  const groups = Object.keys(ENGINE).map((engine) => [engine, data.items.filter((item) => item.engine === engine)]).filter(([, items]) => items.length);
  return <article className="setting-select-row module-settings engine-settings nysub" id="abonnements"><span className="setting-symbol"><AppIcon name="settings"/></span><div>
    <strong>{tr("Basculement automatique")}</strong>
    <p>{tr("Quand un agent atteint sa limite de quota. Noyau ne bascule jamais vers un compte ou un moteur dont le quota n'a pas été relevé récemment, et l'indique dans le fil.")}</p>
    <TermsWarning />
    <div className="nysub-modes" role="radiogroup" aria-label={tr("Basculement automatique")}>
      {MODES.map(([mode, label, hint]) => <button key={mode} type="button" role="radio" aria-checked={data.autoSwitch === mode} className={`nysub-mode${data.autoSwitch === mode ? " on" : ""}`} disabled={busy} onClick={() => data.autoSwitch !== mode && act(() => api("/api/auto-switch", { method: "PUT", body: JSON.stringify({ mode }) }), tr("Basculement automatique enregistré."))}>
        <b>{tr(label)}</b><small>{tr(hint)}</small>
      </button>)}
    </div>
    {!data.accountsAvailable && data.autoSwitch === "account" && <small className="nysub-hint">{tr("Les comptes supplémentaires appartiennent au profil principal : sur ce profil, seul le passage à un autre moteur peut s'appliquer.")}</small>}
    {data.accountsAvailable && <>
      <strong className="nysub-title">{tr("Abonnements utilisés")}</strong>
      <p>{tr("Un abonnement désactivé n'est plus proposé, ni choisi pour un nouvel agent, ni utilisé par la bascule. Ses agents en cours continuent.")}</p>
      {groups.length === 0 && <small>{tr("Aucun abonnement détecté.")}</small>}
      {groups.map(([engine, items]) => <div className="nysub-group" key={engine}>
        <span className="nysub-engine">{tr(ENGINE[engine])}</span>
        {items.map((item) => <div className={`nysub-item${item.enabled ? "" : " off"}`} key={item.key} data-key={item.key}>
          <div><b>{itemLabel(item)}<PlanBadge plan={item.plan} provider={item.engine}/></b><small>{item.enabled ? tr("Utilisé par la bascule et le choix automatique") : tr("Désactivé : ni proposé, ni choisi")}</small>
            {!item.planDetected && item.plans?.length > 0 && <ManualPlanSelect plans={item.plans} value={item.manualPlan} disabled={busy} label={tr("Offre de {0}", `${tr(ENGINE[engine])} · ${itemLabel(item)}`)} onChange={(plan) => act(() => api(`/api/subscriptions/${encodeURIComponent(item.key)}`, { method: "PUT", body: JSON.stringify({ plan }) }), tr("Offre enregistrée."))}/>}
          </div>
          <button type="button" role="switch" aria-checked={item.enabled} aria-label={tr("Utiliser {0}", `${tr(ENGINE[engine])} · ${itemLabel(item)}`)} disabled={busy} className={`ny-switch${item.enabled ? " on" : ""}`} onClick={() => act(() => api(`/api/subscriptions/${encodeURIComponent(item.key)}`, { method: "PUT", body: JSON.stringify({ enabled: !item.enabled }) }), item.enabled ? tr("Abonnement désactivé.") : tr("Abonnement activé."))}><span aria-hidden="true" /></button>
        </div>)}
      </div>)}
    </>}
    {note && <small role="status">{note}</small>}
  </div></article>;
}
