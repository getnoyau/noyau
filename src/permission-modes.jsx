// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { PERMISSION_MODES, permissionModeOf, supportedPermissionModes } from "../shared/permission-modes.js";
import "./permission-modes.css";

export const PERMISSION_META = {
  supervised: { icon: "lock", label: "Supervisé", hint: "Demande avant chaque commande et chaque modification de fichier." },
  "accept-edits": { icon: "edit", label: "Modifications auto", hint: "Accepte les modifications de fichiers ; les commandes demandent encore." },
  auto: { icon: "eye", label: "Auto", hint: "Le moteur valide les actions courantes et demande pour les risquées." },
  full: { icon: "alert", label: "Accès complet", hint: "Aucune demande d'autorisation : commandes et modifications sans validation." },
};

const label = (mode) => tr(PERMISSION_META[mode]?.label || PERMISSION_META.supervised.label);

// Choix du mode dans les formulaires (création, modification d'agent, défaut du projet).
export function PermissionModeField({ value, onChange, assistant = null, yoloAvailable = true, name = "permission-mode", legend = "Autorisations" }) {
  const supported = assistant ? supportedPermissionModes(assistant, { yolo: yoloAvailable }) : PERMISSION_MODES;
  return <fieldset className="permission-mode-field">
    <legend>{tr(legend)}</legend>
    {PERMISSION_MODES.map((mode) => {
      const disabled = !supported.includes(mode);
      return <label key={mode} className={`${value === mode ? "active" : ""}${disabled ? " disabled" : ""} mode-${mode}`}>
        <input type="radio" name={name} value={mode} checked={value === mode} disabled={disabled} onChange={() => onChange(mode)}/>
        <AppIcon name={PERMISSION_META[mode].icon} size={15}/>
        <span><strong>{label(mode)}</strong><small>{disabled ? tr("Non géré par ce moteur : supervisé à la place.") : tr(PERMISSION_META[mode].hint)}</small></span>
      </label>;
    })}
  </fieldset>;
}

// Puce du compositeur : mode courant, menu de bascule (Ctrl+Maj+A), relance de l'agent sur sa conversation.
export function PermissionChip({ session, api, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [local, setLocal] = useState(null);
  const root = useRef(null);
  const menuRef = useRef(null);
  const [place, setPlace] = useState(null);
  const available = Boolean(session?.assistant) && session.assistant !== "shell" && session.managed !== false && session.canEdit !== false;
  const mode = local || permissionModeOf(session || {});
  const supported = available ? supportedPermissionModes(session.assistant, { yolo: session.yoloCapable !== false }) : [];
  const working = session?.agentStatus?.state === "working";
  useEffect(() => { setLocal(null); setOpen(false); setError(""); }, [session?.id, session?.permissionMode, session?.yolo]);
  useEffect(() => {
    if (!available) return undefined;
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== "a") return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [available]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!root.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  // Hors du compositeur (qui rogne ses débordements) : ancré au-dessus de la puce, sans sortir de l'écran.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const box = root.current?.getBoundingClientRect();
    if (box) setPlace({ left: Math.max(8, Math.min(box.left, window.innerWidth - 308)), bottom: window.innerHeight - box.top + 8 });
  }, [open]);
  useEffect(() => {
    if (place) menuRef.current?.querySelector("[role=menuitemradio][aria-checked=true], [role=menuitemradio]:not([disabled])")?.focus();
  }, [place]);
  if (!available) return null;
  async function pick(next) {
    if (next === mode) { setOpen(false); return; }
    setBusy(true); setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}`, { method: "PATCH", body: JSON.stringify({ permissionMode: next }) });
      setLocal(result?.session?.permissionMode || next);
      setOpen(false);
      onChanged?.(result?.session);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  const moveFocus = (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const items = [...menuRef.current.querySelectorAll("[role=menuitemradio]:not([disabled])")];
    const index = items.indexOf(document.activeElement);
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return <span className="permission-chip-wrap" ref={root}>
    <button type="button" className={`agent-chat-tool permission-chip mode-${mode}`} aria-haspopup="menu" aria-expanded={open} aria-label={tr("Autorisations : {0}", label(mode))} title={`${tr("Autorisations : {0}", label(mode))} (Ctrl+Maj+A)`} onClick={() => setOpen((value) => !value)}>
      <AppIcon name={PERMISSION_META[mode].icon} size={13}/><span>{label(mode)}</span>
    </button>
    {open && createPortal(<div ref={menuRef} className="permission-menu" role="menu" aria-label={tr("Autorisations")} onKeyDown={moveFocus} style={place ? { left: place.left, bottom: place.bottom } : { visibility: "hidden" }}>
      {PERMISSION_MODES.map((item) => {
        const disabled = busy || !supported.includes(item);
        return <button type="button" role="menuitemradio" key={item} aria-checked={item === mode} disabled={disabled} className={`mode-${item}`} onClick={() => pick(item)}>
          <AppIcon name={PERMISSION_META[item].icon} size={15}/>
          <span><strong>{label(item)}</strong><small>{supported.includes(item) ? tr(PERMISSION_META[item].hint) : tr("Non géré par ce moteur.")}</small></span>
          {item === mode && <i aria-hidden="true">✓</i>}
        </button>;
      })}
      <small className="permission-menu-note">{working ? tr("L'agent travaille : il sera relancé avec ce mode, sa conversation reprend ensuite.") : tr("L'agent redémarre avec ce mode et reprend sa conversation.")}</small>
      {error && <small className="permission-menu-error" role="alert">{error}</small>}
    </div>, document.body)}
  </span>;
}
