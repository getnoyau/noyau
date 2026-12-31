// SPDX-License-Identifier: AGPL-3.0-only
import { authError, displayAddress } from "../auth-errors.js";
import { AvatarFace } from "../user-avatar.jsx";
import { useEffect, useRef, useState } from "react";
import { currentAppearance } from "../appearance.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Mark } from "../noyau-mark.jsx";
import { PasskeyLoginButton, PasskeyOffer, shouldOfferPasskey } from "../passkeys/passkey-ui.jsx";
import { rememberSessionToken } from "../session-token.js";
import { isNative, nativeServer } from "../native-mobile.js";
import { biometricStatus, enableBiometric } from "../native-biometric.js";
import { biometricSensor, describeBiometricError } from "../biometric-errors.js";
import { tr, trKey, currentLanguage, setLanguage } from "../i18n.js";
import { LANGUAGE_OPTIONS } from "./preferences.js";
import { PROFILE_KEY } from "./profile.js";
import { applyTheme } from "./theme.js";
import { api } from "./api.js";
import { UiIcon } from "./ui-icon.jsx";
import { getPasswordFeedback } from "./password-feedback.js";
import { DeviceWaiting, keepWaiting, readWaiting, resumeWaiting } from "./device-waiting.jsx";

// A silent server must not leave a sign-in screen waiting for ever.
const PROFILES_DEADLINE_MS = 10_000;
const SIGN_IN_DEADLINE_MS = 20_000;
const signInDeadline = () => AbortSignal.timeout(SIGN_IN_DEADLINE_MS);

// Access screens: session stored client-side, password field that can be revealed, #setup-code= fragment read only once.
function storeLogin(data) {
  try {
    if (data?.profile?.id) localStorage.setItem(PROFILE_KEY, data.profile.id);
    rememberSessionToken(data?.token, localStorage, isNative);
  } catch { /* The session cookie already carries the sign-in. */ }
}

function readSetupFragment() {
  try {
    const code = new URLSearchParams(location.hash.slice(1)).get("setup-code") || "";
    if (code) history.replaceState(history.state, "", `${location.pathname}${location.search}`);
    return code.trim();
  } catch { return ""; }
}

// Readable sign-in error (title + what to do); the address helps understand an unreachable server.
function loginError(reason, fallback) {
  return authError(reason, { tr, host: authServerHost(), online: navigator.onLine !== false, fallback });
}

export function authServerHost() {
  return displayAddress(isNative ? nativeServer() : location.host);
}

function AuthAlert({ error, id }) {
  if (!error) return null;
  const { title, detail } = typeof error === "string" ? { title: error } : error;
  return (
    <div className="nyauth-alert" role="alert" id={id}>
      <UiIcon name="alert" size={16} />
      <p><strong>{title}</strong>{detail && <span>{detail}</span>}</p>
    </div>
  );
}

function PasswordField({ id, value, onChange, autoComplete = "current-password", autoFocus = false, placeholder, invalid = false }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="nyauth-password">
      <input id={id} type={shown ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} autoFocus={autoFocus} placeholder={placeholder} spellCheck={false} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined} />
      <button type="button" className="nyauth-reveal" onClick={() => setShown(!shown)} aria-label={shown ? tr("app.hidePassword") : tr("app.showPassword")} aria-pressed={shown}>
        <UiIcon name={shown ? "eyeOff" : "eye"} size={16} />
      </button>
    </div>
  );
}

function PasswordStrength({ password }) {
  const feedback = getPasswordFeedback(password);
  if (!feedback) return null;
  return <div className="profile-pwd-strength"><div className={`profile-pwd-meter ${feedback.level}`}><span></span><span></span><span></span></div><span className={`profile-pwd-strength-label ${feedback.level}`}>{feedback.label}</span></div>;
}

// Actually visible height: a phone keyboard shrinks it without always resizing the page (iOS).
function useVisibleHeight() {
  const [height, setHeight] = useState(() => window.visualViewport?.height || 0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    const update = () => setHeight(view.height);
    view.addEventListener("resize", update);
    return () => view.removeEventListener("resize", update);
  }, []);
  return height;
}

