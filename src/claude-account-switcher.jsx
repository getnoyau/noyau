// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr } from "./i18n.js";
import { noyauConfirm } from "./dialog-host.jsx";
import { Modal } from "./ui/modal.jsx";

// A quota belongs to an account; an account change always targets one agent.
export function ClaudeAccountSwitcher({ account, sessions, api, onClose, onChanged }) {
  const [agentId, setAgentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const target = account.id === "primary" ? null : account.id;
  const agents = sessions.filter((session) => session.assistant === "claude" && session.managed !== false && session.canEdit !== false);
  const selected = agents.find((session) => session.id === agentId);
  const blocked = (session) => Boolean(session.autonomous || session.agentStatus?.subagents || session.agentStatus?.state !== "available" || (session.claudeAccountId || null) === target);
  async function change() {
    if (!selected || blocked(selected) || busy) return;
    if (!await noyauConfirm(tr("L’agent va reprendre dans une nouvelle session Claude avec son contexte. Continuer ?"))) return;
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(selected.id)}/claude-account`, { method: "POST", body: JSON.stringify({ accountId: target }) });
      onChanged?.(); onClose();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <Modal onClose={onClose} size="sm" className="claude-account-switch-dialog" title={tr("Changer le compte d’un agent")} titleId="claude-account-switch-title"
    description={tr("Compte cible : {0}", account.label)} dismissible={!busy}
    actions={[
      { key: "cancel", label: tr("Annuler"), onClick: onClose, disabled: busy },
      { key: "go", variant: "primary", label: busy ? tr("Bascule en cours…") : tr("Changer de compte"), onClick: change, busy,
        disabled: !selected || blocked(selected) || busy || !account.connected || !account.identityKnown || account.notice === "checking" || Boolean(account.duplicateOf) },
    ]}>
    <label htmlFor="claude-account-switch-agent">{tr("Agent Claude")}</label>
    <select id="claude-account-switch-agent" value={agentId} onChange={(event) => setAgentId(event.target.value)} disabled={busy}>
      <option value="">{tr("Choisir un agent")}</option>
      {agents.map((session) => <option key={session.id} value={session.id} disabled={blocked(session)}>{session.name}{blocked(session) ? ` · ${tr("Indisponible ou déjà sur ce compte")}` : ""}</option>)}
    </select>
    <p className="form-hint">{tr("Seuls les agents disponibles, sans autonomie ni sous-agent, peuvent être basculés.")}</p>
    {account.duplicateOf && <p className="form-error">{tr("Reconnexion nécessaire")}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
