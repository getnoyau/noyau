// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, LOCALE, trCount } from "../i18n.js";
import { cancelledByUser, currentPasskeyLabel, dismissOffer, hasLocalPasskey, loginWithPasskey, offerDismissed, passkeysUsable, platformPasskeyAvailable, prepareLogin, prepareRegistration, registerPasskey, rememberPasskey } from "./passkey-client.js";

// The label can open the sentence in English ("passkey sign-in").
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const REFRESH_MS = 4 * 60 * 1000;
// The browser's own wording ("'rp.id' cannot be used with the current origin") says nothing about what to do.
const refusedHere = (error) => error?.name === "SecurityError" || error?.cause?.name === "SecurityError" || ["ERROR_INVALID_DOMAIN", "ERROR_INVALID_RP_ID"].includes(error?.code);
const message = (error) => (cancelledByUser(error) ? tr("passkeys.verificationCancelled") : refusedHere(error) ? tr("passkeys.refusedOnThisAddress", location.host) : tr(error?.message || "Sign-in failed."));

// Défi préparé à l'avance et renouvelé avant expiration (5 min côté serveur).
function usePrepared(load, enabled) {
  const [prepared, setPrepared] = useState(null); const [missing, setMissing] = useState(false);
  const refresh = useCallback(() => {
    if (!enabled) return Promise.resolve(null);
    return load().then((value) => { setPrepared(value); setMissing(false); return value; }).catch((error) => { setPrepared(null); if (error.status === 404) setMissing(true); return null; });
  }, [load, enabled]);
  useEffect(() => { if (!enabled) return undefined; refresh(); const timer = setInterval(refresh, REFRESH_MS); return () => clearInterval(timer); }, [refresh, enabled]);
  return { prepared, missing, refresh };
}

// Connexion en un geste : écran de connexion (sans profil, le système propose les clés) ou changement de profil.
export function PasskeyLoginButton({ profileId = null, native = false, onDone, className = "ghost wide", before = null }) {
  const usable = passkeysUsable({ native });
  const load = useCallback(() => prepareLogin(profileId), [profileId]);
  const { prepared, missing, refresh } = usePrepared(load, usable);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  if (!usable || missing) return null;
  const label = currentPasskeyLabel();
  const run = async () => {
    setBusy(true); setError("");
    try { const ready = prepared || await refresh(); if (!ready) throw new Error("Sign-in failed."); await onDone(await loginWithPasskey(ready)); }
    catch (reason) { if (reason.status === 401 && profileId) rememberPasskey(profileId, false); setError(message(reason)); refresh(); }
    finally { setBusy(false); }
  };
  return <div className="passkey-login">{before}<button type="button" className={className} disabled={busy} onClick={run}><AppIcon name="lock" />{busy ? tr("common.verifying") : tr("passkeys.sign", label)}</button>{error && <p className="form-error" role="alert">{error}</p>}</div>;
}

// Après une connexion par mot de passe : la session est récente, aucun mot de passe à redemander.
export async function shouldOfferPasskey(profileId, { native = false } = {}) {
  if (!profileId || !passkeysUsable({ native }) || hasLocalPasskey(profileId) || offerDismissed(profileId)) return false;
  return platformPasskeyAvailable();
}

export function PasskeyOffer({ profileId, api, onDone, Mark = null, Shell = null }) {
  const load = useCallback(() => prepareRegistration(api), [api]);
  const { prepared, refresh } = usePrepared(load, true);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const label = currentPasskeyLabel();
  const later = () => { dismissOffer(profileId); onDone(); };
  const enable = async () => {
    setBusy(true); setError("");
    try { const ready = prepared || await refresh(); if (!ready) throw new Error("Could not add the key. Try again from Settings."); await registerPasskey(api, profileId, ready); onDone(); }
    catch (reason) { setError(message(reason)); refresh(); }
    finally { setBusy(false); }
  };
  // Shell : cadre des écrans d'accès (logo, serveur, langue, thème) quand l'appelant le fournit.
  if (Shell) return <Shell><h1>{tr("common.fasterSign")}</h1><p className="nyauth-lead">{tr("passkeys.useSignDevicePasswordWill", label)}</p>{error && <p className="nyauth-alert" role="alert">{error}</p>}<button className="primary wide nyauth-submit" type="button" disabled={busy} onClick={enable}>{busy ? tr("common.enabling") : tr("common.turn", label)}</button><button className="ghost wide" type="button" disabled={busy} onClick={later}>{tr("common.later")}</button></Shell>;
  return <main className="login-shell"><section className="login-card passkey-offer">{Mark}<h1>{tr("common.fasterSign")}</h1><p>{tr("passkeys.useSignDevicePasswordWill", label)}</p>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary wide" type="button" disabled={busy} onClick={enable}>{busy ? tr("common.enabling") : tr("common.turn", label)}</button><button className="ghost wide" type="button" disabled={busy} onClick={later}>{tr("common.later")}</button></section></main>;
}

