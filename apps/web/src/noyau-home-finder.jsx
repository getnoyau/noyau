// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { STORE_MANAGE_URL, getStoreProducts, isNativeBillingPlatform, restoreInStore, subscribeInStore } from "./native-billing.js";
import { NATIVE_PROFILE } from "./native-profile.js";
import { exportFilename, saveJsonExport } from "./account-export-file.js";

// « Trouver mon instance » : connexion au compte Noyau Connect par code e-mail, puis choix d'une machine appairée.
// Drapeau de build VITE_NOYAU_HOME=1 (désactivé par défaut) ; relais : VITE_NOYAU_HOME_RELAY.
export const NOYAU_HOME_APP = NATIVE_PROFILE.noyauHome;
export const NOYAU_HOME_RELAY = String(import.meta.env?.VITE_NOYAU_HOME_RELAY || "https://relay.getnoyau.com").replace(/\/+$/, "");
const TOKEN_KEY = "noyau:home-token";

export function noyauHomeClient({ relay = NOYAU_HOME_RELAY, storage = globalThis.localStorage, fetchImpl = (...args) => globalThis.fetch(...args) } = {}) {
  const token = () => { try { return storage?.getItem(TOKEN_KEY) || ""; } catch { return ""; } };
  const call = async (path, { body, auth = false, method } = {}) => {
    const headers = { ...(body ? { "content-type": "application/json" } : {}), ...(auth ? { authorization: `Bearer ${token()}` } : {}) };
    let response;
    try { response = await fetchImpl(`${relay}${path}`, { method: method || (body ? "POST" : "GET"), headers, body: body ? JSON.stringify(body) : undefined, credentials: "omit" }); }
    catch { throw Object.assign(new Error("Noyau Connect unreachable. Check the phone's connection."), { status: 0 }); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || `Erreur ${response.status}`), { status: response.status });
    return data;
  };
  return {
    relay,
    signedIn: () => Boolean(token()),
    requestCode: (email) => call("/v1/auth/code", { body: { email } }),
    async verify(email, code) { const result = await call("/v1/auth/verify", { body: { email, code, label: "Application Noyau" } }); storage?.setItem(TOKEN_KEY, result.token); return result; },
    account: () => call("/v1/account", { auth: true }),
    exportData: () => call("/v1/account/export", { auth: true }),
    async deleteAccount() { const result = await call("/v1/account", { method: "DELETE", body: { confirm: true }, auth: true }); storage?.removeItem(TOKEN_KEY); return result; },
    verifyStore: ({ platform, productId, transactionId, originalTransactionId, purchaseToken }) => call("/v1/billing/store/verify", { body: { platform, productId, transactionId, originalTransactionId, purchaseToken }, auth: true }),
    async logout() { await call("/v1/auth/logout", { body: {}, auth: true }).catch(() => {}); storage?.removeItem(TOKEN_KEY); },
    forget() { storage?.removeItem(TOKEN_KEY); },
  };
}

// store : app des stores (App Store, Play) : abonnement uniquement par achat intégré, jamais de lien vers le paiement par carte.
const LEGAL = { terms: "https://getnoyau.com/terms", privacy: "https://getnoyau.com/privacy" };

