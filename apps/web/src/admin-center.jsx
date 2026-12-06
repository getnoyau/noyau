// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { onCachedUpdate, peekCached } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import "./admin-center.css";
import { LOCALE, tr } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { Modal } from "./ui/modal.jsx";
import { compactRelativeTime } from "./shell/relative-time.js";
const PluginManager = React.lazy(() => import("./plugins/manager.jsx"));
import EnginesPanel from "./admin-engines.jsx";
import { friendlyError } from "./admin/friendly-error.js";
import OllamaPanel from "./admin-ollama.jsx";
import { AvatarFace } from "./user-avatar.jsx";
import { AppIcon } from "./app-icon.jsx";
import { auditPhrase, formatBytes, inviteLink, shareKindLabel, userStatus } from "./admin-format.js";

// Centre de contrôle admin : comptes, invitations, partages et journal. L'admin gouverne les accès, il ne lit pas le contenu.
const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("common.justNow"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") }) : "");
const roleOptions = () => [{ value: "user", label: tr("common.user") }, { value: "admin", label: tr("common.administrator") }];

export function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`ny-switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>;
}

// SEC-05: how members' agents reach the engines. Shared subscription is the default, like auto-switch, under a permanent warning.
export const SUBSCRIPTION_SHARE_WARNING = "Sharing your Claude, Codex or Antigravity subscription with other people may breach the terms of use of Anthropic and other providers, which reserve a subscription for its holder. Your credential files also remain readable from a member's sandbox: their agents and the programs they run can copy them. Turning it on is your sole responsibility; you can turn it off at any time.";
const accessOptions = (apiKeyReady) => [
  { value: "subscription", label: tr("admin.sharedSubscriptionRecommended") },
  { value: "apiKey", label: apiKeyReady ? tr("admin.consoleApiKey") : tr("admin.consoleApiKeyNotSet") },
  { value: "own", label: tr("admin.ownAccount") },
];
const accessName = (mode) => ({ apiKey: tr("admin.consoleApiKey"), subscription: tr("admin.sharedSubscription"), own: tr("admin.ownAccount") })[mode] || mode;
const accessHelp = (mode) => ({
  apiKey: tr("admin.claudeGoesThroughLocalRelay"),
  subscription: tr("admin.agentsUseSubscriptionsReadOnly"),
  own: tr("admin.nothingSharedEachMemberSigns"),
})[mode] || "";

export function SubscriptionShareWarning() {
  return <p className="nyadm-terms" role="note"><AppIcon name="alert" size={15} /><span>{tr(SUBSCRIPTION_SHARE_WARNING)}</span></p>;
}

function ApiKeyEditor({ status, busy, onSave, onClear }) {
  const [value, setValue] = useState("");
  const submit = (event) => { event.preventDefault(); if (value.trim()) onSave(value.trim()).then((ok) => { if (ok) setValue(""); }); };
  return <span className="nyadm-apikey">
    {status?.configured && <span className="nyadm-chip accent" title={tr("admin.onlyLast4CharactersShown")}>{tr("admin.key", status.hint)}</span>}
    <form className="nyadm-inline" onSubmit={submit}>
      <input type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder={status?.configured ? tr("admin.replaceKey") : "sk-ant-…"} aria-label={tr("admin.consoleApiKey")} autoComplete="off" spellCheck={false} />
      {value.trim() && <button className="nyadm-ghost" disabled={busy}>{tr("common.save")}</button>}
    </form>
    {status?.configured && <ConfirmButton label={tr("common.remove")} confirmLabel={tr("admin.removeKey2")} disabled={busy} onConfirm={onClear} />}
  </span>;
}

function CopyField({ value, label }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); } };
  return <div className="nyadm-copy"><code>{value}</code><button type="button" className="nyadm-ghost" onClick={copy} aria-label={label}>{done ? tr("common.copied") : tr("common.copy")}</button></div>;
}

const ENGINE_OPTIONS = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];

function LinkReveal({ user, invitation, onClose }) {
  const reset = invitation.kind === "reset";
  return <div className="nyadm-reveal" role="status">
    <p><b>{reset ? tr("admin.resetLink", user.name) : tr("admin.invitationLink2", user.name)}</b> {reset ? tr("admin.sendThroughTrustedChannelWorks") : tr("admin.sendOverTrustedChannelWorks")}</p>
    <CopyField value={inviteLink(window.location.origin, invitation.code)} label={reset ? tr("admin.copyResetLink") : tr("admin.copyInvitationLink")} />
    <div className="nyadm-actions"><button type="button" className="nyadm-ghost" onClick={onClose}>{tr("admin.iveCopiedLink")}</button></div>
  </div>;
}

function NewUserForm({ api, onCreated, onCancel }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("user");
  const [method, setMethod] = useState("invite");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const result = await api("/api/admin/users", { method: "POST", body: JSON.stringify({ name, email: email.trim() || null, role, password: method === "password" ? password : null }) });
      onCreated(result);
    } catch (failure) { setError(failure.message); setBusy(false); }
  };
  return <form className="nyadm-form" onSubmit={submit}>
    <div className="nyadm-form-grid three">
      <label className="nyadm-field">{tr("common.name")}<input value={name} onChange={(event) => setName(event.target.value)} maxLength={50} placeholder={tr("admin.kim")} required autoFocus /></label>
      <label className="nyadm-field">{tr("admin.emailOptional")}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="kim@exemple.test" autoComplete="off" /></label>
      <div className="nyadm-field"><span>{tr("admin.role")}</span><MenuSelect className="setting-select" value={role} onChange={setRole} label={tr("admin.role")} options={roleOptions()} /></div>
    </div>
    <fieldset className="nyadm-choice">
      <legend>{tr("admin.firstSign")}</legend>
      <label className={method === "invite" ? "active" : ""}><input type="radio" name="nyadm-method" checked={method === "invite"} onChange={() => setMethod("invite")} /><span><b>{tr("admin.invitationLink")}</b><small>{tr("admin.theyChooseTheirOwnPassword")}</small></span></label>
      <label className={method === "password" ? "active" : ""}><input type="radio" name="nyadm-method" checked={method === "password"} onChange={() => setMethod("password")} /><span><b>{tr("common.password")}</b><small>{tr("admin.setNowPass")}</small></span></label>
    </fieldset>
    {method === "password" && <label className="nyadm-field">{tr("common.password")}<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required /></label>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    <div className="nyadm-actions"><button type="button" className="nyadm-ghost" onClick={onCancel}>{tr("common.cancel")}</button><button className="nyadm-primary" disabled={busy || !name.trim()}>{method === "invite" ? tr("admin.createInvite") : tr("admin.createAccount")}</button></div>
  </form>;
}

// Bouton à deux temps : le premier clic arme, le second confirme ; quitter le bouton désarme.
function ConfirmButton({ label, confirmLabel, onConfirm, disabled, className = "nyadm-danger" }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" className={`${className}${armed ? " confirm" : ""}`} disabled={disabled} onBlur={() => setArmed(false)} onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); onConfirm(); }}>{armed ? confirmLabel : label}</button>;
}

function EmailEditor({ user, onSave, busy }) {
  const [value, setValue] = useState(user.email || "");
  useEffect(() => setValue(user.email || ""), [user.email]);
  const dirty = value.trim() !== (user.email || "");
  return <form className="nyadm-inline" onSubmit={(event) => { event.preventDefault(); if (dirty) onSave(value.trim() || null); }}>
    <input type="email" value={value} onChange={(event) => setValue(event.target.value)} placeholder={tr("admin.noAddress")} aria-label={tr("admin.sEmail", user.name)} autoComplete="off" />
    {dirty && <button className="nyadm-ghost" disabled={busy}>{tr("common.save")}</button>}
  </form>;
}

function LimitsEditor({ user, onSave, busy }) {
  const initial = user.limits || { engines: null, maxAgents: null };
  const [engines, setEngines] = useState(initial.engines);
  const [maxAgents, setMaxAgents] = useState(initial.maxAgents ?? "");
  useEffect(() => { setEngines(user.limits?.engines ?? null); setMaxAgents(user.limits?.maxAgents ?? ""); }, [user.limits]);
  const allowed = (engine) => !Array.isArray(engines) || engines.includes(engine);
  const toggle = (engine) => {
    const current = Array.isArray(engines) ? engines : ENGINE_OPTIONS.map(([id]) => id);
    const next = current.includes(engine) ? current.filter((id) => id !== engine) : [...current, engine];
    setEngines(next.length === ENGINE_OPTIONS.length ? null : next);
  };
  const cap = maxAgents === "" ? null : Math.max(0, Math.floor(Number(maxAgents)) || 0);
  const dirty = JSON.stringify(engines ?? null) !== JSON.stringify(initial.engines ?? null) || cap !== (initial.maxAgents ?? null);
  return <div className="nyadm-limits">
    <div className="nyadm-engines" role="group" aria-label={tr("admin.enginesAllowed", user.name)}>
      {ENGINE_OPTIONS.map(([id, label]) => <button key={id} type="button" className={`nyadm-toggle${allowed(id) ? " on" : ""}`} aria-pressed={allowed(id)} onClick={() => toggle(id)}>{label}</button>)}
    </div>
    <label className="nyadm-cap">{tr("admin.concurrentAgents")}<input type="number" min="0" max="999" inputMode="numeric" value={maxAgents} placeholder={tr("admin.noLimit")} onChange={(event) => setMaxAgents(event.target.value)} /></label>
    {dirty && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => onSave({ engines, maxAgents: cap })}>{tr("common.save")}</button>}
  </div>;
}

function limitsSummary(limits) {
  const parts = [];
  if (Array.isArray(limits?.engines)) parts.push(limits.engines.length ? limits.engines.map((id) => ENGINE_OPTIONS.find(([engine]) => engine === id)?.[1] || id).join(", ") : tr("admin.noAiEngine"));
  if (Number.isInteger(limits?.maxAgents)) parts.push(limits.maxAgents === 1 ? tr("admin.1AgentTime") : tr("admin.agentsTime", limits.maxAgents));
  return parts.length ? parts.join(" · ") : tr("admin.allEnginesNoAgentLimit");
}

// Droits sensibles : fermés par défaut pour un nouveau membre ; les comptes migrés restent « agents de confiance ».
const grantOptions = () => [
  { key: "agents", label: tr("common.agents"), hint: tr("admin.runAiAgentsTheirProjects") },
  { key: "fullAccess", label: tr("admin.fullAccess"), hint: tr("admin.agentsRunCommandsWithoutApproval"), needsAgents: true },
  { key: "terminal", label: tr("admin.machineTerminal"), hint: tr("admin.openShellServer"), needsAgents: true },
  { key: "agentTools", label: tr("admin.interAgentTools"), hint: tr("admin.theirAgentsCreateReadDrive"), needsAgents: true },
  { key: "vault", label: tr("common.vault"), hint: tr("admin.encryptedProjectSecrets") },
  { key: "chrome", label: tr("admin.chrome"), hint: tr("admin.machinesSharedBrowserSignedSessions"), needsAgents: true },
];

function GrantsEditor({ user, busy, onSave, sandbox = false }) {
  const grants = user.grants || {};
  return <div className="nyadm-grants">
    {grants.agents && (sandbox
      ? <p className="nyadm-note" role="note"><strong>{tr("admin.isolatedAgents")}</strong> {tr("admin.accountsAgentsRunSandboxThey")}</p>
      : <p className="nyadm-warn" role="note"><strong>{tr("admin.trustedAgents")}</strong> {tr("admin.withoutSandboxAccountsAgentsRun")}</p>)}
    <ul>{grantOptions().map((option) => {
      const off = option.needsAgents && !grants.agents;
      return <li key={option.key} className={off ? "off" : undefined}>
        <span><b>{option.label}</b><small>{off ? tr("admin.needsAgentsRightFirst") : option.hint}</small></span>
        <Switch checked={Boolean(grants[option.key]) && !off} disabled={busy || off} label={tr("admin.for2", option.label, user.name)} onChange={(on) => onSave({ [option.key]: on })} />
      </li>;
    })}</ul>
  </div>;
}

function UserRow({ user, self, api, onChanged, onLink, sandbox = false, access = null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const status = userStatus(user);
  const run = async (work) => {
    setBusy(true); setError("");
    try { await work(); await onChanged(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const url = (suffix = "") => `/api/admin/users/${encodeURIComponent(user.id)}${suffix}`;
  // Sans bwrap, le serveur refuse (409 sandbox-missing) d'ouvrir l'exécution à ce compte : on demande une confirmation explicite.
  const [unsafe, setUnsafe] = useState(null);
  const guarded = (call) => run(async () => {
    try { await call(false); } catch (failure) { if (failure.body?.code !== "sandbox-missing") throw failure; setUnsafe({ call }); }
  });
  const confirmUnsafe = () => { const { call } = unsafe; setUnsafe(null); return run(() => call(true)); };
  const patch = (changes) => { setUnsafe(null); return guarded((confirm) => api(url(), { method: "PATCH", body: JSON.stringify(confirm ? { ...changes, confirmUnsandboxed: true } : changes) })); };
  const invite = () => run(async () => { const { invitation } = await api(url("/invitation"), { method: "POST" }); onLink(user, invitation); });
  const resetLink = () => run(async () => { const { invitation } = await api(url("/reset-link"), { method: "POST" }); onLink(user, invitation); });
  const cancelInvite = () => run(() => api(url("/invitation"), { method: "DELETE" }));
  const approve = () => guarded((confirm) => api(url("/approve"), { method: "POST", body: JSON.stringify(confirm ? { confirmUnsandboxed: true } : {}) }));
  const signOut = () => run(() => api(url("/sign-out"), { method: "POST" }));
  const remove = () => run(() => api(url(), { method: "DELETE" }));
  const removePhoto = () => run(() => api(`/api/profiles/${encodeURIComponent(user.id)}/avatar`, { method: "DELETE" }));
  const locked = user.primary || self;
  const override = access?.memberAccessOverrides?.[user.id] || "";
  const setAccess = (mode) => run(() => api("/api/admin/settings", { method: "PUT", body: JSON.stringify({ memberAccessOverride: { profileId: user.id, mode: mode || null } }) }));
  const effectiveAccess = override || access?.memberAccess || "own";
  const seen = user.activity?.lastSeenAt ? tr("admin.seen", ago(user.activity.lastSeenAt)) : tr("admin.neverConnected");
  const usage = user.usage ? [user.usage.projects === 1 ? tr("admin.1Project") : tr("common.projects2", user.usage.projects), user.usage.agents === 1 ? tr("admin.1Agent") : tr("common.agents3", user.usage.agents), formatBytes(user.usage.disk?.total || 0, LOCALE, tr)] : [];
  const statusLabel = { disabled: tr("common.disabled"), pending: tr("common.review"), invited: tr("admin.invitationPending"), reset: tr("admin.resetPending"), "no-password": tr("admin.noPassword") }[status];
  const devices = user.sessions || 0;
  return <details className={`nyadm-user${user.disabled ? " disabled" : ""}${user.pending ? " pending" : ""}`} open={user.pending ? true : undefined}>
    <summary>
      <span className="nyadm-avatar" aria-hidden="true" style={user.appearance?.accent ? { "--nyadm-avatar": user.appearance.accent } : undefined}><AvatarFace url={user.avatarUrl} name={user.name} size={128} /></span>
      <span className="nyadm-user-main">
        <strong>{user.name}{self && <span className="nyadm-you">{tr("common.youInformal")}</span>}</strong>
        <small>{[user.email, seen, ...usage].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="nyadm-chips">
        {user.role === "admin" && <span className="nyadm-chip accent">{user.primary ? tr("common.primary") : tr("admin.admin")}</span>}
        {status !== "active" && <span className={`nyadm-chip ${status}`}>{statusLabel}</span>}
        {user.role !== "admin" && user.grants?.agents && !sandbox && <span className="nyadm-chip trusted" title={tr("admin.theirAgentsNotIsolatedRest")}>{tr("admin.trustedAgents")}</span>}
      </span>
      <span className="nyadm-chevron" aria-hidden="true" />
    </summary>
    <div className="nyadm-user-body">
      {user.pending && <article className="nyadm-approve"><div><strong>{tr("admin.signUpReview")}</strong><small>{tr("admin.requestedAccountUntilApproveSign", user.name, user.email ? ` (${user.email})` : "")}</small></div>
        <span className="nyadm-row-actions">
          <ConfirmButton label={tr("common.decline")} confirmLabel={tr("admin.declineDelete")} disabled={busy} onConfirm={remove} />
          <button type="button" className="nyadm-primary" disabled={busy} onClick={approve}>{tr("common.approve")}</button>
        </span>
      </article>}
      <article><div><strong>{tr("common.email")}</strong><small>{tr("admin.usedSignAdditionAccountName", user.id)}</small></div>
        <EmailEditor user={user} busy={busy} onSave={(email) => patch({ email })} />
      </article>
      <article><div><strong>{tr("admin.role")}</strong><small>{user.primary ? tr("admin.primaryProfileAlwaysStaysAdministrator") : self ? tr("admin.anotherAdministratorCanChangeRole") : tr("admin.administratorManagesAccountsInstanceSettings")}</small></div>
        {locked ? <span className="nyadm-chip accent">{user.role === "admin" ? tr("common.administrator") : tr("common.user")}</span> : <MenuSelect className="setting-select" value={user.role} onChange={(role) => patch({ role })} label={tr("admin.sRole", user.name)} options={roleOptions()} />}
      </article>
      <article><div><strong>{tr("admin.activeAccount")}</strong><small>{user.disabled ? tr("admin.disabledNoSignAccessData") : tr("admin.canSignSeeWhatShared")}</small></div>
        <Switch checked={!user.disabled} disabled={busy || locked} label={tr("admin.sAccountActive", user.name)} onChange={(on) => patch({ disabled: !on })} />
      </article>
      {!user.primary && !self && !user.pending && !user.hasPassword && <article><div><strong>{tr("common.invitation")}</strong><small>{user.invitation ? tr("admin.linkPendingExpires", new Date(user.invitation.expiresAt).toLocaleDateString(LOCALE, { day: "numeric", month: "long" })) : tr("admin.sendLinkSoTheyCan")}</small></div>
        <span className="nyadm-row-actions">
          {user.invitation && <button type="button" className="nyadm-ghost" disabled={busy} onClick={cancelInvite}>{tr("admin.cancelLink")}</button>}
          <button type="button" className="nyadm-ghost" disabled={busy || user.disabled} onClick={invite}>{user.invitation ? tr("admin.newLink") : tr("admin.createLink")}</button>
        </span>
      </article>}
      {!self && !user.pending && user.hasPassword && <article><div><strong>{tr("admin.forgottenPassword")}</strong><small>{user.invitation?.kind === "reset" ? tr("admin.resetLinkPendingValidUntil", new Date(user.invitation.expiresAt).toLocaleString(LOCALE, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })) : tr("admin.createsSingleUseLinkValid")}</small></div>
        <span className="nyadm-row-actions">
          {user.invitation?.kind === "reset" && <button type="button" className="nyadm-ghost" disabled={busy} onClick={cancelInvite}>{tr("admin.cancelLink")}</button>}
          <button type="button" className="nyadm-ghost" disabled={busy || user.disabled} onClick={resetLink}>{user.invitation?.kind === "reset" ? tr("admin.newLink") : tr("admin.createResetLink")}</button>
        </span>
      </article>}
      {!self && user.avatarUrl && <article><div><strong>{tr("common.profilePhoto")}</strong><small>{tr("admin.removeInappropriatePhotoInitialTakes")}</small></div>
        <ConfirmButton className="nyadm-ghost" label={tr("admin.removePhoto")} confirmLabel={tr("admin.confirmRemoval")} disabled={busy} onConfirm={removePhoto} />
      </article>}
      <article><div><strong>{tr("common.signedDevices")}</strong><small>{devices === 0 ? tr("admin.noOpenSession") : devices === 1 ? tr("admin.1OpenSession") : tr("admin.openSessions", devices)} {self ? tr("admin.currentSessionStaysOpen") : tr("admin.alsoClosesTerminalsTokensAlready")}</small></div>
        <ConfirmButton className="nyadm-ghost" label={self ? tr("admin.signOutMyOtherDevices") : tr("admin.signOutEverywhere")} confirmLabel={tr("common.confirmSignOut")} disabled={busy || (devices === 0 && !self)} onConfirm={signOut} />
      </article>
      <article className="nyadm-grants-row"><div><strong>{tr("common.accessRights")}</strong><small>{user.role === "admin" ? tr("admin.administratorHasEveryRight") : tr("admin.newAccountHasNoneThese")}</small></div>
        {user.role !== "admin" && <GrantsEditor user={user} busy={busy} sandbox={sandbox} onSave={(change) => patch({ grants: change })} />}
      </article>
      {user.role !== "admin" && access && <article><div><strong>{tr("admin.engineAccess")}</strong><small>{accessHelp(effectiveAccess)}</small></div>
        <MenuSelect className="setting-select" value={override} onChange={(mode) => mode !== override && setAccess(mode)} label={tr("admin.engineAccess2", user.name)} options={[{ value: "", label: tr("admin.instanceSetting", accessName(access.memberAccess)) }, ...accessOptions(access.apiKey?.configured)]} />
        {effectiveAccess === "subscription" && <SubscriptionShareWarning />}
      </article>}
      <article className="nyadm-limits-row"><div><strong>{tr("admin.enginesLimits")}</strong><small>{limitsSummary(user.limits)}</small></div>
        {user.role === "admin" ? <span className="nyadm-muted">{tr("admin.noLimitsAdministrator")}</span> : <LimitsEditor user={user} busy={busy} onSave={(limits) => patch({ limits })} />}
      </article>
      <article><div><strong>{tr("admin.diskSpace")}</strong><small>{user.usage ? tr("admin.profileProjectFilesTodo", formatBytes(user.usage.disk.profile, LOCALE, tr), formatBytes(user.usage.disk.files, LOCALE, tr), formatBytes(user.usage.disk.todo, LOCALE, tr)) : "—"}</small></div>
        <b className="nyadm-size">{formatBytes(user.usage?.disk?.total || 0, LOCALE, tr)}</b>
      </article>
      {!locked && !user.pending && <article><div><strong>{tr("admin.deleteAccount")}</strong><small>{tr("admin.removesProfileSessionsApiTokens")}</small></div>
        <ConfirmButton label={tr("common.delete")} confirmLabel={tr("admin.confirmDeleting", user.name)} disabled={busy} onConfirm={remove} />
      </article>}
      {unsafe && <Modal className="nyadm-unsafe" role="alertdialog" size="sm" tone="danger" icon="alert" title={tr("admin.enableWithoutIsolation")} onClose={() => setUnsafe(null)} dismissible={!busy}
        actions={[
          { key: "cancel", label: tr("common.cancel"), disabled: busy, onClick: () => setUnsafe(null) },
          { key: "confirm", label: tr("admin.enableWithoutIsolation"), variant: "danger", disabled: busy, onClick: confirmUnsafe },
        ]}>
        <p><strong>{tr("admin.noSandbox")}</strong> {tr("admin.withoutBwrapWouldActMachine", user.name)}</p>
      </Modal>}
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </div>
  </details>;
}

const signupOptions = () => [
  { value: "closed", label: tr("admin.closedInvitationOnly") },
  { value: "approval", label: tr("admin.adminApproval") },
  { value: "open", label: tr("admin.openEveryone") },
];

export function AccessPanel({ settings, api, onChanged }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (changes) => {
    setBusy(true); setError("");
    try { await api("/api/admin/settings", { method: "PUT", body: JSON.stringify(changes) }); await onChanged(); return true; } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  };
  const mode = settings.memberAccess || "subscription";
  return <section className="panel nyadm-card nyadm-access">
    <header className="nyadm-head"><div><strong>{tr("admin.signSignUps")}</strong><p>{tr("admin.whatSomeoneSeesWhenThey")}</p></div></header>
    <div className="nyadm-settings">
      <article><div><strong>{tr("admin.signUps")}</strong><small>{settings.signup === "open" ? tr("admin.anyoneWhoReachesAddressCan") : settings.signup === "approval" ? tr("admin.requestsShowUpHereNobody") : tr("admin.onlyPeopleInviteCanHave")}</small></div>
        <MenuSelect className="setting-select" value={settings.signup} onChange={(signup) => save({ signup })} label={tr("admin.signUps")} options={signupOptions()} />
      </article>
      <article><div><strong>{tr("admin.profilePickerSign")}</strong><small>{tr("admin.showsAccountNamesSignScreen")}</small></div>
        <Switch checked={Boolean(settings.picker)} disabled={busy} label={tr("admin.profilePickerSign")} onChange={(picker) => save({ picker })} />
      </article>
      <article className="nyadm-access-mode"><div><strong>{tr("admin.membersEngineAccess")}</strong><small>{accessHelp(mode)} {tr("admin.canChangedEachMemberTheir")}</small></div>
        <MenuSelect className="setting-select" value={mode} disabled={busy} onChange={(next) => next !== mode && save({ memberAccess: next })} label={tr("admin.membersEngineAccess")} options={accessOptions(settings.apiKey?.configured)} />
        <SubscriptionShareWarning />
      </article>
      <article className="nyadm-apikey-row"><div><strong>{tr("admin.consoleApiKey")}</strong><small>{tr("admin.keyCreatedConsoleAnthropicCom")}</small></div>
        <ApiKeyEditor status={settings.apiKey} busy={busy} onSave={(apiKey) => save({ apiKey })} onClear={() => save({ apiKey: null })} />
      </article>
    </div>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
  </section>;
}

export function SessionsPanel({ sessions, api, onChanged }) {
  const [error, setError] = useState("");
  const revoke = async (session) => {
    setError("");
    try { await api(`/api/admin/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" }); await onChanged(); } catch (failure) { setError(failure.message); }
  };
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("admin.activeSessions")}</strong><p>{tr("admin.everyOpenSignPerDevice")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {sessions.length === 0 ? <p className="nyadm-empty">{tr("admin.noOpenSession")}</p> : <ol className="nyadm-sessions">
      {sessions.map((session) => <li key={session.id}>
        <span className="nyadm-session-main">
          <strong>{session.name}<span className="nyadm-device">{session.device}</span></strong>
          <small>{[session.address, tr("common.active2", ago(session.lastSeenAt)), session.remember ? tr("common.remembered30Days") : tr("common.12Hours")].filter(Boolean).join(" · ")}</small>
        </span>
        {session.current ? <span className="nyadm-chip accent">{tr("admin.session")}</span> : <ConfirmButton className="nyadm-ghost" label={tr("common.close")} confirmLabel={tr("common.close2")} onConfirm={() => revoke(session)} />}
      </li>)}
    </ol>}
  </section>;
}