// Réglages > Sécurité : liste des clés du profil, ajout de cet appareil, révocation.
export function PasskeySettings({ profileId, api, native = false }) {
  const usable = passkeysUsable({ native });
  const [keys, setKeys] = useState([]); const [busy, setBusy] = useState(false); const [status, setStatus] = useState("");
  const [step, setStep] = useState("idle"); const [password, setPassword] = useState(""); const prepared = useRef(null);
  const label = currentPasskeyLabel();
  const refresh = useCallback(() => api("/api/auth/passkeys").then((result) => setKeys(result.passkeys || [])).catch(() => {}), [api]);
  useEffect(() => { refresh(); }, [refresh]);
  const reset = () => { setStep("idle"); setPassword(""); prepared.current = null; };
  const prepare = async (withPassword) => {
    setBusy(true); setStatus("");
    try { prepared.current = await prepareRegistration(api, withPassword); setStep("ready"); }
    catch (reason) { if (reason.status === 401) { setStep("password"); if (withPassword) setStatus(message(reason)); } else setStatus(message(reason)); }
    finally { setPassword(""); setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true); setStatus("");
    try { await registerPasskey(api, profileId, prepared.current); setStatus(tr("passkeys.device", label)); reset(); refresh(); }
    catch (reason) { setStatus(message(reason)); reset(); }
    finally { setBusy(false); }
  };
  const revoke = async (key) => {
    setBusy(true); setStatus("");
    try { await api(`/api/auth/passkeys/${key.id}`, { method: "DELETE" }); setStatus(tr("passkeys.passkeyRevoked")); await refresh(); if (keys.length <= 1) rememberPasskey(profileId, false); }
    catch (reason) { setStatus(message(reason)); }
    finally { setBusy(false); }
  };
  const summary = !usable ? tr("passkeys.notAvailableHereOpenNoyau") : keys.length ? trCount(keys.length, "passkeys.passkeyOneGestureSignNo", "passkeys.passkeysOneGestureSignNo") : tr("passkeys.oneGestureSignAddingKey", label);
  return <>
    <article className="setting-select-row biometric-setting passkey-setting"><span className="setting-symbol"><AppIcon name="lock" /></span><div><strong>{capitalize(tr("passkeys.sign2", label))}</strong><small>{summary}</small>{status && <small role="status">{status}</small>}</div>
      {step === "ready" ? <button className="primary" type="button" disabled={busy} onClick={confirm}>{busy ? tr("passkeys.pleaseWait") : tr("passkeys.continue", label)}</button> : <button className="ghost" type="button" disabled={busy || !usable || step === "password"} onClick={() => prepare()}>{busy ? tr("passkeys.pleaseWait") : tr("passkeys.addDevice")}</button>}
    </article>
    {step === "password" && <article className="biometric-confirm"><form onSubmit={(event) => { event.preventDefault(); prepare(password); }}><label htmlFor="passkey-password">{tr("passkeys.confirmProfilesPassword")}</label><input id="passkey-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /><p className="muted">{tr("passkeys.passkeyStaysDeviceKeychainNoyau")}</p><button className="primary" disabled={busy}>{tr("common.confirm")}</button><button className="ghost" type="button" disabled={busy} onClick={reset}>{tr("common.cancel")}</button></form></article>}
    {keys.map((key) => <article key={key.id} className="passkey-row"><span className="setting-symbol"><AppIcon name="phone" /></span><div><strong>{key.name}</strong><small>{tr("passkeys.addedFeminine", new Date(key.createdAt).toLocaleDateString(LOCALE))}{key.lastUsedAt ? ` · ${tr("passkeys.used", new Date(key.lastUsedAt).toLocaleDateString(LOCALE))}` : ""}{key.backedUp ? ` · ${tr("passkeys.synced")}` : ""}</small></div><button className="ghost" type="button" disabled={busy} onClick={() => revoke(key)}>{tr("common.revoke")}</button></article>)}
  </>;
}

