// SPDX-License-Identifier: AGPL-3.0-only
import { AppIcon } from "./app-icon.jsx";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { App } from "@capacitor/app";
import { isNative, nativeServer } from "./native-mobile.js";
import { biometricClient, biometricPasswordFallback, biometricPasswordLogin, biometricSensorStatus, biometricStatus, disableBiometric, enableBiometric } from "./native-biometric.js";
import { biometricSensor, biometricUnavailableReason, describeBiometricError } from "./biometric-errors.js";
import { tr, LOCALE } from "./i18n.js";
import { Mark } from "./noyau-mark.jsx";
import { PasskeySettings } from "./passkeys/passkey-ui.jsx";
import "./biometric.css";

const biometricRuntime = { isNative, nativeServer, client: biometricClient, sensor: biometricSensorStatus, passwordLogin: biometricPasswordLogin, passwordFallback: biometricPasswordFallback, app: App };
const BACKGROUND_GRACE_MS = 5 * 60 * 1000;
// Après un déverrouillage, les 401 des requêtes parties avant la nouvelle session ne doivent pas rouvrir Face ID.
const UNLOCK_QUIET_MS = 30 * 1000;

// Message sous le titre : simple rappel (annulation) ou alerte teintée, jamais le texte technique de l'erreur.
function BiometricNotice({ notice }) {
  if (!notice) return null;
  if (notice.tone === "quiet") return <p className="biometric-hint" role="status">{notice.detail}</p>;
  return (
    <div className="biometric-alert" data-tone={notice.tone} role="alert">
      <AppIcon name="alert" size={16} />
      <p>{notice.title && <strong>{notice.title}</strong>}<span>{notice.detail}</span></p>
    </div>
  );
}