function StoreSubscribe({ client, account, openLink, onDone, setError, billing }) {
  const [products, setProducts] = useState(null); const [busy, setBusy] = useState("");
  useEffect(() => { if (!account.subscription?.active) billing.getStoreProducts().then(setProducts); }, [account.subscription?.active]);
  const run = (name, work) => async () => {
    setBusy(name); setError("");
    try { const result = await work(); if (result?.pending) setError(tr("noyau.purchaseAwaitingApprovalStore")); else await onDone(); }
    catch (reason) { if (!/annul/i.test(reason?.message || "")) setError(tr(reason?.message || "Action failed.")); }
    finally { setBusy(""); }
  };
  const source = account.subscription?.source;
  if (account.subscription?.active) return (source === "ios" || source === "android")
    ? <div className="native-welcome__links"><button type="button" onClick={() => openLink?.(STORE_MANAGE_URL[source])}>{tr("noyau.manageSubscription")}</button></div>
    : null;
  const product = (id) => products?.products?.find((item) => item.id === id);
  const price = (id) => product(id)?.price;
  const priceLine = (id, unit) => product(id)?.freeTrial ? tr("noyau.14DaysFreeThen", price(id), unit) : `${price(id)} ${unit}`;
  const plans = [["monthly", "com.getnoyau.app.home.monthly", tr("common.monthly"), tr("noyau.month")], ["yearly", "com.getnoyau.app.home.yearly", tr("common.yearly"), tr("noyau.year")]];
  return <div className="nhf-subscribe">
    <p className="native-welcome__hint">{tr("noyau.noyauConnectSecureAddressReach")}</p>
    {products === null ? <p className="native-welcome__hint" role="status">{tr("common.loading")}</p> : !products.available ? <p className="native-welcome__hint">{tr("noyau.subscriptionsNotAvailableStoreYet")}</p> : <div className="nhf-plans">
      {plans.map(([plan, id, label, unit]) => price(id) && <button key={plan} type="button" className="native-welcome__demo" disabled={Boolean(busy)} onClick={run(plan, () => billing.subscribeInStore(client, plan))}><span><strong>{label}</strong><small>{busy === plan ? tr("noyau.purchasing") : priceLine(id, unit)}</small></span></button>)}
    </div>}
    <div className="native-welcome__links">
      <button type="button" disabled={Boolean(busy)} onClick={run("restore", () => billing.restoreInStore(client))}>{busy === "restore" ? tr("noyau.restoring") : tr("noyau.restorePurchases")}</button>
      <button type="button" onClick={() => openLink?.(LEGAL.terms)}>{tr("common.termsUse")}</button>
      <button type="button" onClick={() => openLink?.(LEGAL.privacy)}>{tr("noyau.privacy")}</button>
    </div>
  </div>;
}
// Suppression du compte relais dans l'app (Apple 5.1.1(v)) : un abonnement des stores se résilie dans le store, pas par le relais.
function DeleteHomeAccount({ client, account, openLink, onDeleted, onCancel }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const source = account.subscription?.active ? account.subscription.source : "";
  const storeOwned = source === "ios" || source === "android";
  async function remove() {
    setBusy(true); setError("");
    try { await client.deleteAccount(); onDeleted(); }
    catch (reason) { setError(tr(reason.message)); setBusy(false); }
  }
  return <div className="nhf-delete" role="group" aria-labelledby="nhf-delete-title">
    <strong id="nhf-delete-title">{tr("noyau.deleteNoyauConnectAccount")}</strong>
    <p>{tr("noyau.machinesUnpairedEverySessionClosed")}</p>
    {storeOwned ? <p>{source === "ios" ? tr("noyau.subscriptionGoesThroughAppStore") : tr("noyau.subscriptionGoesThroughGooglePlay")} <button type="button" className="native-welcome__inline" onClick={() => openLink?.(STORE_MANAGE_URL[source])}>{tr("noyau.manageSubscription")}</button></p>
      : source ? <p>{tr("noyau.cardSubscriptionCancelledAutomatically")}</p> : null}
    {error && <p className="native-welcome__error" role="alert">{error}</p>}
    <div className="nhf-delete__actions">
      <button type="button" onClick={onCancel} disabled={busy}>{tr("common.cancel")}</button>
      <button type="button" className="nhf-delete__confirm" onClick={remove} disabled={busy}>{busy ? tr("common.deleting") : tr("common.deletePermanently")}</button>
    </div>
  </div>;
}

