// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { onCachedUpdate, peekCached } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import "./admin-center.css";
import { LOCALE, tr } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { Modal } from "./ui/modal.jsx";
import { compactRelativeTime } from "./shell/relative-time.js";
const PluginManager = React.lazy(() => import("./plugin-manager.jsx"));
import EnginesPanel from "./admin-engines.jsx";
import { friendlyError } from "./admin/friendly-error.js";
import OllamaPanel from "./admin-ollama.jsx";
import { AvatarFace } from "./user-avatar.jsx";
import { AppIcon } from "./app-icon.jsx";
import { auditPhrase, formatBytes, inviteLink, shareKindLabel, userStatus } from "./admin-format.js";

// Centre de contrôle admin : comptes, invitations, partages et journal. L'admin gouverne les accès, il ne lit pas le contenu.
const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("à l'instant"), minute: tr("min"), hour: tr("h"), day: tr("j") }) : "");
const roleOptions = () => [{ value: "user", label: tr("Utilisateur") }, { value: "admin", label: tr("Administrateur") }];

export function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`ny-switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>;
}

// SEC-05: how members' agents reach the engines. The Console key mode keeps every owner credential out of their sandbox.
export const SUBSCRIPTION_SHARE_WARNING = "Partager ton abonnement Claude, Codex ou Antigravity avec d'autres personnes peut enfreindre les conditions d'utilisation d'Anthropic et des autres fournisseurs, qui réservent un abonnement à son titulaire. De plus, tes fichiers d'identifiants restent lisibles depuis la sandbox d'un membre : ses agents et les programmes qu'ils lancent peuvent les copier. L'activer relève de ta seule responsabilité ; tu peux le désactiver à tout moment.";
const accessOptions = (apiKeyReady) => [
  { value: "apiKey", label: apiKeyReady ? tr("Clé API Console (recommandé)") : tr("Clé API Console (à configurer)") },
  { value: "subscription", label: tr("Abonnement partagé") },
  { value: "own", label: tr("Compte propre") },
];
const accessName = (mode) => ({ apiKey: tr("Clé API Console"), subscription: tr("Abonnement partagé"), own: tr("Compte propre") })[mode] || mode;
const accessHelp = (mode) => ({
  apiKey: tr("Claude passe par un relais local qui ajoute la clé API de l'instance : la clé et tes abonnements restent hors de la sandbox, et l'accès est retiré dès que l'agent s'arrête. Recommandé, sans risque pour tes comptes. Codex et Antigravity : compte propre."),
  subscription: tr("Les agents utilisent tes abonnements, en lecture seule. Redémarre leurs agents pour appliquer un changement ; les identifiants déjà copiés restent utilisables."),
  own: tr("Rien n'est partagé : chaque membre se connecte avec ses propres comptes dans ses agents."),
})[mode] || "";

export function SubscriptionShareWarning() {
  return <p className="nyadm-terms" role="note"><AppIcon name="alert" size={15} /><span>{tr(SUBSCRIPTION_SHARE_WARNING)}</span></p>;
}

// Sharing the subscription is opt-in: it never switches on without the warning being acknowledged.
function useAccessChoice(apply) {
  const [pending, setPending] = useState(null);
  const choose = (mode, current) => { if (mode === current) return; if (mode === "subscription") setPending(mode); else apply(mode); };
  const dialog = pending && <Modal className="nyadm-share-confirm" role="alertdialog" size="sm" tone="danger" icon="alert" title={tr("Partager ton abonnement")} onClose={() => setPending(null)}
    actions={[
      { key: "cancel", label: tr("Annuler"), onClick: () => setPending(null) },
      { key: "confirm", label: tr("Partager quand même"), variant: "danger", onClick: () => { setPending(null); apply("subscription"); } },
    ]}>
    <p>{tr(SUBSCRIPTION_SHARE_WARNING)}</p>
  </Modal>;
  return { choose, dialog };
}

function ApiKeyEditor({ status, busy, onSave, onClear }) {
  const [value, setValue] = useState("");
  const submit = (event) => { event.preventDefault(); if (value.trim()) onSave(value.trim()).then((ok) => { if (ok) setValue(""); }); };
  return <span className="nyadm-apikey">
    {status?.configured && <span className="nyadm-chip accent" title={tr("Seuls les 4 derniers caractères sont affichés.")}>{tr("Clé …{0}", status.hint)}</span>}
    <form className="nyadm-inline" onSubmit={submit}>
      <input type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder={status?.configured ? tr("Remplacer la clé") : "sk-ant-…"} aria-label={tr("Clé API Console")} autoComplete="off" spellCheck={false} />
      {value.trim() && <button className="nyadm-ghost" disabled={busy}>{tr("Enregistrer")}</button>}
    </form>
    {status?.configured && <ConfirmButton label={tr("Retirer")} confirmLabel={tr("Retirer la clé ?")} disabled={busy} onConfirm={onClear} />}
  </span>;
}

function CopyField({ value, label }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); } };
  return <div className="nyadm-copy"><code>{value}</code><button type="button" className="nyadm-ghost" onClick={copy} aria-label={label}>{done ? tr("Copié") : tr("Copier")}</button></div>;
}

const ENGINE_OPTIONS = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];

function LinkReveal({ user, invitation, onClose }) {
  const reset = invitation.kind === "reset";
  return <div className="nyadm-reveal" role="status">
    <p><b>{reset ? tr("Lien de réinitialisation pour {0}", user.name) : tr("Lien d'invitation pour {0}", user.name)}</b> {reset ? tr("Envoie-le par un canal de confiance. Il sert une seule fois, expire dans 24 heures et ne sera plus affiché. Tu ne verras jamais le mot de passe choisi.") : tr("Envoie-le par un canal de confiance. Il sert une seule fois, expire dans 7 jours et ne sera plus affiché.")}</p>
    <CopyField value={inviteLink(window.location.origin, invitation.code)} label={reset ? tr("Copier le lien de réinitialisation") : tr("Copier le lien d'invitation")} />
    <div className="nyadm-actions"><button type="button" className="nyadm-ghost" onClick={onClose}>{tr("J'ai copié le lien")}</button></div>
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
      <label className="nyadm-field">{tr("Nom")}<input value={name} onChange={(event) => setName(event.target.value)} maxLength={50} placeholder={tr("Kim")} required autoFocus /></label>
      <label className="nyadm-field">{tr("E-mail (facultatif)")}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="kim@exemple.test" autoComplete="off" /></label>
      <div className="nyadm-field"><span>{tr("Rôle")}</span><MenuSelect className="setting-select" value={role} onChange={setRole} label={tr("Rôle")} options={roleOptions()} /></div>
    </div>
    <fieldset className="nyadm-choice">
      <legend>{tr("Première connexion")}</legend>
      <label className={method === "invite" ? "active" : ""}><input type="radio" name="nyadm-method" checked={method === "invite"} onChange={() => setMethod("invite")} /><span><b>{tr("Lien d'invitation")}</b><small>{tr("La personne choisit elle-même son mot de passe.")}</small></span></label>
      <label className={method === "password" ? "active" : ""}><input type="radio" name="nyadm-method" checked={method === "password"} onChange={() => setMethod("password")} /><span><b>{tr("Mot de passe")}</b><small>{tr("Tu le fixes maintenant et tu le lui transmets.")}</small></span></label>
    </fieldset>
    {method === "password" && <label className="nyadm-field">{tr("Mot de passe")}<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required /></label>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    <div className="nyadm-actions"><button type="button" className="nyadm-ghost" onClick={onCancel}>{tr("Annuler")}</button><button className="nyadm-primary" disabled={busy || !name.trim()}>{method === "invite" ? tr("Créer et inviter") : tr("Créer le compte")}</button></div>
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
    <input type="email" value={value} onChange={(event) => setValue(event.target.value)} placeholder={tr("Aucune adresse")} aria-label={tr("E-mail de {0}", user.name)} autoComplete="off" />
    {dirty && <button className="nyadm-ghost" disabled={busy}>{tr("Enregistrer")}</button>}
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
    <div className="nyadm-engines" role="group" aria-label={tr("Moteurs autorisés pour {0}", user.name)}>
      {ENGINE_OPTIONS.map(([id, label]) => <button key={id} type="button" className={`nyadm-toggle${allowed(id) ? " on" : ""}`} aria-pressed={allowed(id)} onClick={() => toggle(id)}>{label}</button>)}
    </div>
    <label className="nyadm-cap">{tr("Agents simultanés")}<input type="number" min="0" max="999" inputMode="numeric" value={maxAgents} placeholder={tr("Sans limite")} onChange={(event) => setMaxAgents(event.target.value)} /></label>
    {dirty && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => onSave({ engines, maxAgents: cap })}>{tr("Enregistrer")}</button>}
  </div>;
}

function limitsSummary(limits) {
  const parts = [];
  if (Array.isArray(limits?.engines)) parts.push(limits.engines.length ? limits.engines.map((id) => ENGINE_OPTIONS.find(([engine]) => engine === id)?.[1] || id).join(", ") : tr("aucun moteur IA"));
  if (Number.isInteger(limits?.maxAgents)) parts.push(limits.maxAgents === 1 ? tr("1 agent à la fois") : tr("{0} agents à la fois", limits.maxAgents));
  return parts.length ? parts.join(" · ") : tr("Tous les moteurs, sans limite d'agents.");
}

// Droits sensibles : fermés par défaut pour un nouveau membre ; les comptes migrés restent « agents de confiance ».
const grantOptions = () => [
  { key: "agents", label: tr("Agents"), hint: tr("Lancer des agents IA dans ses projets.") },
  { key: "fullAccess", label: tr("Accès complet"), hint: tr("Agents sans validation des commandes (mode yolo)."), needsAgents: true },
  { key: "terminal", label: tr("Terminal de la machine"), hint: tr("Ouvrir un shell sur le serveur."), needsAgents: true },
  { key: "agentTools", label: tr("Outils inter-agents"), hint: tr("Ses agents créent, lisent et pilotent d'autres agents."), needsAgents: true },
  { key: "vault", label: tr("Coffre"), hint: tr("Secrets chiffrés des projets.") },
  { key: "chrome", label: tr("Chrome"), hint: tr("Navigateur partagé de la machine, avec ses sessions ouvertes."), needsAgents: true },
];

function GrantsEditor({ user, busy, onSave, sandbox = false }) {
  const grants = user.grants || {};
  return <div className="nyadm-grants">
    {grants.agents && (sandbox
      ? <p className="nyadm-note" role="note"><strong>{tr("Agents isolés")}</strong> {tr("Les agents de ce compte tournent dans un bac à sable : ils ne voient que leur dossier de travail, sans les données de Noyau ni celles des autres comptes. Les comptes Claude ou Codex de l'instance qu'ils utilisent restent partagés.")}</p>
      : <p className="nyadm-warn" role="note"><strong>{tr("Agents de confiance")}</strong> {tr("Sans bac à sable, les agents de ce compte tournent avec les droits de Noyau et peuvent lire tout ce que la machine contient, y compris les données des autres comptes. Ne l'accorde qu'à une personne de confiance.")}</p>)}
    <ul>{grantOptions().map((option) => {
      const off = option.needsAgents && !grants.agents;
      return <li key={option.key} className={off ? "off" : undefined}>
        <span><b>{option.label}</b><small>{off ? tr("Demande d'abord le droit Agents.") : option.hint}</small></span>
        <Switch checked={Boolean(grants[option.key]) && !off} disabled={busy || off} label={tr("{0} pour {1}", option.label, user.name)} onChange={(on) => onSave({ [option.key]: on })} />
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
  const accessChoice = useAccessChoice(setAccess);
  const effectiveAccess = override || access?.memberAccess || "own";
  const seen = user.activity?.lastSeenAt ? tr("Vu {0}", ago(user.activity.lastSeenAt)) : tr("Jamais connecté");
  const usage = user.usage ? [user.usage.projects === 1 ? tr("1 projet") : tr("{0} projets", user.usage.projects), user.usage.agents === 1 ? tr("1 agent") : tr("{0} agents", user.usage.agents), formatBytes(user.usage.disk?.total || 0, LOCALE, tr)] : [];
  const statusLabel = { disabled: tr("Désactivé"), pending: tr("À valider"), invited: tr("Invitation en attente"), reset: tr("Réinitialisation en cours"), "no-password": tr("Sans mot de passe") }[status];
  const devices = user.sessions || 0;
  return <details className={`nyadm-user${user.disabled ? " disabled" : ""}${user.pending ? " pending" : ""}`} open={user.pending ? true : undefined}>
    <summary>
      <span className="nyadm-avatar" aria-hidden="true" style={user.appearance?.accent ? { "--nyadm-avatar": user.appearance.accent } : undefined}><AvatarFace url={user.avatarUrl} name={user.name} size={128} /></span>
      <span className="nyadm-user-main">
        <strong>{user.name}{self && <span className="nyadm-you">{tr("toi")}</span>}</strong>
        <small>{[user.email, seen, ...usage].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="nyadm-chips">
        {user.role === "admin" && <span className="nyadm-chip accent">{user.primary ? tr("Principal") : tr("Admin")}</span>}
        {status !== "active" && <span className={`nyadm-chip ${status}`}>{statusLabel}</span>}
        {user.role !== "admin" && user.grants?.agents && !sandbox && <span className="nyadm-chip trusted" title={tr("Ses agents ne sont pas isolés du reste de la machine.")}>{tr("Agents de confiance")}</span>}
      </span>
      <span className="nyadm-chevron" aria-hidden="true" />
    </summary>
    <div className="nyadm-user-body">
      {user.pending && <article className="nyadm-approve"><div><strong>{tr("Inscription à valider")}</strong><small>{tr("{0} a demandé un compte{1}. Tant que tu ne valides pas, la connexion est refusée.", user.name, user.email ? ` (${user.email})` : "")}</small></div>
        <span className="nyadm-row-actions">
          <ConfirmButton label={tr("Refuser")} confirmLabel={tr("Refuser et supprimer")} disabled={busy} onConfirm={remove} />
          <button type="button" className="nyadm-primary" disabled={busy} onClick={approve}>{tr("Valider")}</button>
        </span>
      </article>}
      <article><div><strong>{tr("E-mail")}</strong><small>{tr("Sert d'identifiant de connexion, en plus du nom de compte « {0} ».", user.id)}</small></div>
        <EmailEditor user={user} busy={busy} onSave={(email) => patch({ email })} />
      </article>
      <article><div><strong>{tr("Rôle")}</strong><small>{user.primary ? tr("Le profil principal reste administrateur.") : self ? tr("Un autre administrateur peut changer ton rôle.") : tr("Un administrateur gère les comptes et les réglages de l'instance, sans accès au contenu des autres.")}</small></div>
        {locked ? <span className="nyadm-chip accent">{user.role === "admin" ? tr("Administrateur") : tr("Utilisateur")}</span> : <MenuSelect className="setting-select" value={user.role} onChange={(role) => patch({ role })} label={tr("Rôle de {0}", user.name)} options={roleOptions()} />}
      </article>
      <article><div><strong>{tr("Compte actif")}</strong><small>{user.disabled ? tr("Désactivé : plus de connexion ni d'accès, données conservées.") : tr("Peut se connecter et voir ce qui lui est partagé.")}</small></div>
        <Switch checked={!user.disabled} disabled={busy || locked} label={tr("Compte actif de {0}", user.name)} onChange={(on) => patch({ disabled: !on })} />
      </article>
      {!user.primary && !self && !user.pending && !user.hasPassword && <article><div><strong>{tr("Invitation")}</strong><small>{user.invitation ? tr("Lien en attente, expire le {0}.", new Date(user.invitation.expiresAt).toLocaleDateString(LOCALE, { day: "numeric", month: "long" })) : tr("Envoie un lien pour que la personne choisisse son mot de passe.")}</small></div>
        <span className="nyadm-row-actions">
          {user.invitation && <button type="button" className="nyadm-ghost" disabled={busy} onClick={cancelInvite}>{tr("Annuler le lien")}</button>}
          <button type="button" className="nyadm-ghost" disabled={busy || user.disabled} onClick={invite}>{user.invitation ? tr("Nouveau lien") : tr("Créer un lien")}</button>
        </span>
      </article>}
      {!self && !user.pending && user.hasPassword && <article><div><strong>{tr("Mot de passe oublié")}</strong><small>{user.invitation?.kind === "reset" ? tr("Lien de réinitialisation en attente, valable jusqu'au {0}.", new Date(user.invitation.expiresAt).toLocaleString(LOCALE, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })) : tr("Crée un lien à usage unique, valable 24 heures. La personne choisit son nouveau mot de passe ; tu ne le vois jamais.")}</small></div>
        <span className="nyadm-row-actions">
          {user.invitation?.kind === "reset" && <button type="button" className="nyadm-ghost" disabled={busy} onClick={cancelInvite}>{tr("Annuler le lien")}</button>}
          <button type="button" className="nyadm-ghost" disabled={busy || user.disabled} onClick={resetLink}>{user.invitation?.kind === "reset" ? tr("Nouveau lien") : tr("Créer un lien de réinitialisation")}</button>
        </span>
      </article>}
      {!self && user.avatarUrl && <article><div><strong>{tr("Photo de profil")}</strong><small>{tr("Retire une photo inappropriée : l'initiale reprend sa place.")}</small></div>
        <ConfirmButton className="nyadm-ghost" label={tr("Retirer la photo")} confirmLabel={tr("Confirmer le retrait")} disabled={busy} onConfirm={removePhoto} />
      </article>}
      <article><div><strong>{tr("Appareils connectés")}</strong><small>{devices === 0 ? tr("Aucune session ouverte.") : devices === 1 ? tr("1 session ouverte.") : tr("{0} sessions ouvertes.", devices)} {self ? tr("Ta session actuelle reste ouverte.") : tr("Ferme aussi les terminaux et les jetons déjà émis.")}</small></div>
        <ConfirmButton className="nyadm-ghost" label={self ? tr("Déconnecter mes autres appareils") : tr("Déconnecter partout")} confirmLabel={tr("Confirmer la déconnexion")} disabled={busy || (devices === 0 && !self)} onConfirm={signOut} />
      </article>
      <article className="nyadm-grants-row"><div><strong>{tr("Droits")}</strong><small>{user.role === "admin" ? tr("Un administrateur a tous les droits.") : tr("Un nouveau compte n'a aucun de ces droits tant que tu ne les ouvres pas. Retirer un droit arrête aussitôt les agents concernés.")}</small></div>
        {user.role !== "admin" && <GrantsEditor user={user} busy={busy} sandbox={sandbox} onSave={(change) => patch({ grants: change })} />}
      </article>
      {user.role !== "admin" && access && <article><div><strong>{tr("Accès aux moteurs")}</strong><small>{accessHelp(effectiveAccess)}</small></div>
        <MenuSelect className="setting-select" value={override} onChange={(mode) => accessChoice.choose(mode, override)} label={tr("Accès aux moteurs de {0}", user.name)} options={[{ value: "", label: tr("Réglage de l'instance : {0}", accessName(access.memberAccess)) }, ...accessOptions(access.apiKey?.configured)]} />
        {effectiveAccess === "subscription" && <SubscriptionShareWarning />}
        {accessChoice.dialog}
      </article>}
      <article className="nyadm-limits-row"><div><strong>{tr("Moteurs et limites")}</strong><small>{limitsSummary(user.limits)}</small></div>
        {user.role === "admin" ? <span className="nyadm-muted">{tr("Pas de limite pour un administrateur.")}</span> : <LimitsEditor user={user} busy={busy} onSave={(limits) => patch({ limits })} />}
      </article>
      <article><div><strong>{tr("Espace disque")}</strong><small>{user.usage ? tr("Profil {0} · Fichiers des projets {1} · Tâches {2}", formatBytes(user.usage.disk.profile, LOCALE, tr), formatBytes(user.usage.disk.files, LOCALE, tr), formatBytes(user.usage.disk.todo, LOCALE, tr)) : "—"}</small></div>
        <b className="nyadm-size">{formatBytes(user.usage?.disk?.total || 0, LOCALE, tr)}</b>
      </article>
      {!locked && !user.pending && <article><div><strong>{tr("Supprimer le compte")}</strong><small>{tr("Retire le profil, ses sessions, ses jetons API et ses automatisations. Ses projets restent sur le disque.")}</small></div>
        <ConfirmButton label={tr("Supprimer")} confirmLabel={tr("Confirmer la suppression de {0}", user.name)} disabled={busy} onConfirm={remove} />
      </article>}
      {unsafe && <Modal className="nyadm-unsafe" role="alertdialog" size="sm" tone="danger" icon="alert" title={tr("Activer sans isolation")} onClose={() => setUnsafe(null)} dismissible={!busy}
        actions={[
          { key: "cancel", label: tr("Annuler"), disabled: busy, onClick: () => setUnsafe(null) },
          { key: "confirm", label: tr("Activer sans isolation"), variant: "danger", disabled: busy, onClick: confirmUnsafe },
        ]}>
        <p><strong>{tr("Bac à sable absent")}</strong> {tr("Sans bwrap, {0} agirait sur la machine avec les droits de Noyau et pourrait lire les données des autres comptes. Installe bwrap, ou confirme si tu fais entièrement confiance à cette personne.", user.name)}</p>
      </Modal>}
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </div>
  </details>;
}

const signupOptions = () => [
  { value: "closed", label: tr("Fermées : sur invitation") },
  { value: "approval", label: tr("Sur validation d'un admin") },
  { value: "open", label: tr("Ouvertes à tous") },
];

export function AccessPanel({ settings, api, onChanged }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (changes) => {
    setBusy(true); setError("");
    try { await api("/api/admin/settings", { method: "PUT", body: JSON.stringify(changes) }); await onChanged(); return true; } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  };
  const mode = settings.memberAccess || "own";
  const accessChoice = useAccessChoice((memberAccess) => save({ memberAccess }));
  return <section className="panel nyadm-card nyadm-access">
    <header className="nyadm-head"><div><strong>{tr("Connexion et inscriptions")}</strong><p>{tr("Ce que voit une personne qui ouvre Noyau sans être connectée.")}</p></div></header>
    <div className="nyadm-settings">
      <article><div><strong>{tr("Inscriptions")}</strong><small>{settings.signup === "open" ? tr("Toute personne qui atteint cette adresse peut créer un compte membre.") : settings.signup === "approval" ? tr("Les demandes apparaissent ici ; personne n'entre avant ta validation.") : tr("Seules les personnes que tu invites peuvent avoir un compte.")}</small></div>
        <MenuSelect className="setting-select" value={settings.signup} onChange={(signup) => save({ signup })} label={tr("Inscriptions")} options={signupOptions()} />
      </article>
      <article><div><strong>{tr("Choix du profil à la connexion")}</strong><small>{tr("Affiche les noms des comptes sur l'écran de connexion. Pratique en famille sur un réseau local, à laisser éteint si Noyau est accessible depuis Internet.")}</small></div>
        <Switch checked={Boolean(settings.picker)} disabled={busy} label={tr("Choix du profil à la connexion")} onChange={(picker) => save({ picker })} />
      </article>
      <article className="nyadm-access-mode"><div><strong>{tr("Accès des membres aux moteurs")}</strong><small>{accessHelp(mode)} {tr("Modifiable pour chaque membre dans sa fiche.")}</small></div>
        <MenuSelect className="setting-select" value={mode} disabled={busy} onChange={(next) => accessChoice.choose(next, mode)} label={tr("Accès des membres aux moteurs")} options={accessOptions(settings.apiKey?.configured)} />
        {mode === "subscription" && <SubscriptionShareWarning />}
        {accessChoice.dialog}
      </article>
      <article className="nyadm-apikey-row"><div><strong>{tr("Clé API Console")}</strong><small>{tr("Une clé créée sur console.anthropic.com, facturée à l'usage. Elle est chiffrée sur ce serveur et n'entre jamais dans la sandbox d'un membre ; seuls ses 4 derniers caractères sont affichés.")}</small></div>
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
    <header className="nyadm-head"><div><strong>{tr("Sessions actives")}</strong><p>{tr("Chaque connexion ouverte, par appareil. Fermer une session déconnecte cet appareil à sa prochaine action.")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {sessions.length === 0 ? <p className="nyadm-empty">{tr("Aucune session ouverte.")}</p> : <ol className="nyadm-sessions">
      {sessions.map((session) => <li key={session.id}>
        <span className="nyadm-session-main">
          <strong>{session.name}<span className="nyadm-device">{session.device}</span></strong>
          <small>{[session.address, tr("active {0}", ago(session.lastSeenAt)), session.remember ? tr("mémorisée 30 jours") : tr("12 heures")].filter(Boolean).join(" · ")}</small>
        </span>
        {session.current ? <span className="nyadm-chip accent">{tr("Cette session")}</span> : <ConfirmButton className="nyadm-ghost" label={tr("Fermer")} confirmLabel={tr("Fermer ?")} onConfirm={() => revoke(session)} />}
      </li>)}
    </ol>}
  </section>;
}

export function SharesPanel({ shares, users, api, onChanged }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const nameOf = (id) => (id === "*" ? tr("Tout le monde") : users.find((user) => user.id === id)?.name || id);
  const revoke = async (share, userId) => {
    const key = `${share.key}|${userId}`;
    if (pending !== key) { setPending(key); return; }
    setPending(""); setError("");
    try { await api("/api/admin/shares", { method: "DELETE", body: JSON.stringify({ kind: share.kind, key: share.key, userId }) }); await onChanged(); } catch (failure) { setError(failure.message); }
  };
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("Partages")}</strong><p>{tr("Qui voit quoi chez qui. Retirer une personne referme l'accès tout de suite ; seul le propriétaire peut partager.")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {shares.length === 0 ? <p className="nyadm-empty">{tr("Rien n'est partagé : chacun ne voit que ses propres projets et dossiers.")}</p> : <div className="nyadm-list">
      {shares.map((share) => <article key={`${share.kind}:${share.key}`} className="nyadm-share">
        <div className="nyadm-share-main">
          <strong>{share.label}</strong>
          <small>{shareKindLabel(share.kind, tr)} · {tr("de {0}", nameOf(share.ownerId))}</small>
          {share.excluded?.length > 0 && <small className="nyadm-excluded" title={tr("Ont choisi de ne plus voir ce partage")}>{tr("sauf {0}", share.excluded.map(nameOf).join(", "))}</small>}
        </div>
        <span className="nyadm-people">
          {share.users.map((user) => {
            const armed = pending === `${share.key}|${user.id}`;
            return <span key={user.id} className={`nyadm-person${armed ? " armed" : ""}`}>
              {nameOf(user.id)}<em>{user.access === "read" ? tr("lecture") : tr("écriture")}</em>
              <button type="button" onClick={() => revoke(share, user.id)} onBlur={() => setPending("")} aria-label={armed ? tr("Confirmer le retrait de {0}", nameOf(user.id)) : tr("Retirer {0} de {1}", nameOf(user.id), share.label)}>{armed ? tr("Retirer ?") : "×"}</button>
            </span>;
          })}
        </span>
      </article>)}
    </div>}
  </section>;
}

export function AuditPanel({ entries, users }) {
  const nameOf = (id) => users.find((user) => user.id === id)?.name || id || "—";
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, 12);
  return <section className="panel nyadm-card">
    <header className="nyadm-head"><div><strong>{tr("Journal d'administration")}</strong><p>{tr("Chaque action sur les comptes et les partages, horodatée. Rien ne peut y être effacé depuis l'interface.")}</p></div></header>
    {entries.length === 0 ? <p className="nyadm-empty">{tr("Aucune action pour l'instant.")}</p> : <ol className="nyadm-audit">
      {shown.map((entry, index) => <li key={`${entry.at}-${index}`}>
        <span>{auditPhrase(entry, nameOf, tr)}</span>
        <time dateTime={entry.at} title={new Date(entry.at).toLocaleString(LOCALE)}>{ago(entry.at)}</time>
      </li>)}
    </ol>}
    {entries.length > 12 && <button type="button" className="nyadm-ghost nyadm-more" onClick={() => setAll(!all)}>{all ? tr("Réduire") : tr("Tout afficher ({0})", entries.length)}</button>}
  </section>;
}

// Données partagées par la page Administration et l'ancien centre (tests) : comptes, partages, journal, sessions, réglages d'accès.
const ADMIN_PATHS = ["/api/admin/users", "/api/admin/shares", "/api/admin/audit?limit=200", "/api/admin/sessions", "/api/admin/settings"];
const adminDataOf = ([users, shares, audit, sessions, settings]) => ({ users: Array.isArray(users?.users) ? users.users : [], shares: Array.isArray(shares?.shares) ? shares.shares : [], audit: Array.isArray(audit?.entries) ? audit.entries : [], sessions: Array.isArray(sessions?.sessions) ? sessions.sessions : [], settings: { picker: Boolean(settings?.picker), signup: settings?.signup || "closed", sandbox: settings?.sandbox === true, shareSubscriptions: settings?.shareSubscriptions !== false, memberAccess: settings?.memberAccess || (settings?.shareSubscriptions === false ? "own" : "subscription"), memberAccessOverrides: settings?.memberAccessOverrides && typeof settings.memberAccessOverrides === "object" ? settings.memberAccessOverrides : {}, apiKey: settings?.apiKey || { configured: false, hint: null } } });

export function useAdminData(api, onProfilesChanged) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setData(adminDataOf(await Promise.all(ADMIN_PATHS.map((path) => api(path)))));
      setError("");
    } catch (failure) { setError(failure.status === 403 ? tr("Réservé aux administrateurs.") : friendlyError(failure, tr)); }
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
      <div><strong>{tr("Utilisateurs")}</strong><p>{tr("{0} actifs sur {1} · {2} administrateurs · {3} sur le disque", active, data.users.length, admins, formatBytes(disk, LOCALE, tr))}{waiting > 0 && <span className="nyadm-waiting">{waiting === 1 ? tr("1 inscription à valider") : tr("{0} inscriptions à valider", waiting)}</span>}</p></div>
      {!creating && <button type="button" className="nyadm-primary" onClick={() => { setCreating(true); setRevealed(null); }}>{tr("Nouvel utilisateur")}</button>}
    </header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data?.settings?.sandbox === false && <div className="nyadm-unisolated" role="alert">
      <strong>{tr("Multi-utilisateurs non isolé")}</strong>
      <p>{tr("bwrap (bubblewrap) est absent ou refusé sur ce serveur : les agents et terminaux des membres tourneraient avec les droits de Noyau et verraient les données de tous les comptes. Noyau refuse d'ouvrir les droits Agents ou Terminal à un membre sans ta confirmation explicite.")}</p>
      <p>{tr("Pour isoler les membres, installe-le puis redémarre Noyau :")} <code>sudo apt install bubblewrap</code></p>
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
    <SharesPanel shares={data.shares} users={data.users} api={api} onChanged={load} />
    <AuditPanel entries={data.audit} users={data.users} />
  </div>;
}