function AuthShell({ children, wide = false, busy = false }) {
  const visible = useVisibleHeight();
  return (
    <main id="main-content" tabIndex={-1} className={`login-shell nyauth${visible && visible < 600 ? " nyauth-tight" : ""}`} aria-busy={busy || undefined} style={visible ? { "--nyauth-visible": `${Math.round(visible)}px` } : undefined}>
      <div className="nyauth-stage">
        <div className="nyauth-brand"><Mark /><span>{tr("common.noyau")}</span></div>
        <section className={`login-card nyauth-card${wide ? " wide" : ""}`}>{children}</section>
        <AuthFooter />
      </div>
    </main>
  );
}

const SOURCE_URL = "https://github.com/getnoyau/noyau";
// Link of the notice to the code of the served version (server-side NOYAU_SOURCE_URL), otherwise the official repository.
function useSourceUrl() {
  const [url, setUrl] = useState(SOURCE_URL);
  useEffect(() => { fetch("/version.json", { cache: "no-store" }).then((r) => r.json()).then((v) => { if (/^https?:\/\//.test(v?.sourceUrl || "")) setUrl(v.sourceUrl); }).catch(() => {}); }, []);
  return url;
}

// Footer of the access screens: target server, language and theme adjustable before signing in.
function AuthFooter() {
  const sourceUrl = useSourceUrl();
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== "light");
  const host = authServerHost();
  const toggleTheme = () => { const next = dark ? "light" : "noyau"; applyTheme(next, { ...currentAppearance(), mode: "theme" }); setDark(!dark); };
  return (
    <footer className="nyauth-footer">
      {host && <span className="nyauth-host" title={tr("app.noyauServer")}><UiIcon name={location.protocol === "https:" || isNative ? "lock" : "globe"} size={13} /><span>{host}</span></span>}
      {isNative && <button type="button" className="nyauth-footer-button" onClick={() => window.dispatchEvent(new Event("noyau:configure-native"))}>{tr("app.changeServer")}</button>}
      <span className="nyauth-footer-tools">
        <MenuSelect className="nyauth-lang" listClassName="nyauth-lang-list" value={currentLanguage()} onChange={setLanguage} label={tr("common.language")} icon={<UiIcon name="globe" size={14} />} trigger={currentLanguage().toUpperCase()} options={LANGUAGE_OPTIONS} />
        <button type="button" className="nyauth-footer-button icon" onClick={toggleTheme} aria-label={dark ? tr("app.switchLightTheme") : tr("app.switchDarkTheme")} title={dark ? tr("app.switchLightTheme") : tr("app.switchDarkTheme")}><UiIcon name={dark ? "sun" : "moon"} size={15} /></button>
      </span>
      {/* Notice required by the license (NOTICE, additional term 1): do not remove. */}
      <a className="nyauth-attribution" href={sourceUrl} target="_blank" rel="noopener noreferrer">{tr("common.poweredNoyau")}</a>
    </footer>
  );
}

function FirstRunSetup({ onLogin, initialCode = "" }) {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const mismatch = confirm && confirm !== password;
  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/setup", { method: "POST", signal: signInDeadline(), headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.trim(), name, email: email.trim() || undefined, password, remember: true }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("app.setupFailed")), { status: response.status, retryAfter: data.retryAfter, body: data });
      storeLogin(data);
      onLogin();
    } catch (reason) {
      setError(loginError(reason, tr("app.setupFailed")));
      setLoading(false);
    }
  }
  return (
    <AuthShell>
      <h1>{tr("app.createAdministratorAccount")}</h1>
      <p className="nyauth-lead">{tr("app.adminAccountLead")}</p>
      <form className="nyauth-form" onSubmit={submit}>
        <div className="nyauth-field">
          <label htmlFor="setup-code">{tr("app.setupCode")}</label>
          <input id="setup-code" value={code} onChange={(event) => setCode(event.target.value)} autoFocus={!initialCode} autoComplete="off" spellCheck={false} className="nyauth-mono" />
          {initialCode ? <small className="nyauth-ok">{tr("app.codeFilledInstaller")}</small> : <small title={tr("app.shownTerminalWhereNoyauStarted")}>{tr("app.setupCodeWhere")}</small>}
        </div>
        <div className="nyauth-row keep">
          <div className="nyauth-field">
            <label htmlFor="setup-name">{tr("common.name")}</label>
            <input id="setup-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" autoFocus={Boolean(initialCode)} maxLength={50} />
          </div>
          <div className="nyauth-field">
            <label htmlFor="setup-email">{tr("common.email")} <em>{tr("app.optional")}</em></label>
            <input id="setup-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          </div>
        </div>
        <div className="nyauth-field">
          <label htmlFor="setup-password">{tr("common.password")}</label>
          <PasswordField id="setup-password" value={password} onChange={setPassword} autoComplete="new-password" />
          <PasswordStrength password={password} />
        </div>
        <div className="nyauth-field">
          <label htmlFor="setup-confirm">{tr("app.confirmPassword")}</label>
          <PasswordField id="setup-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {mismatch && <small className="nyauth-error-inline">{tr("app.passwordsDoNotMatch")}</small>}
        </div>
        <AuthAlert error={error} />
        <button className="primary wide nyauth-submit" disabled={!code.trim() || !name.trim() || !password || password !== confirm || loading}>{loading ? tr("common.creating") : tr("app.createAccountSign")}</button>
      </form>
    </AuthShell>
  );
}

// Invite or reset link (?invite=CODE): the person picks their password and gets straight in.
function InvitationAccept({ code, sso, onLogin, onCancel }) {
  const [invite, setInvite] = useState(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const mismatch = confirm && confirm !== password;
  useEffect(() => {
    fetch(`/api/auth/invitation?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? setInvite(await response.json()) : setInvite({ invalid: true })))
      .catch(() => setInvite({ invalid: true }));
  }, [code]);
  const clearCode = () => { const params = new URLSearchParams(location.search); params.delete("invite"); const search = params.toString(); history.replaceState({}, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`); };
  const leave = () => { clearCode(); onCancel(); };
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/invitation", { method: "POST", signal: signInDeadline(), headers: { "content-type": "application/json" }, body: JSON.stringify({ code, password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("app.invitationCantUsed")), { status: response.status, retryAfter: data.retryAfter, body: data });
      storeLogin(data);
      clearCode();
      onLogin();
    } catch (reason) { setError(loginError(reason, tr("app.invitationCantUsed"))); setLoading(false); }
  }
  if (!invite) return <AuthShell><p className="nyauth-lead">{tr("app.checkingLink")}</p></AuthShell>;
  if (invite.invalid) return <AuthShell><h1>{tr("app.linkExpired")}</h1><p className="nyauth-lead">{tr("app.linkExpiredLead")}</p><button className="primary wide nyauth-submit" type="button" onClick={leave}>{tr("app.goSign")}</button></AuthShell>;
  const reset = invite.kind === "reset";
  return (
    <AuthShell>
      <h1>{reset ? tr("common.newPassword") : tr("app.welcome", invite.profile.name)}</h1>
      <p className="nyauth-lead">{reset ? tr("app.resetLead") : tr("app.inviteLead")}</p>
      <form className="nyauth-form" onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value={invite.profile.id} readOnly hidden />
        <div className="nyauth-field">
          <label htmlFor="invite-password">{reset ? tr("common.newPassword") : tr("common.password")}</label>
          <PasswordField id="invite-password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus />
          <PasswordStrength password={password} />
        </div>
        <div className="nyauth-field">
          <label htmlFor="invite-confirm">{tr("app.confirmPassword")}</label>
          <PasswordField id="invite-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {mismatch && <small className="nyauth-error-inline">{tr("app.passwordsDoNotMatch")}</small>}
        </div>
        <AuthAlert error={error} />
        <button className="primary wide nyauth-submit" disabled={!password || password !== confirm || loading}>{loading ? tr("common.enabling") : reset ? tr("app.saveSign") : tr("app.activateMyAccount")}</button>
      </form>
      {!reset && sso?.enabled && <a className="nyauth-sso" href={`/api/auth/oidc/start?invitation=${encodeURIComponent(code)}`}>{tr("app.continueWith", sso.providerName || "SSO")}</a>}
      <button type="button" className="nyauth-link nyauth-center" onClick={leave}>{tr("app.backSign")}</button>
    </AuthShell>
  );
}

function SignupForm({ mode, onLogin, onBack }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const mismatch = confirm && confirm !== password;
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/signup", { method: "POST", signal: signInDeadline(), headers: { "content-type": "application/json" }, body: JSON.stringify({ name, email: email.trim(), password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error ? tr(data.error) : tr("app.signUpFailed")), { status: response.status, retryAfter: data.retryAfter, body: data });
      if (data.pending) { setSent(true); setLoading(false); return; }
      storeLogin(data);
      onLogin();
    } catch (reason) { setError(loginError(reason, tr("app.signUpFailed"))); setLoading(false); }
  }
  if (sent) return <>
    <h1>{tr("app.requestSent")}</h1>
    <p className="nyauth-lead">{tr("app.administratorHasApproveAccountCan")}</p>
    <button type="button" className="primary wide nyauth-submit" onClick={onBack}>{tr("app.backSign")}</button>
  </>;
  return <>
    <h1>{tr("app.createAccount")}</h1>
    <p className="nyauth-lead">{mode === "approval" ? tr("app.signupApprovalLead") : tr("app.spacePrivateOtherAccountsOnly")}</p>
    <form className="nyauth-form" onSubmit={submit}>
      <div className="nyauth-field"><label htmlFor="signup-name">{tr("common.name")}</label><input id="signup-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={50} autoFocus /></div>
      <div className="nyauth-field"><label htmlFor="signup-email">{tr("common.email")}</label><input id="signup-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></div>
      <div className="nyauth-field"><label htmlFor="signup-password">{tr("common.password")}</label><PasswordField id="signup-password" value={password} onChange={setPassword} autoComplete="new-password" /><PasswordStrength password={password} /></div>
      <div className="nyauth-field"><label htmlFor="signup-confirm">{tr("app.confirmPassword")}</label><PasswordField id="signup-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />{mismatch && <small className="nyauth-error-inline">{tr("app.passwordsDoNotMatch")}</small>}</div>
      <AuthAlert error={error} />
      <button className="primary wide nyauth-submit" disabled={!name.trim() || !email.trim() || !password || password !== confirm || loading}>{loading ? tr("common.sending") : mode === "approval" ? tr("app.requestAccount") : tr("app.createMyAccount")}</button>
    </form>
    <p className="nyauth-foot">{tr("app.alreadyHaveAccount")} <button type="button" className="nyauth-link" onClick={onBack}>{tr("common.sign")}</button></p>
  </>;
}

