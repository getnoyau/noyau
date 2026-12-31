// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { LockScreen, vaultSessions } from "./vault-view.jsx";
import { Modal } from "./ui/modal.jsx";
import { Button } from "./ui/button.jsx";

const pick = (value) => (typeof value === "string" ? value : value?.[LOCALE] || value?.en || "");

// A key is given once it is in the vault, usable and not rejected.
export const isGiven = (item) => Boolean(item.present) && !item.pending && item.ok !== false;

// An access step whose key was saved while the vault was locked.
export const isWaiting = (view, step) => step.kind === "access" && !["done", "skipped"].includes(step.state) && (view.access || []).some((item) => item.id === step.access && item.pending);

export function VaultUnlock({ api, project, onClose, onUnlocked }) {
  const [vault, setVault] = useState(null);
  const call = useCallback((path, options = {}) => api(`/api/projects/${encodeURIComponent(project.id)}/vault${path}`, options), [api, project.id]);
  useEffect(() => { call("/status").then(setVault).catch(() => setVault({ initialized: true })); }, [call]);
  return <Modal title={tr("playbooks.unlockVault")} size="sm" phone="sheet" onClose={onClose}>
    {vault ? <div className="vault-view"><LockScreen initialized={vault.initialized !== false} projectName={project.name} call={call} onOpen={(reply) => { vaultSessions.set(project.id, reply.token); onUnlocked(); }} /></div>
      : <div className="pb-panel pb-skeleton" aria-busy="true" />}
  </Modal>;
}

// Accounts the project already has, left out of the answers: each is added by the person's own tap.
export function ReadyAccounts({ view, busy, onAdd }) {
  const ready = view.ready || [];
  if (!ready.length) return null;
  return <section className="pb-ready" data-testid="playbook-ready-accounts">
    <h3>{tr("playbooks.accountsNotLinked")}</h3>
    <ul>
      {ready.map((entry) => <li key={`${entry.setting}-${entry.id}`}>
        <span><strong>{pick(entry.label) || entry.id}</strong><small>{pick(entry.note)}</small></span>
        <Button disabled={busy} onClick={() => onAdd(entry)} data-testid={`playbook-ready-add-${entry.id}`}>{tr("playbooks.addNetwork")}</Button>
      </li>)}
    </ul>
  </section>;
}