export function SharesPanel({ shares, shareableAgents = [], settings = null, users, api, onChanged }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [filter, setFilter] = useState("all");
  const [adding, setAdding] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [access, setAccess] = useState("read");
  const nameOf = (id) => (id === "*" ? tr("common.everyone") : users.find((user) => user.id === id)?.name || id);
  const members = users.filter((user) => !user.primary && !user.disabled && !user.pending);

  const revoke = async (share, userId) => {
    const key = `${share.key}|${userId}`;
    if (pending !== key) { setPending(key); return; }
    setPending(""); setError("");
    try { await api("/api/admin/shares", { method: "DELETE", body: JSON.stringify({ kind: share.kind, key: share.key, userId }) }); await onChanged(); } catch (failure) { setError(failure.message); }
  };

  const togglePaused = async (share) => {
    const id = `${share.kind}:${share.key}`;
    setBusyKey(id); setError("");
    try { await api("/api/admin/shares", { method: "PATCH", body: JSON.stringify({ kind: share.kind, key: share.key, paused: !share.paused }) }); await onChanged(); } catch (failure) { setError(failure.message); } finally { setBusyKey(""); }
  };

  const shareAgentNow = async (event) => {
    event.preventDefault();
    if (!agentId || !targetUserId) return;
    setBusyKey("add-agent"); setError("");
    try {
      await api("/api/admin/shares", { method: "POST", body: JSON.stringify({ kind: "agent", key: agentId, userId: targetUserId, access }) });
      setAdding(false); setAgentId(""); setTargetUserId(""); setAccess("read");
      await onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusyKey(""); }
  };

  const toggleMemberSubscription = async (memberId, enabled) => {
    setBusyKey(`sub:${memberId}`); setError("");
    try {
      const nextOverrides = { ...(settings?.memberAccessOverrides || {}), [memberId]: enabled ? "subscription" : "own" };
      await api("/api/admin/settings", { method: "PUT", body: JSON.stringify({ memberAccessOverrides: nextOverrides }) });
      await onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusyKey(""); }
  };

  const matchesFilter = (share) => {
    if (filter === "all") return true;
    if (filter === "projects") return share.kind === "project";
    if (filter === "agents") return share.kind === "agent";
    if (filter === "notes") return ["note", "notebook", "todo-folder", "files-folder"].includes(share.kind);
    return false;
  };
  const visibleShares = shares.filter(matchesFilter);
  const showSubscriptions = Boolean(settings && members.length > 0 && (filter === "all" || filter === "subscriptions"));

  return <section className="panel nyadm-card">
    <header className="nyadm-head">
      <div><strong>{tr("common.shares")}</strong><p>{tr("admin.whoSeesWhatWhoseRemoving")}</p></div>
      {shareableAgents.length > 0 && members.length > 0 && (
        <button type="button" className="nyadm-primary" onClick={() => setAdding((v) => !v)}>{adding ? tr("common.cancel") : tr("admin.shareAnAgent")}</button>
      )}
    </header>
    <div className="nyadm-share-filters" role="tablist" aria-label={tr("common.shares")}>
      {[
        ["all", tr("common.all")],
        ["projects", tr("common.projects")],
        ["agents", tr("common.agents")],
        ["subscriptions", tr("admin.subscriptions")],
        ["notes", tr("admin.notesAndFolders")],
      ].map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={filter === id} className={`nyadm-filter-pill${filter === id ? " is-active" : ""}`} onClick={() => setFilter(id)}>{label}</button>
      ))}
    </div>
    {adding && <form className="nyadm-share-form" onSubmit={shareAgentNow}>
      <select value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label={tr("common.agent")} required>
        <option value="">{tr("admin.chooseAgent")}</option>
        {shareableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.projectName ? `${agent.name} (${agent.projectName})` : agent.name}</option>)}
      </select>
      <select value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)} aria-label={tr("common.user")} required>
        <option value="">{tr("admin.chooseMember")}</option>
        {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
      </select>
      <select value={access} onChange={(e) => setAccess(e.target.value)} aria-label={tr("common.access")}>
        <option value="read">{tr("common.read")}</option>
        <option value="write">{tr("admin.write")}</option>
      </select>
      <button type="submit" className="nyadm-primary" disabled={busyKey === "add-agent" || !agentId || !targetUserId}>{tr("common.share")}</button>
    </form>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {filter !== "subscriptions" && (visibleShares.length === 0 ? <p className="nyadm-empty">{tr("admin.nothingSharedEveryoneSeesOnly")}</p> : <div className="nyadm-list nyadm-shares-scroll">
      {visibleShares.map((share) => {
        const shareId = `${share.kind}:${share.key}`;
        const active = !share.paused;
        return <article key={shareId} className={`nyadm-share${share.paused ? " is-paused" : ""}`}>
          <div className="nyadm-share-main">
            <strong>{share.label}</strong>
            <small>{shareKindLabel(share.kind, tr)} · {tr("admin.from", nameOf(share.ownerId))}{share.paused ? ` · ${tr("admin.paused")}` : ""}</small>
            {share.excluded?.length > 0 && <small className="nyadm-excluded" title={tr("admin.choseStopSeeingShare")}>{tr("admin.except", share.excluded.map(nameOf).join(", "))}</small>}
          </div>
          <div className="nyadm-share-controls">
            <span className="nyadm-people">
              {share.users.map((user) => {
                const armed = pending === `${share.key}|${user.id}`;
                return <span key={user.id} className={`nyadm-person${armed ? " armed" : ""}`}>
                  {nameOf(user.id)}<em>{user.access === "read" ? tr("common.read") : tr("admin.write")}</em>
                  <button type="button" onClick={() => revoke(share, user.id)} onBlur={() => setPending("")} aria-label={armed ? tr("common.confirmRemoving", nameOf(user.id)) : tr("common.remove3", nameOf(user.id), share.label)}>{armed ? tr("admin.remove") : "×"}</button>
                </span>;
              })}
            </span>
            <button type="button" role="switch" aria-checked={active} aria-label={active ? tr("admin.pauseShare", share.label) : tr("admin.resumeShare", share.label)} className={`ny-switch${active ? " is-on" : ""}`} disabled={busyKey === shareId} onClick={() => togglePaused(share)} />
          </div>
        </article>;
      })}
    </div>)}
    {showSubscriptions && <div className="nyadm-sub-shares">
      <div className="nyadm-sub-shares-head"><strong>{tr("admin.sharedSubscriptions")}</strong><small>{tr("admin.toggleSubscriptionAccessPerMember")}</small></div>
      <div className="nyadm-list">
        {members.map((member) => {
          const mode = settings.memberAccessOverrides?.[member.id] || settings.memberAccess || "subscription";
          const enabled = mode === "subscription";
          return <article key={member.id} className={`nyadm-share${enabled ? "" : " is-paused"}`}>
            <div className="nyadm-share-main">
              <strong>{member.name}</strong>
              <small>{enabled ? tr("admin.usesSharedSubscriptions") : tr("admin.ownAccountsOnly")}</small>
            </div>
            <button type="button" role="switch" aria-checked={enabled} aria-label={member.name} className={`ny-switch${enabled ? " is-on" : ""}`} disabled={busyKey === `sub:${member.id}`} onClick={() => toggleMemberSubscription(member.id, !enabled)} />
          </article>;
        })}
      </div>
    </div>}
  </section>;
}