const BILLING = { getStoreProducts, subscribeInStore, restoreInStore };
export function NoyauHomeFinder({ onPick, onClose, openLink, store = false, client: given = null, billing = BILLING, nativeBilling = isNativeBillingPlatform(), save = saveJsonExport }) {
  const [client] = useState(() => given || noyauHomeClient());
  const [step, setStep] = useState(client.signedIn() ? "list" : "email");
  const [email, setEmail] = useState(""); const [code, setCode] = useState("");
  const [account, setAccount] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false); const [notice, setNotice] = useState("");

  const load = async () => {
    setBusy(true); setError("");
    try { setAccount(await client.account()); setStep("list"); }
    catch (reason) { if (reason.status === 401) { client.forget(); setStep("email"); } else setError(tr(reason.message)); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (step === "list" && !account) load(); }, []);
  const exportData = async () => {
    setBusy(true); setError(""); setNotice("");
    try { await save(await client.exportData(), exportFilename("noyau-home-export")); setNotice(tr("common.exportReady")); }
    catch (reason) { if (reason?.name !== "AbortError") setError(tr(reason.message)); }
    finally { setBusy(false); }
  };
  const deleted = () => { setDeleting(false); setAccount(null); setStep("email"); setNotice(tr("noyau.noyauConnectAccountDeleted")); };
  const act = (work) => async (event) => { event.preventDefault(); setBusy(true); setError(""); setNotice(""); try { await work(); } catch (reason) { setError(tr(reason.message)); } finally { setBusy(false); } };
  const open = (path) => Promise.resolve(openLink?.(`${client.relay}${path}`)).catch((reason) => setError(reason.message));
  const instances = [...(account?.instances || [])].sort((a, b) => Number(b.online) - Number(a.online));

  return <section className="native-welcome__connect nhf" aria-labelledby="nhf-title">
    <h2 id="nhf-title">{tr("noyau.findMyInstance")}</h2>
    {step === "email" && <form className="native-welcome__address" onSubmit={act(async () => { await client.requestCode(email.trim()); setStep("code"); })}>
      <label htmlFor="nhf-email">{tr("noyau.noyauConnectAccountEmail")}</label>
      <div><input id="nhf-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} required /><button type="submit" disabled={busy || !email.trim()}>{tr("noyau.getCode")}</button></div>
    </form>}
    {step === "code" && <form className="native-welcome__address" onSubmit={act(async () => { await client.verify(email.trim(), code.trim()); await load(); })}>
      <label htmlFor="nhf-code">{tr("noyau.6DigitCodeReceivedEmail")}</label>
      <div><input id="nhf-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} required /><button type="submit" disabled={busy || code.length !== 6}>{tr("common.sign")}</button></div>
    </form>}
    {step === "list" && account && <>
      <p className="native-welcome__lead">{account.email} · {account.subscription?.active ? tr("noyau.subscriptionActive") : tr("noyau.subscriptionInactive")}</p>
      {store && nativeBilling && <StoreSubscribe client={client} account={account} openLink={openLink} onDone={load} setError={setError} billing={billing} />}
      {instances.length ? <ul className="nhf-list">{instances.map((instance) => <li key={instance.id}>
        <button type="button" className="native-welcome__demo" onClick={() => onPick(instance.url)}><span className={`native-welcome__dot ${instance.online ? "online" : ""}`} aria-hidden="true" /><span><strong>{instance.name}</strong><small>{instance.online ? tr("noyau.online") : tr("common.offline")} · {instance.url.replace(/^https?:\/\//, "")}</small></span></button>
      </li>)}</ul> : <p className="native-welcome__hint">{tr("noyau.noPairedMachineNoyauComputer")}</p>}
      <p className="native-welcome__hint">{tr("noyau.appEncryptsTrafficMachineEnd")}</p>
      <div className="native-welcome__links">
        <button type="button" onClick={load} disabled={busy}>{tr("common.refresh")}</button>
        {!store && <button type="button" onClick={() => open("/")}>{tr("noyau.manageMyAccount")}</button>}
        <button type="button" onClick={exportData} disabled={busy}>{tr("common.exportMyData")}</button>
        {!deleting && <button type="button" onClick={() => { setDeleting(true); setNotice(""); }}>{tr("noyau.deleteMyNoyauConnectAccount")}</button>}
        <button type="button" onClick={async () => { await client.logout(); setAccount(null); setStep("email"); }}>{tr("common.signOut")}</button>
      </div>
      {deleting && <DeleteHomeAccount client={client} account={account} openLink={openLink} onDeleted={deleted} onCancel={() => setDeleting(false)} />}
    </>}
    {notice && <p className="native-welcome__hint" role="status">{notice}</p>}
    {busy && step === "list" && !account && <p className="native-welcome__hint" role="status">{tr("common.loading")}</p>}
    {error && <p className="native-welcome__error" role="alert">{error}</p>}
    {onClose && <p className="native-welcome__hint"><button type="button" className="native-welcome__inline" onClick={onClose}>{tr("common.back")}</button></p>}
  </section>;
}

// Réglages › Noyau Connect (store app): subscription state at a glance; subscribing and managing open the finder screen.
export function NoyauHomeSettings({ client: given = null, open, openLink }) {
  const [client] = useState(() => given || noyauHomeClient());
  const [account, setAccount] = useState(null); const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!client.signedIn()) return undefined;
    let gone = false;
    client.account().then((value) => { if (!gone) setAccount(value); }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [client]);
  const subscription = account?.subscription;
  const source = subscription?.active ? subscription.source : "";
  const state = !client.signedIn() ? tr("common.notConnected") : failed ? tr("noyau.statusUnavailable") : !account ? tr("common.loading") : subscription?.status === "trialing" ? tr("noyau.freeTrial") : subscription?.active ? tr("noyau.subscriptionActive") : tr("noyau.subscriptionInactive");
  return <article className="native-app-setting nhs-row">
    <span className="setting-symbol" aria-hidden="true"><AppIcon name="home" /></span>
    <div><strong>Noyau Connect</strong><small>{tr("common.reachComputerAnywhereWithoutVpn")}</small><small role="status">{account?.email ? `${account.email} · ${state}` : state}</small></div>
    {source === "ios" || source === "android"
      ? <button type="button" className="ghost" onClick={() => openLink?.(STORE_MANAGE_URL[source])}>{tr("noyau.manageSubscription")}</button>
      : <button type="button" className={subscription?.active ? "ghost" : "primary"} onClick={open}>{subscription?.active ? tr("common.open") : tr("noyau.subscribe")}</button>}
  </article>;
}
