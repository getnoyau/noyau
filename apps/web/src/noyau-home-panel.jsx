// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { Copy, PhoneQr } from "./exposure-panel.jsx";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { tr, trKey } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { isNativeBillingPlatform } from "./native-billing.js";
import "./noyau-home-panel.css";

// Administration › Noyau Connect: state pill, the promise and one main action first, everything else folded under "Details".
// line: only for states that need more than the pill; the others show the pitch instead.
const STATES = {
  unpaired: { level: "", label: trKey("misc.notActivatedYet"), line: "" },
  pairing: { level: "wait", label: trKey("misc.codeConfirm"), line: trKey("misc.confirmCodeNoyauConnectAccount") },
  connecting: { level: "wait", label: trKey("common.signing2"), line: "" },
  online: { level: "ok", label: trKey("common.active"), line: "" },
  offline: { level: "warn", label: trKey("common.offline"), line: trKey("misc.relayUnreachableRetryingAutomatically") },
  off: { level: "", label: trKey("common.off"), line: "" },
  payment: { level: "warn", label: trKey("noyau.subscriptionInactive"), line: trKey("misc.subscriptionInactiveAccessSuspended") },
  quota: { level: "warn", label: trKey("toast.quota"), line: trKey("misc.monthlyQuotaReachedResumesNext") },
  revoked: { level: "danger", label: trKey("misc.removedAccount"), line: trKey("misc.machineRemovedAccountUnpair") },
  error: { level: "danger", label: trKey("toast.error"), line: trKey("misc.relayReturnedError") },
};
export const PITCH = trKey("misc.agentsReachableAnywhereNoVpn");
export const stateOf = (status) => STATES[status?.phase] || STATES.unpaired;
const relayAccount = (status) => status?.relay || "";

export function useNoyauHome(api) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(false);
  const load = useCallback(() => api("/api/noyau-home").then((data) => { setStatus(data); setError(""); return data; }, (err) => {
    if (err.status === 403 || err.status === 404) setHidden(true);
    else setError(err.message || tr("noyau.noyauConnectUnavailable"));
  }), [api]);
  useEffect(() => { load(); }, [load]);
  // Polled fast while pairing or connecting, slowly afterwards.
  useEffect(() => {
    if (!status) return undefined;
    const fast = ["pairing", "connecting", "offline"].includes(status.phase);
    const timer = setInterval(load, fast ? 2500 : 15000);
    return () => clearInterval(timer);
  }, [status?.phase, load]);
  return { status, setStatus, error, setError, hidden };
}

export const StatePill = ({ status, live = false }) => {
  const state = stateOf(status);
  return <span className={`nh-pill ${state.level}`} role={live ? "status" : undefined}><i aria-hidden="true" />{tr(state.label)}</span>;
};

// "Remote access": the recommended method, first, leading to its own page.
export function NoyauConnectCard({ api, onOpen }) {
  const { status, hidden } = useNoyauHome(api);
  if (hidden) return null;
  const on = Boolean(status?.paired && status?.enabled);
  return <button type="button" className="nh-card" onClick={onOpen} data-testid="nh-card">
    <span className="nh-card-head"><strong>Noyau Connect</strong><em>{tr("common.recommended")}</em></span>
    {status ? <StatePill status={status} /> : <span className="nysk-bar nh-pill-wait" aria-hidden="true" />}
    <small>{tr(PITCH)}</small>
    <span className="nh-card-go">{on ? tr("common.manage") : tr("common.enable")}<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 5 7 7-7 7" /></svg></span>
  </button>;
}