export function AuditPanel({ entries, users }) {
  const nameOf = (id) => users.find((user) => user.id === id)?.name || id || "—";
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, 12);
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("admin.adminLog")}</strong><p>{tr("admin.everyActionAccountsSharesTimestamped")}</p></div></header>
    {entries.length === 0 ? <p className="nyadm-empty">{tr("admin.noActionsYet")}</p> : <ol className="nyadm-audit">
      {shown.map((entry, index) => <li key={`${entry.at}-${index}`}>
        <span>{auditPhrase(entry, nameOf, tr)}</span>
        <time dateTime={entry.at} title={new Date(entry.at).toLocaleString(LOCALE)}>{ago(entry.at)}</time>
      </li>)}
    </ol>}
    {entries.length > 12 && <button type="button" className="nyadm-ghost nyadm-more" onClick={() => setAll(!all)}>{all ? tr("common.collapse") : tr("common.showAll", entries.length)}</button>}
  </section>;
}

// Données partagées par la page Administration et l'ancien centre (tests) : comptes, partages, journal, sessions, réglages d'accès.
const ADMIN_PATHS = ["/api/admin/users", "/api/admin/shares", "/api/admin/audit?limit=200", "/api/admin/sessions", "/api/admin/settings"];
const adminDataOf = ([users, shares, audit, sessions, settings]) => ({ users: Array.isArray(users?.users) ? users.users : [], shares: Array.isArray(shares?.shares) ? shares.shares : [], shareableAgents: Array.isArray(shares?.shareableAgents) ? shares.shareableAgents : [], audit: Array.isArray(audit?.entries) ? audit.entries : [], sessions: Array.isArray(sessions?.sessions) ? sessions.sessions : [], settings: { picker: Boolean(settings?.picker), signup: settings?.signup || "closed", sandbox: settings?.sandbox === true, shareSubscriptions: settings?.shareSubscriptions !== false, memberAccess: settings?.memberAccess || (settings?.shareSubscriptions === false ? "own" : "subscription"), memberAccessOverrides: settings?.memberAccessOverrides && typeof settings.memberAccessOverrides === "object" ? settings.memberAccessOverrides : {}, apiKey: settings?.apiKey || { configured: false, hint: null } } });