// Why a password is asked: the session kept here was refused, or there is none for this computer yet.
const SIGN_IN_REASONS = { ended: trKey("app.sessionEndedSignAgain"), none: trKey("app.phoneNotSignedInYet") };

export function Login({ onLogin, onOffline, reason }) {
  const [setupCode] = useState(readSetupFragment);
  const [config, setConfig] = useState(null);
  const [inviteCode, setInviteCode] = useState(() => { try { return new URLSearchParams(location.search).get("invite") || ""; } catch { return ""; } });
  const [screen, setScreen] = useState("login");
  const [identifier, setIdentifier] = useState(() => { try { return new URLSearchParams(location.search).get("profile") || ""; } catch { return ""; } });
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // A phone app is expected to stay signed in after it is closed; a session-only cookie dies with the app.
  const [remember, setRemember] = useState(isNative);
  const [forgot, setForgot] = useState(false);
  const [others, setOthers] = useState(false);
  const [biometricOffer, setBiometricOffer] = useState(null);
  const [passkeyOffer, setPasskeyOffer] = useState(null);
  // Signing in from the Internet on a new device: another device must allow it.
  const [waiting, setWaiting] = useState(readWaiting);
  const passwordRef = useRef(null);

  const [configNonce, setConfigNonce] = useState(0);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oidcError = params.get("oidc_error");
    if (oidcError) {
      setError(oidcError);
      params.delete("oidc_error");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);
  useEffect(() => {
    const resumed = readWaiting() ? null : resumeWaiting();
    fetch("/api/auth/profiles", { cache: "no-store", signal: AbortSignal.timeout(PROFILES_DEADLINE_MS) })
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data) => { const found = await resumed; if (found) setWaiting(found); return data; })
      .then((data) => setConfig({ setupNeeded: data?.setupNeeded === true, picker: Boolean(data?.picker), signup: data?.signup || "closed", profiles: Array.isArray(data?.profiles) ? data.profiles : [], oidc: data?.oidc || { enabled: false, providerName: "SSO" } }))
      // Silent server: the form stays usable, with the status shown and a retry.
      .catch(() => setConfig({ setupNeeded: false, picker: false, signup: "closed", profiles: [], oidc: { enabled: false, providerName: "SSO" }, unreachable: true }));
  }, [configNonce]);

  async function finishLogin(res) {
    storeLogin(res);
    setWaiting(null);
    // Biometric unlock asks for the password again: not possible once the page was loaded anew while waiting.
    if (isNative && res?.profile?.id && token) {
      try {
        const status = await biometricStatus(res.profile.id);
        if (status.available && !status.enabled) { setBiometricOffer({ profileId: res.profile.id, label: status.label, kind: status.kind }); return; }
      } catch { /* Login remains usable if biometric hardware is unavailable. */ }
    }
    if (!isNative && res?.profile?.id && await shouldOfferPasskey(res.profile.id).catch(() => false)) { setPasskeyOffer(res.profile.id); return; }
    setToken(""); onLogin();
  }

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const master = screen === "master";
      const res = await api("/api/auth", { method: "POST", signal: signInDeadline(), body: JSON.stringify(master ? { password: token, remember } : { identifier: identifier.trim(), password: token, remember }) });
      if (res?.status === "approval") { keepWaiting(res); setWaiting(res); return; }
      await finishLogin(res);
    } catch (reason) {
      setError(loginError(reason));
    } finally {
      setLoading(false);
    }
  }

  const pick = (profile) => { setIdentifier(profile.id); setError(""); requestAnimationFrame(() => passwordRef.current?.querySelector("input")?.focus()); };

  if (inviteCode) return <InvitationAccept code={inviteCode} sso={config?.oidc} onLogin={onLogin} onCancel={() => setInviteCode("")} />;
  if (!config) return <AuthShell busy><p className="nyauth-lead nyauth-wait" role="status">{tr("app.connectingNoyau")}</p></AuthShell>;
  if (config.setupNeeded) return <FirstRunSetup onLogin={onLogin} initialCode={setupCode} />;
  if (passkeyOffer) return <PasskeyOffer profileId={passkeyOffer} api={api} Mark={<Mark />} Shell={AuthShell} onDone={() => { setToken(""); setPasskeyOffer(null); onLogin(); }} />;
  if (biometricOffer) return <AuthShell><h1>{tr("common.fasterSign")}</h1><p className="nyauth-lead">{tr("app.openProfilePhonePasswordWont", biometricSensor(biometricOffer).with)}</p>{error?.tone === "quiet" ? <p className="biometric-hint" role="status">{error.detail}</p> : <AuthAlert error={error?.tone ? { title: error.title || error.detail, detail: error.title ? error.detail : "" } : error} />}<button className="primary wide nyauth-submit" type="button" disabled={loading} onClick={async () => { setLoading(true); setError(""); try { await enableBiometric(biometricOffer.profileId, token); setToken(""); setBiometricOffer(null); onLogin(); } catch (reason) { setError(describeBiometricError(reason, { sensor: biometricSensor(biometricOffer), context: "enroll" })); } finally { setLoading(false); } }}>{loading ? tr("common.enabling") : tr("common.turn", biometricSensor(biometricOffer).name)}</button><button className="ghost wide" type="button" disabled={loading} onClick={() => { setToken(""); setBiometricOffer(null); onLogin(); }}>{tr("common.later")}</button></AuthShell>;
  if (waiting) return <DeviceWaiting key={waiting.request} waiting={waiting} api={api} Shell={AuthShell} onApproved={finishLogin} onPasskey={() => { setWaiting(null); setToken(""); onLogin(); }} onLeave={() => { setWaiting(null); setToken(""); }} />;
  if (screen === "signup") return <AuthShell><SignupForm mode={config.signup} onLogin={onLogin} onBack={() => { setScreen("login"); setError(""); }} /></AuthShell>;

  const master = screen === "master";
  const picked = config.picker ? config.profiles.find((profile) => profile.id === identifier) : null;
  const toggleMaster = () => { setScreen(master ? "login" : "master"); setToken(""); setError(""); setOthers(false); };
  return (
    <AuthShell>
      <h1>{master ? tr("common.recoveryKey") : tr("common.sign")}</h1>
      {master && <p className="nyauth-lead">{tr("app.recoveryKeyWhere")}</p>}
      {!master && SIGN_IN_REASONS[reason] && <p className="nyauth-lead">{tr(SIGN_IN_REASONS[reason])}</p>}
      {config.unreachable && !error && <div className="nyauth-banner" role="status"><AuthAlert error={loginError({ network: true })} /><button type="button" className="nyauth-link" onClick={() => { setConfig(null); setConfigNonce((value) => value + 1); }}>{tr("common.retry")}</button></div>}
      {!master && config.picker && config.profiles.length > 0 && (
        <div className="nyauth-picker" role="group" aria-label={tr("app.chooseProfile")}>
          {config.profiles.map((profile) => (
            <button type="button" key={profile.id} className={`nyauth-profile${profile.id === identifier ? " active" : ""}`} aria-pressed={profile.id === identifier} onClick={() => pick(profile)}>
              <span className="nyauth-avatar" aria-hidden="true"><AvatarFace url={profile.avatarUrl} name={profile.name} size={64} /></span>
              <span>{profile.name}</span>
            </button>
          ))}
        </div>
      )}
      <form className="nyauth-form" onSubmit={submit}>
        {!master && (
          <div className="nyauth-field">
            <label htmlFor="login-identifier">{tr("app.usernameEmail")}</label>
            <input id="login-identifier" value={picked ? picked.name : identifier} onChange={(event) => { setIdentifier(event.target.value); setError(""); }} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus={!identifier} aria-invalid={Boolean(error) || undefined} />
          </div>
        )}
        <div className="nyauth-field" ref={passwordRef}>
          <div className="nyauth-label-row">
            <label htmlFor="login-password">{master ? tr("common.recoveryKey") : tr("common.password")}</label>
            {!master && <button type="button" className="nyauth-link" onClick={() => setForgot(!forgot)} aria-expanded={forgot}>{tr("app.forgotPassword")}</button>}
          </div>
          <PasswordField id="login-password" value={token} onChange={(value) => { setToken(value); setError(""); }} autoFocus={master || Boolean(identifier)} invalid={Boolean(error)} />
          {forgot && !master && <p className="nyauth-note" role="note">{tr("app.askPersonWhoRunsNoyau")}</p>}
        </div>
        <label className="nyauth-check" title={remember ? tr("app.staySigned30DaysDevice") : tr("app.otherwiseSessionEndsAfter12")}>
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span>{tr("app.rememberMe")}</span>
        </label>
        <AuthAlert error={error} id="login-password-error" />
        <button className="primary wide nyauth-submit" disabled={!token || (!master && !identifier.trim()) || loading}>{loading ? tr("common.signing2") : tr("common.sign")}</button>
      </form>
      {master
        ? <button type="button" className="nyauth-link nyauth-center" onClick={toggleMaster}>{tr("app.backSign")}</button>
        : <div className="nyauth-others">
          <button type="button" className="nyauth-link muted nyauth-others-toggle" aria-expanded={others} aria-controls="nyauth-other-ways" onClick={() => setOthers(!others)}>{tr("app.otherWaysSignIn")}<UiIcon name="chevron" size={12} /></button>
          <div id="nyauth-other-ways" className="nyauth-others-list" hidden={!others}>
            <PasskeyLoginButton native={isNative} onDone={() => { setToken(""); onLogin(); }} />
            {config.oidc?.enabled && <a className="nyauth-sso" href="/api/auth/oidc/start">{tr("app.continueWith", config.oidc.providerName || "SSO")}</a>}
            {onOffline && <button className="nyauth-sso" type="button" onClick={onOffline}>{tr("common.continueOffline")}</button>}
            <button type="button" className="nyauth-sso" onClick={toggleMaster}>{tr("app.useRecoveryKey")}</button>
          </div>
        </div>}
      {!master && config.signup !== "closed" && <p className="nyauth-foot">{tr("app.noAccountYet")} <button type="button" className="nyauth-link" onClick={() => { setScreen("signup"); setError(""); }}>{config.signup === "approval" ? tr("app.requestAccount") : tr("app.createAccount")}</button></p>}
    </AuthShell>
  );
}