export default function NoyauHomePanel({ api, unavailable = "" }) {
  const { status, setStatus, error, setError, hidden } = useNoyauHome(api);
  const [busy, setBusy] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  const run = async (name, path, options) => {
    setBusy(name); setError("");
    try { setStatus(await api(path, options)); setConfirmUnpair(false); }
    catch (err) { setError(err.message || tr("common.actionFailed")); }
    finally { setBusy(""); }
  };
  const post = (body) => ({ method: "POST", body: JSON.stringify(body || {}) });

  if (hidden) return unavailable ? <p className="xp-note">{unavailable}</p> : null;
  if (!status) return <div className="xp"><section className="xp-detail nh" aria-busy="true">{error ? <p className="xp-error" role="alert">{error}</p> : <AdminSkeleton kind="rows" count={2} />}</section></div>;
  const state = stateOf(status);
  const store = isNativeBillingPlatform();
  const pairing = status.phase === "pairing" && status.pairing;

  const unpair = confirmUnpair
    ? <><button type="button" className="xp-secondary nh-danger" onClick={() => run("unpair", "/api/noyau-home", { method: "DELETE" })} disabled={Boolean(busy)}>{busy === "unpair" ? tr("noyau.unpairing") : tr("noyau.confirmUnpairing")}</button><button type="button" className="xp-secondary" onClick={() => setConfirmUnpair(false)}>{tr("common.cancel")}</button></>
    : <button type="button" className="xp-secondary" onClick={() => setConfirmUnpair(true)} disabled={Boolean(busy)}>{tr("noyau.unpair")}</button>;
  const unpairNote = confirmUnpair && <p className="xp-note">{tr("noyau.addressWillStopWorkingWill")}</p>;

  // One main action per state.
  let action = null;
  if (status.phase === "unpaired") action = <button type="button" className="xp-primary" onClick={() => run("pair", "/api/noyau-home/pair", post({ name: status.name }))} disabled={Boolean(busy)}>{busy === "pair" ? tr("common.preparing") : tr("noyau.pairCode")}</button>;
  else if (pairing) action = <button type="button" className="xp-secondary" onClick={() => run("cancel", "/api/noyau-home/pair/cancel", post())} disabled={Boolean(busy)}>{tr("noyau.cancelPairing")}</button>;
  else if (status.paired && status.phase === "revoked") action = unpair;
  else if (status.paired && status.enabled) action = <button type="button" className="xp-secondary" onClick={() => run("toggle", "/api/noyau-home/enabled", post({ enabled: false }))} disabled={Boolean(busy)}>{busy === "toggle" ? tr("noyau.turningOffCut") : tr("noyau.turnOffAccess")}</button>;
  else if (status.paired) action = <button type="button" className="xp-primary" onClick={() => run("toggle", "/api/noyau-home/enabled", post({ enabled: true }))} disabled={Boolean(busy)}>{busy === "toggle" ? tr("common.signing2") : tr("common.enable")}</button>;

  const entitlement = status.entitlement;
  const hasDetails = status.paired || entitlement || store || relayAccount(status);

  return <div className="xp"><section className="xp-detail nh" id="noyau-home" aria-labelledby="nh-title" data-phase={status.phase}>
    <div className="nh-hero">
      <StatePill status={status} live />
      <h4 id="nh-title">{tr("noyau.agentsReachableAnywhere")}</h4>
      <p className="xp-note nh-sub">{state.line ? tr(state.line) : tr("noyau.noVpnNoOpenPort")}{status.phase === "unpaired" && !store && <> {tr("noyau.14DaysFreeThen7")}</>}</p>
      {status.phase === "error" && status.error && <p className="xp-note">{status.error}</p>}
      <div className="xp-actions nh-main">{action}</div>
      {status.phase === "revoked" && unpairNote}
    </div>

    {pairing && <div className="nh-pairing">
      <PhoneQr value={status.pairing.approveUrl} />
      <div className="nh-pairing-body">
        <strong className="nh-code" aria-label={tr("common.pairingCode")}>{status.pairing.code}</strong>
        <p className="xp-note">{tr("noyau.fingerprintCompare")} <code>{status.pairing.fingerprint}</code></p>
        <Copy>{status.pairing.approveUrl}</Copy>
      </div>
    </div>}

    {status.url && <div className="nh-address"><span className="xp-note">{tr("common.address")}</span><Copy>{status.url}</Copy></div>}

    {hasDetails && <details className="nh-details">
      <summary>{tr("common.details")}<span className="nh-details-chevron"><AppIcon name="chevron-down" size={16} /></span></summary>
      <div className="nh-details-body">
        {status.url && <div className="nh-pairing">
          <PhoneQr value={status.publicKey ? `${status.url}#nh-key=${status.publicKey}` : status.url} />
          <div className="nh-pairing-body">
            <p className="xp-note">{tr("noyau.scanAppEncryptsEndEnd")}</p>
            <p className="xp-note" title={tr("noyau.throughBrowserRelayCanTechnically")}>
              {status.transport === "e2e" ? tr("noyau.pageEndEndEncrypted") : tr("noyau.browserRelaySeesTraffic")}
            </p>
          </div>
        </div>}
        <dl className="nh-facts">
          {status.fingerprint && <><dt>{tr("noyau.fingerprint")}</dt><dd><code>{status.fingerprint}</code></dd></>}
          {entitlement && <><dt>{tr("common.subscription")}</dt><dd>
            {entitlement.status === "trialing" ? tr("noyau.freeTrial") : entitlement.active ? tr("common.active") : tr("common.inactive")}
            {entitlement.plan ? ` · ${entitlement.plan === "yearly" ? tr("noyau.yearly75Year") : tr("noyau.monthly750Month")}` : ""}
            {entitlement.periodEnd ? ` · ${tr("noyau.until", new Date(entitlement.periodEnd).toLocaleDateString())}` : ""}
          </dd></>}
          {store ? <><dt>{tr("common.account")}</dt><dd>{tr("noyau.appFindMyInstance")}</dd></>
            : relayAccount(status) && <><dt>{tr("common.account")}</dt><dd><a href={relayAccount(status)} target="_blank" rel="noreferrer">{relayAccount(status).replace(/^https?:\/\//, "")}</a></dd></>}
        </dl>
        {status.paired && status.phase !== "revoked" && <><div className="xp-actions">{unpair}</div>{unpairNote}</>}
      </div>
    </details>}
    {error && <p className="xp-error" role="alert">{error}</p>}
  </section></div>;
}
