// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { tr } from "../i18n.js";

// The fresh confirmation before the screen is shown: a password or a passkey, never the sign-in already there.
export default function ScreenUnlock({ api, methods, onTicket }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isBusy, setBusy] = useState(false);
  const unlock = async (body) => {
    const { ticket } = await api("/api/remote-screen/unlock", { method: "POST", body: JSON.stringify(body) });
    onTicket(ticket);
  };
  const run = async (work) => {
    setBusy(true);
    setError("");
    try { await work(); } catch (failure) { if (!["NotAllowedError", "AbortError"].includes(failure.name)) setError(failure.message); } finally { setBusy(false); }
  };
  const withPassword = (event) => { event.preventDefault(); void run(() => unlock({ password })); };
  const withPasskey = () => void run(async () => {
    const prepared = await api("/api/remote-screen/passkey-options", { method: "POST", body: "{}" });
    await unlock({ passkey: { challengeId: prepared.challengeId, response: await startAuthentication({ optionsJSON: prepared.options }) } });
  });

  if (!methods.password && !methods.passkeys) return <p>{tr("remoteScreen.needsSecret")}</p>;
  return <>
    <p>{tr("remoteScreen.confirmHint")}</p>
    {methods.password && <form className="ny-remote-form" onSubmit={withPassword}>
      <label htmlFor="ny-remote-password">{tr("remoteScreen.password")}</label>
      <div>
        <input id="ny-remote-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <button type="submit" className="ny-btn ny-btn--primary" disabled={isBusy || !password}><span className="ny-btn-label">{tr("remoteScreen.open")}</span></button>
      </div>
    </form>}
    {methods.passkeys > 0 && <button type="button" className="ny-btn ny-btn--secondary" onClick={withPasskey} disabled={isBusy}><span className="ny-btn-label">{tr("remoteScreen.usePasskey")}</span></button>}
    {error && <p className="ny-remote-error" role="alert">{error}</p>}
  </>;
}
