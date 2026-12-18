// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { DropUp } from "./conversation/composer-dropup.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, trKey } from "./i18n.js";
import { PERMISSION_MODES, permissionModeOf, supportedPermissionModes } from "../../../packages/shared/permission-modes.js";
import "./permission-modes.css";

export const PERMISSION_META = {
  supervised: { icon: "lock", label: trKey("misc.supervised"), hint: trKey("misc.asksBeforeEveryCommandFile") },
  "accept-edits": { icon: "edit", label: trKey("misc.autoAcceptEdits"), hint: trKey("misc.acceptsFileEditsCommandsStill") },
  auto: { icon: "eye", label: trKey("common.auto"), hint: trKey("misc.engineApprovesRoutineActionsAsks") },
  full: { icon: "alert", label: trKey("admin.fullAccess"), hint: trKey("misc.noApprovalPromptsCommandsEdits") },
};

const label = (mode) => tr(PERMISSION_META[mode]?.label || PERMISSION_META.supervised.label);

// Mode picker in forms (agent creation, agent edit, project default).
export function PermissionModeField({ value, onChange, assistant = null, yoloAvailable = true, name = "permission-mode", legend = "Permissions" }) {
  const supported = assistant ? supportedPermissionModes(assistant, { yolo: yoloAvailable }) : PERMISSION_MODES;
  return <fieldset className="permission-mode-field">
    <legend>{tr(legend)}</legend>
    {PERMISSION_MODES.map((mode) => {
      const disabled = !supported.includes(mode);
      return <label key={mode} className={`${value === mode ? "active" : ""}${disabled ? " disabled" : ""} mode-${mode}`}>
        <input type="radio" name={name} value={mode} checked={value === mode} disabled={disabled} onChange={() => onChange(mode)}/>
        <AppIcon name={PERMISSION_META[mode].icon} size={15}/>
        <span><strong>{label(mode)}</strong><small>{disabled ? tr("permission.notSupportedEngineSupervisedInstead") : tr(PERMISSION_META[mode].hint)}</small></span>
      </label>;
    })}
  </fieldset>;
}

// Composer pill: current mode, drop-up menu (Ctrl+Shift+A), restarts the agent on its conversation.
export function PermissionChip({ session, api, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [local, setLocal] = useState(null);
  const root = useRef(null);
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
  return <span className="permission-chip-wrap composer-pill-wrap" ref={root}>
    <button type="button" className={`agent-chat-tool composer-pill permission-chip mode-${mode}`} aria-haspopup="menu" aria-expanded={open} aria-label={tr("permission.permissions2", label(mode))} title={`${tr("permission.permissions2", label(mode))} (Ctrl+Maj+A)`} onClick={() => setOpen((value) => !value)}>
      <AppIcon name={PERMISSION_META[mode].icon} size={13}/><span>{label(mode)}</span>
    </button>
    <DropUp anchor={root} open={open} onClose={() => setOpen(false)} label={tr("permission.permissions")} className="permission-menu">
      {PERMISSION_MODES.map((item) => {
        const disabled = busy || !supported.includes(item);
        return <button type="button" role="menuitemradio" key={item} aria-checked={item === mode} disabled={disabled} className={`mode-${item}`} onClick={() => pick(item)}>
          <AppIcon name={PERMISSION_META[item].icon} size={15}/>
          <span><strong>{label(item)}</strong><small>{supported.includes(item) ? tr(PERMISSION_META[item].hint) : tr("permission.notSupportedEngine")}</small></span>
          {item === mode && <i aria-hidden="true">✓</i>}
        </button>;
      })}
      <small className="permission-menu-note">{working ? tr("permission.agentWorkingWillRestartMode") : tr("permission.agentRestartsModeResumesConversation")}</small>
      {error && <small className="permission-menu-error" role="alert">{error}</small>}
    </DropUp>
  </span>;
}