export function useAdminData(api, onProfilesChanged) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setData(adminDataOf(await Promise.all(ADMIN_PATHS.map((path) => api(path)))));
      setError("");
    } catch (failure) { setError(failure.status === 403 ? tr("admin.administratorsOnly2") : friendlyError(failure, tr)); }
  }, [api]);
  useLayoutEffect(() => { const known = ADMIN_PATHS.map(peekCached); if (known.every((part) => part !== undefined)) setData(adminDataOf(known)); }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onCachedUpdate((path) => { if (ADMIN_PATHS.includes(path)) void load(); }), [load]);
  const changed = useCallback(async () => { await load(); await onProfilesChanged?.(); }, [load, onProfilesChanged]);
  return { data, error, load, changed };
}

export function AdminLoading({ error }) {
  return <section className="panel nyadm-card">{error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="list" count={4} />}</section>;
}

export function UsersPanel({ data, error, api, profileId, onChanged }) {
  const [creating, setCreating] = useState(false);
  const [revealed, setRevealed] = useState(null);
  const active = data.users.filter((user) => !user.disabled && !user.pending).length;
  const admins = data.users.filter((user) => user.role === "admin" && !user.disabled).length;
  const waiting = data.users.filter((user) => user.pending).length;
  const disk = data.users.reduce((sum, user) => sum + (user.usage?.disk?.total || 0), 0);
  const users = [...data.users].sort((a, b) => Number(Boolean(b.pending)) - Number(Boolean(a.pending)));
  return <section className="panel nyadm-card">
    <header className="nyadm-head">
      <div><strong>{tr("admin.users")}</strong><p>{tr("admin.activeAdminsDisk", active, data.users.length, admins, formatBytes(disk, LOCALE, tr))}{waiting > 0 && <span className="nyadm-waiting">{waiting === 1 ? tr("admin.1SignUpReview") : tr("admin.signUpsReview", waiting)}</span>}</p></div>
      {!creating && <button type="button" className="nyadm-primary" onClick={() => { setCreating(true); setRevealed(null); }}>{tr("admin.newUser")}</button>}
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data?.settings?.sandbox === false && <div className="nyadm-unisolated" role="alert">
      <strong>{tr("admin.multiUserModeNotIsolated")}</strong>
      <p>{tr("admin.bwrapBubblewrapMissingBlockedServer")}</p>
      <p>{tr("admin.isolateMembersInstallRestartNoyau")} <code>sudo apt install bubblewrap</code></p>
    </div>}
    {creating && <NewUserForm api={api} onCancel={() => setCreating(false)} onCreated={async ({ user, invitation }) => { setCreating(false); if (invitation) setRevealed({ user, invitation }); await onChanged(); }} />}
    {revealed && <LinkReveal user={revealed.user} invitation={revealed.invitation} onClose={() => setRevealed(null)} />}
    <div className="nyadm-list">
      {users.map((user) => <UserRow key={user.id} user={user} self={user.id === profileId} sandbox={data?.settings?.sandbox} access={data?.settings} api={api} onChanged={onChanged} onLink={(target, invitation) => setRevealed({ user: target, invitation })} />)}
    </div>
  </section>;
}

export default function AdminCenter({ api, profileId, onProfilesChanged }) {
  const { data, error, load, changed } = useAdminData(api, onProfilesChanged);
  if (!data) return <AdminLoading error={error} />;
  return <div className="nyadm">
    <UsersPanel data={data} error={error} api={api} profileId={profileId} onChanged={changed} />
    <AccessPanel settings={data.settings} api={api} onChanged={load} />
    <EnginesPanel api={api} />
    <OllamaPanel api={api} />
    <SessionsPanel sessions={data.sessions} api={api} onChanged={load} />
    <React.Suspense fallback={null}><PluginManager api={api} /></React.Suspense>
    <SharesPanel shares={data.shares} shareableAgents={data.shareableAgents} settings={data.settings} users={data.users} api={api} onChanged={load} />
    <AuditPanel entries={data.audit} users={data.users} />
  </div>;
}