export function BiometricBoundary({ children, runtime = biometricRuntime }) {
  const [childrenEpoch, setChildrenEpoch] = useState(0);
  const [gate, setGate] = useState(runtime.isNative ? "checking" : "open"); const [notice, setNotice] = useState(null); const [busy, setBusy] = useState(false);
  const [sensor, setSensor] = useState(() => biometricSensor("biometric")); const [confirmOff, setConfirmOff] = useState(false);
  const sensorRef = useRef(sensor); sensorRef.current = sensor;
  const working = useRef(false); const enabled = useRef(false); const profile = useRef(""); const unlocked = useRef(!runtime.isNative); const reauthAttempted = useRef(false); const lastUnlockAt = useRef(null); const backgroundAt = useRef(null); const hasOpened = useRef(!runtime.isNative);
  const [passwordMode, setPasswordMode] = useState(false);
  const [password, setPassword] = useState("");
  const passwordInput = useRef(null);
  const titleId = useId();
  useEffect(() => { if (passwordMode) passwordInput.current?.focus(); }, [passwordMode]);

  const openGate = useCallback(() => {
    const now = runtime.now?.() ?? Date.now();
    lastUnlockAt.current = now;
    try { sessionStorage.setItem("noyau:last-biometric-unlock", String(now)); } catch {}
    unlocked.current = true;
    setGate("open");
  }, [runtime]);
  const unlock = useCallback(async () => {
    const now = runtime.now?.() ?? Date.now();
    let storedSessionUnlock = 0;
    try { storedSessionUnlock = Number(sessionStorage.getItem("noyau:last-biometric-unlock") || "0"); } catch {}
    const lastTime = Math.max(lastUnlockAt.current || 0, storedSessionUnlock);
    if (unlocked.current || (lastTime > 0 && now >= lastTime && now - lastTime < UNLOCK_QUIET_MS)) {
      unlocked.current = true;
      setGate("open");
      return;
    }
    if (working.current) return; working.current = true; setBusy(true); setNotice(null); setConfirmOff(false); setPasswordMode(false); setPassword("");
    try {
      await runtime.client(profile.current).unlock();
      openGate();
    }
    catch (reason) { unlocked.current = false; setNotice(describeBiometricError(reason, { sensor: sensorRef.current })); setGate("locked"); }
    finally { working.current = false; setBusy(false); }
  }, [openGate, runtime]);
  useEffect(() => {
    if (!runtime.isNative) return;
    let disposed = false; let listener;
    const inspect = async (auto = false, attempt = 0) => {
      const now = runtime.now?.() ?? Date.now();
      let storedSessionUnlock = 0;
      try { storedSessionUnlock = Number(sessionStorage.getItem("noyau:last-biometric-unlock") || "0"); } catch {}
      const lastTime = Math.max(lastUnlockAt.current || 0, storedSessionUnlock);
      const recentlyUnlocked = lastTime > 0 && now >= lastTime && now - lastTime < UNLOCK_QUIET_MS;
      if (recentlyUnlocked || unlocked.current) {
        unlocked.current = true;
        if (!disposed) setGate("open");
        return;
      }
      const id = localStorage.getItem("noyau:profile") || ""; profile.current = id;
      if (!id || !runtime.nativeServer()) { enabled.current = false; unlocked.current = true; if (!disposed) setGate("open"); return; }
      try {
        // Metadata determines whether the app is locked even when OS biometry is
        // unavailable/changed. Availability never silently removes the lock.
        const [record, device] = await Promise.all([runtime.client(id).record(), Promise.resolve(runtime.sensor?.()).catch(() => null)]); enabled.current = Boolean(record);
        if (disposed || working.current || id !== localStorage.getItem("noyau:profile")) return;
        setSensor(biometricSensor({ kind: device?.kind || record?.kind, label: record?.label }));
        if (!record) { unlocked.current = true; setGate("open"); return; }
        if (auto && !unlocked.current) { setGate("locked"); await unlock(); }
      } catch {
        // Storage reads can fail right as the app comes back to the foreground: try once more before showing an error.
        if (attempt === 0 && !disposed) { await new Promise((resolve) => setTimeout(resolve, 800)); return inspect(auto, 1); }
        if (!disposed && !working.current && id === localStorage.getItem("noyau:profile")) { enabled.current = true; setGate("locked"); setNotice(describeBiometricError("VAULT")); }
      }
    };
    inspect(true);
    runtime.app.addListener("appStateChange", ({ isActive }) => {
      if (working.current) return; // The system biometric dialog is not an app exit.
      const now = runtime.now?.() ?? Date.now();
      if (!isActive && enabled.current && unlocked.current) { if (backgroundAt.current === null) backgroundAt.current = now; setGate("covered"); return; }
      if (isActive && backgroundAt.current !== null) {
        const elapsed = now - backgroundAt.current; backgroundAt.current = null;
        if (elapsed >= 0 && elapsed < BACKGROUND_GRACE_MS && unlocked.current) {
          lastUnlockAt.current = now;
          try { sessionStorage.setItem("noyau:last-biometric-unlock", String(now)); } catch {}
          setGate("open");
          return;
        }
        reauthAttempted.current = false; unlocked.current = false; setGate("locked"); inspect(true); return;
      }
    }).then((handle) => { listener = handle; if (disposed) handle.remove(); });
    const changed = () => { if (!working.current) inspect(false); }; window.addEventListener("noyau:biometric-changed", changed);
    const reauthenticate = () => {
      const now = runtime.now?.() ?? Date.now();
      let storedSessionUnlock = 0;
      try { storedSessionUnlock = Number(sessionStorage.getItem("noyau:last-biometric-unlock") || "0"); } catch {}
      const lastTime = Math.max(lastUnlockAt.current || 0, storedSessionUnlock);
      const recentlyUnlocked = lastTime > 0 && now >= lastTime && now - lastTime < UNLOCK_QUIET_MS;
      if (enabled.current && unlocked.current && !working.current && !recentlyUnlocked && backgroundAt.current === null && !reauthAttempted.current) {
        reauthAttempted.current = true;
        unlocked.current = false;
        setGate("locked");
        unlock();
      }
    }; window.addEventListener("noyau:biometric-reauth", reauthenticate);
    return () => { disposed = true; listener?.remove(); window.removeEventListener("noyau:biometric-changed", changed); window.removeEventListener("noyau:biometric-reauth", reauthenticate); };
  }, [unlock, runtime]);
  const submitPassword = async (event) => {
    event.preventDefault();
    if (working.current || !password) return;
    working.current = true; setBusy(true); setNotice(null);
    try {
      await runtime.passwordLogin(profile.current, password);
      setPasswordMode(false);
      setChildrenEpoch((value) => value + 1);
      openGate();
    } catch (reason) {
      setNotice(describeBiometricError(reason, { sensor, context: "password" }));
    } finally { working.current = false; setBusy(false); setPassword(""); }
  };
  const disableUnlock = async () => {
    working.current = true; setBusy(true);
    try {
      await runtime.passwordFallback();
      enabled.current = false;
      unlocked.current = true; setNotice(null); setConfirmOff(false); setChildrenEpoch((value) => value + 1); setGate("open");
    } catch (reason) { setNotice(describeBiometricError(reason, { sensor })); }
    finally { working.current = false; setBusy(false); }
  };
  const choosePassword = () => { setNotice(null); setPasswordMode(true); };
  if (gate === "open") hasOpened.current = true;
  const checking = gate === "checking";
  const relogin = notice?.action === "relogin";
  const glyphState = busy || checking ? "busy" : notice && notice.tone !== "quiet" ? notice.tone : "idle";
  const locked = gate !== "open" && gate !== "covered" && (
    <main className="login-shell nyauth biometric-lock biometric-overlay">
      <div className="nyauth-stage">
        <div className="nyauth-brand"><Mark /><span>{tr("common.noyau")}</span></div>
        <section className="login-card nyauth-card biometric-unlock" data-state={glyphState} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy || checking || undefined}>
          <div className="biometric-hero">
            <div className="biometric-orbit" data-state={glyphState}>
              <svg className="biometric-orbit-art" viewBox="0 0 200 200" aria-hidden="true"><circle className="biometric-orbit-track" cx="100" cy="100" r="78" /><g className="biometric-orbit-arcs"><path d="M100 22a78 78 0 0 1 67.5 117" /><path d="M100 178a78 78 0 0 1-67.5-117" /></g></svg>
              <span className="biometric-glyph" data-state={glyphState}><AppIcon name={relogin ? "lock" : sensor.icon} size={36} /></span>
            </div>
            <h1 id={titleId}>{tr("native.noyauLocked")}</h1>
            <p className="nyauth-lead">{checking ? tr("native.checkingSecureConnection") : passwordMode ? tr("native.enterProfilePassword") : relogin ? tr("native.unlockingPhoneNeedsSetUp") : tr("native.confirmPickUpWhereLeft", sensor.with)}</p>
            <BiometricNotice notice={notice} />
          </div>
          <div className="biometric-dock">
          {confirmOff ? (
            <div className="biometric-confirm-off" role="group" aria-label={tr("native.turnOffPhone")}>
              <p><strong>{tr("native.turnOffUnlockingPhone")}</strong><span>{tr("native.phonesAccessWillRevokedYoullSign")}</span></p>
              <div className="biometric-actions">
                <button type="button" className="biometric-danger" disabled={busy} onClick={disableUnlock}>{busy ? tr("native.turningOff") : tr("common.disable")}</button>
                <button type="button" className="biometric-secondary" disabled={busy} onClick={() => setConfirmOff(false)}>{tr("common.cancel")}</button>
              </div>
            </div>
          ) : passwordMode ? (
            <form className="biometric-actions biometric-password" onSubmit={submitPassword}>
              <input ref={passwordInput} type="password" autoComplete="current-password" aria-label={tr("common.password")} placeholder={tr("common.password")} required disabled={busy} value={password} onChange={(event) => setPassword(event.target.value)} />
              <button type="submit" className="biometric-primary" disabled={busy || !password}>{busy ? tr("common.verifying") : tr("native.useMyPassword")}</button>
              <button type="button" className="biometric-secondary" disabled={busy} onClick={unlock}><AppIcon name={sensor.icon} size={18} /><span>{tr("native.retryBiometric", sensor.with)}</span></button>
            </form>
          ) : (
            <div className="biometric-actions">
              {!relogin && <button type="button" className="biometric-primary" disabled={busy || checking} onClick={unlock}><AppIcon name={sensor.icon} size={18} /><span>{busy ? tr("common.verifying") : notice ? tr("native.retryBiometric", sensor.with) : sensor.unlock}</span></button>}
              <button type="button" className={relogin ? "biometric-primary" : "biometric-secondary"} disabled={busy || checking} onClick={choosePassword}>{tr("native.useMyPassword")}</button>
            </div>
          )}
          <footer className="biometric-foot">
            <span><AppIcon name="lock" size={12} />{tr("native.biometricDataNeverLeavesPhone")}</span>
            {!confirmOff && !passwordMode && !relogin && <button type="button" className="biometric-link" disabled={busy || checking} onClick={() => setConfirmOff(true)}>{tr("native.turnOffPhone")}</button>}
          </footer>
          </div>
        </section>
      </div>
    </main>
  );
  // Covered or locked, the app stays laid out under an opaque layer: display:none would make WebKit rebuild it and
  // decode every image again on return, so logos would blink each time the app comes back to the foreground.
  const shut = gate !== "open";
  return <>{hasOpened.current && <div key={childrenEpoch} className="biometric-content" inert={shut} aria-hidden={shut || undefined}>{children}</div>}{gate === "covered" ? <main className="login-shell nyauth biometric-cover biometric-overlay" aria-label={tr("native.noyauLocked2")}><Mark /></main> : locked}</>;
}

