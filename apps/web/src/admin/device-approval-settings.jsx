// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { cancelledByUser } from "../passkeys/passkey-client.js";
import { Card } from "../ui/card.jsx";
import { Field, TextInput } from "../ui/field.jsx";
import { Modal } from "../ui/modal.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";

const SETTINGS_URL = "/api/auth/device-approval/settings";

// Turning the approval off asks for the password or a passkey, and says what it opens. Turning it on asks nothing.
export function DeviceApprovalSettings({ api }) {
  const [state, setState] = useState(null);
  const [isAsking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api(SETTINGS_URL).then(setState, () => setState(null)); }, [api]);
  if (typeof state?.enabled !== "boolean") return null;
  const { password: hasPassword = false, passkeys = 0 } = state.confirm || {};

  const close = () => { setAsking(false); setPassword(""); setError(""); };
  const run = async (work) => {
    setBusy(true); setError("");
    try { await work(); } catch (failure) { if (!cancelledByUser(failure)) setError(failure?.message || tr("common.couldNotSave")); }
    setBusy(false);
  };
  const save = async (enabled, proof = {}) => { setState(await api(SETTINGS_URL, { method: "PUT", body: JSON.stringify({ enabled, ...proof }) })); close(); };
  const confirmWithPasskey = () => run(async () => {
    const prepared = await api(`${SETTINGS_URL}/confirm`, { method: "POST", quiet: true, body: "{}" });
    const { startAuthentication } = await import("@simplewebauthn/browser");
    const response = await startAuthentication({ optionsJSON: prepared.options });
    await save(false, { passkey: { challengeId: prepared.challengeId, response } });
  });

  return <Card className="nyadm-card">
    <SettingsRow label={tr("deviceApproval.setting")} hint={tr("deviceApproval.settingHint")}>
      <Switch checked={state.enabled} label={tr("deviceApproval.setting")} disabled={isBusy} onChange={(enabled) => (enabled ? run(() => save(true)) : setAsking(true))} />
    </SettingsRow>
    {error && !isAsking && <p className="form-error" role="alert">{error}</p>}
    {isAsking && <Modal size="sm" as="form" title={tr("deviceApproval.turnOffTitle")} description={tr("deviceApproval.turnOffRisk")} onClose={close}
      onSubmit={(event) => { event.preventDefault(); if (password) void run(() => save(false, { password })); }}
      actions={[
        { label: tr("common.cancel"), onClick: close },
        ...(passkeys > 0 ? [{ label: tr("admin.confirmPasskey"), disabled: isBusy, onClick: confirmWithPasskey }] : []),
        ...(hasPassword ? [{ label: tr("deviceApproval.turnOff"), variant: "danger", type: "submit", disabled: isBusy || !password }] : []),
      ]}>
      {hasPassword
        ? <Field label={tr("admin.confirmPassword")} error={error}><TextInput type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
        : <>{!passkeys && <p>{tr("admin.accountHasNeitherPasswordNor")}</p>}{error && <p className="form-error" role="alert">{error}</p>}</>}
    </Modal>}
  </Card>;
}
