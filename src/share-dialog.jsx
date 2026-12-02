// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import "./share-dialog.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { AvatarFace } from "./user-avatar.jsx";

// Ceux qui ont quitté un partage « tout le monde » le restent tant qu'il reste ouvert à tous.
const toSharing = (mode, access, users, excluded) => (mode === "users" ? { mode, users: Object.entries(users).map(([id, level]) => ({ id, access: level })) } : mode === "everyone" ? { mode, access, ...(excluded?.length ? { excluded } : {}) } : { mode: "private" });

// Partage d'un dossier (Todo ou Fichiers) : privé, tout le monde, ou des personnes précises avec lecture ou modification.
export default function ShareDialog({ api, title, kindLabel, sharing, ownerId, onSave, onClose, privateHint, defaultAccess = "read" }) {
  const [mode, setMode] = useState(sharing?.mode === "everyone" || (sharing?.mode === "users" && sharing.users?.length) ? sharing.mode : "private");
  const [access, setAccess] = useState(sharing?.access || defaultAccess);
  const [users, setUsers] = useState(() => Object.fromEntries((sharing?.users || []).map((user) => [user.id, user.access])));
  const [profiles, setProfiles] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api("/api/profiles").then((value) => setProfiles((value.profiles || []).filter((profile) => profile.id !== ownerId && !profile.disabled))).catch(() => setProfiles([])); }, [api, ownerId]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(toSharing(mode, access, users, sharing?.mode === "everyone" ? sharing.excluded : null));
      window.dispatchEvent(new CustomEvent("noyau:shares-changed"));
      onClose();
    } catch (failure) { setError(failure.message || tr("Échec de l'enregistrement.")); } finally { setBusy(false); }
  }
  const choices = [
    ["private", "lock", tr("Privé"), privateHint || tr("Vous seul.")],
    ["everyone", "people", tr("Tous les utilisateurs"), tr("Chaque compte de cette instance, y compris ceux créés plus tard.")],
    ["users", "share", tr("Personnes précises"), tr("Choisissez qui lit et qui modifie.")],
  ];
  const level = (value, onChange, label) => (
    <span className="nysh-level" role="radiogroup" aria-label={label}>
      {[["read", tr("Lecture")], ["write", tr("Modification")]].map(([id, text]) => <button type="button" key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{text}</button>)}
    </span>
  );
  return (
    <Modal onClose={onClose} size="md" className="nysh-dialog" dismissible={!busy} title={tr("Partager « {0} »", title)} description={kindLabel || undefined}
      initialFocus='.nysh-choices [aria-checked="true"]'
      actions={[
        { key: "cancel", label: tr("Annuler"), onClick: onClose, disabled: busy },
        { key: "ok", variant: "primary", busy, disabled: busy || (mode === "users" && !Object.keys(users).length), onClick: save, label: busy ? tr("Enregistrement…") : tr("Enregistrer") },
      ]}>
      <div className="nysh-choices" role="radiogroup" aria-label={tr("Visibilité")}>
        {choices.map(([id, icon, label, hint]) => (
          <button type="button" key={id} role="radio" aria-checked={mode === id} onClick={() => setMode(id)}>
            <AppIcon name={icon} size={16}/><span><b>{label}</b><small>{hint}</small></span>
          </button>
        ))}
      </div>
      {mode === "everyone" && <div className="nysh-row"><span>{tr("Droits")}</span>{level(access, setAccess, tr("Droits de tous les utilisateurs"))}</div>}
      {mode === "users" && (
        <div className="nysh-people">
          {profiles === null && <p className="nysh-muted">{tr("Chargement…")}</p>}
          {profiles?.length === 0 && <p className="nysh-muted">{tr("Aucun autre compte sur cette instance.")}</p>}
          {profiles?.map((profile) => {
            const name = profile.name || profile.id;
            return (
              <div key={profile.id} className="nysh-person">
                <label>
                  <input type="checkbox" aria-label={name} checked={Boolean(users[profile.id])} onChange={(event) => setUsers((current) => { const next = { ...current }; if (event.target.checked) next[profile.id] = "read"; else delete next[profile.id]; return next; })}/>
                  <span className="nysh-avatar" aria-hidden="true"><AvatarFace url={profile.avatarUrl} name={name} size={64} /></span>
                  <span>{name}</span>
                </label>
                {users[profile.id] && level(users[profile.id], (value) => setUsers((current) => ({ ...current, [profile.id]: value })), tr("Droits de {0}", name))}
              </div>
            );
          })}
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
