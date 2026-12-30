// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useState } from "react";
import { tr } from "./i18n.js";
import { cancelledByUser } from "./passkeys/passkey-client.js";
import { Field, TextInput } from "./ui/field.jsx";
import { Modal } from "./ui/modal.jsx";

const CONFIRM_URL = "/api/auth/devices/confirm";

/**
 * A device signed in for less than 24 hours must prove who uses it before it removes older devices or their access.
 * Returns [run, dialog]: run(send) calls send({}) and, only if the server asks for it, opens the window and calls send(proof).
 * It resolves to true once done, false when the person gives up; other errors are thrown.
 */
export function useIdentityPrompt(api) {
  const [pending, setPending] = useState(null);
  const run = useCallback(async (send) => {
    try { await send({}); return true; } catch (failure) { if (failure?.body?.code !== "confirm-identity") throw failure; }
    const { confirm } = await api(CONFIRM_URL);
    return new Promise((resolve) => setPending({ send, confirm, finish: (isDone) => { setPending(null); resolve(isDone); } }));
  }, [api]);
  return [run, pending && <IdentityPrompt api={api} {...pending} />];
}

function IdentityPrompt({ api, send, confirm, finish }) {
  const [password, setPassword] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { password: hasPassword = false, passkeys = 0 } = confirm || {};
  const attempt = async (prove) => {
    setBusy(true); setError("");
    try { await send(await prove()); finish(true); return; } catch (failure) { if (!cancelledByUser(failure)) setError(failure?.message || tr("common.actionFailed")); }
    setBusy(false);
  };
  const withPasskey = () => attempt(async () => {
    const prepared = await api(`${CONFIRM_URL}/options`, { method: "POST", quiet: true, body: "{}" });
    const { startAuthentication } = await import("@simplewebauthn/browser");
    return { passkey: { challengeId: prepared.challengeId, response: await startAuthentication({ optionsJSON: prepared.options }) } };
  });
  return <Modal size="sm" as="form" title={tr("deviceApproval.confirmTitle")} description={tr("deviceApproval.confirmWhy")} onClose={() => finish(false)}
    onSubmit={(event) => { event.preventDefault(); if (password) void attempt(async () => ({ password })); }}
    actions={[
      { label: tr("common.cancel"), onClick: () => finish(false) },
      ...(passkeys > 0 ? [{ label: tr("admin.confirmPasskey"), disabled: isBusy, onClick: withPasskey }] : []),
      ...(hasPassword ? [{ label: tr("common.confirm"), variant: "primary", type: "submit", disabled: isBusy || !password }] : []),
    ]}>
    {hasPassword
      ? <Field label={tr("admin.confirmPassword")} error={error}><TextInput type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
      : <>{!passkeys && <p>{tr("admin.accountHasNeitherPasswordNor")}</p>}{error && <p className="form-error" role="alert">{error}</p>}</>}
  </Modal>;
}