const settingsRuntime = { isNative, status: biometricStatus, enable: enableBiometric, disable: disableBiometric, signOut: biometricPasswordFallback, reload: () => location.reload() };
const platformName = (platform) => platform === "ios" ? "iPhone" : platform === "android" ? "Android" : platform;

export function BiometricSettings({ profileId, api, runtime = settingsRuntime }) {
  const [status, setStatus] = useState(null); const [password, setPassword] = useState(""); const [step, setStep] = useState(""); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(null); const [devices, setDevices] = useState([]);
  const passwordId = useId();
  const refresh = useCallback(() => { runtime.status(profileId).then(setStatus).catch(() => setStatus({ native: runtime.isNative, available: false, kind: "biometric", reason: "UNAVAILABLE" })); api("/api/auth/biometric/devices").then((result) => setDevices(result.devices || [])).catch(() => {}); }, [profileId, api, runtime]);
  useEffect(refresh, [refresh]);
  if (!runtime.isNative) return <PasskeySettings profileId={profileId} api={api} />;
  const sensor = biometricSensor(status || "biometric");
  const enabled = Boolean(status?.enabled);
  const summary = !status ? tr("native.checkingSensor") : enabled ? tr("native.phoneAskedWhenOpeningAfter") : status.available ? tr("native.openNoyauWithoutRetypingPassword") : biometricUnavailableReason(status);
  const turnOff = async () => {
    setBusy(true); setNotice(null);
    try { const result = await runtime.disable(profileId); if (!result.revoked) setNotice({ tone: "warning", title: tr("native.turnedOffPhone"), detail: tr("native.serverWasUnreachableAlsoRevoke") }); await runtime.signOut(); runtime.reload(); }
    catch (reason) { setNotice(describeBiometricError(reason, { sensor, context: "enroll" })); setBusy(false); }
  };
  return <>
    <article className="setting-select-row biometric-setting">
      <span className="setting-symbol"><AppIcon name={sensor.icon} /></span>
      <div><strong>{sensor.unlock}</strong><small>{summary}</small></div>
      <button type="button" role="switch" className={`ny-switch${enabled ? " on" : ""}`} aria-checked={enabled} aria-label={sensor.unlock} disabled={busy || !status || (!enabled && !status.available)} onClick={() => { setNotice(null); setPassword(""); setStep(enabled ? "disable" : "enable"); }} />
    </article>
    {step === "enable" && <article className="biometric-panel">
      <form onSubmit={async (event) => { event.preventDefault(); setBusy(true); setNotice(null); try { await runtime.enable(profileId, password); setStep(""); setNotice({ tone: "success", detail: tr("native.willAskedNextTimeOpen", sensor.name) }); refresh(); } catch (reason) { setNotice(describeBiometricError(reason, { sensor, context: "enroll" })); } finally { setPassword(""); setBusy(false); } }}>
        <label htmlFor={passwordId}>{tr("native.accountsPassword")}</label>
        <input id={passwordId} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required autoFocus />
        <small>{tr("native.usedOnceNotStoredPhones")}</small>
        <div className="biometric-panel-actions">
          <button type="button" className="ghost" disabled={busy} onClick={() => { setStep(""); setPassword(""); setNotice(null); }}>{tr("common.cancel")}</button>
          <button type="submit" className="primary" disabled={busy || !password}>{busy ? tr("common.enabling") : tr("native.confirmTurn")}</button>
        </div>
      </form>
    </article>}
    {step === "disable" && <article className="biometric-panel">
      <p><strong>{tr("native.turnOffUnlockingPhone")}</strong><small>{tr("native.phonesAccessWillRevokedYoull")}</small></p>
      <div className="biometric-panel-actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => setStep("")}>{tr("common.cancel")}</button>
        <button type="button" className="danger-action" disabled={busy} onClick={turnOff}>{busy ? tr("native.turningOff") : tr("common.disable")}</button>
      </div>
    </article>}
    {notice && <article className="biometric-panel biometric-notice-row">{notice.tone === "success" ? <p className="biometric-success" role="status"><AppIcon name="check" size={16} /><span>{notice.detail}</span></p> : <BiometricNotice notice={notice} />}</article>}
    {devices.map((device) => {
      const current = status?.record?.id === device.id;
      return <article key={device.id} className="biometric-device"><span className="setting-symbol"><AppIcon name="phone" /></span><div><strong>{device.name}{current && <em className="setting-ok">{tr("native.phone")}</em>}</strong><small>{tr("native.expires", platformName(device.platform), new Date(device.expiresAt).toLocaleDateString(LOCALE))}</small></div><button type="button" className="ghost" disabled={busy} onClick={async () => { if (current) { setNotice(null); setStep("disable"); return; } setBusy(true); try { await api(`/api/auth/biometric/devices/${device.id}`, { method: "DELETE" }); setNotice({ tone: "success", detail: tr("native.deviceRevoked") }); refresh(); } catch (reason) { setNotice(describeBiometricError(reason, { sensor, context: "enroll" })); } finally { setBusy(false); } }}>{tr("common.revoke")}</button></article>;
    })}
  </>;
}
