// SPDX-License-Identifier: AGPL-3.0-only
// Guided sign-in of one engine account in a window: link, code to paste, result. Never a command to run in a terminal.
import React, { useEffect, useState } from "react";
import "./setup-guide.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { LoginPanel } from "./setup-accounts.jsx";
import { Modal } from "./ui/modal.jsx";
import { useEngineLogin } from "./use-engine-login.js";

export function SignInModalInner({ api, engine, account = "main", name, wantsChrome = false, onClose, onConnected }) {
  const base = `/api/setup/accounts/${encodeURIComponent(engine)}/${encodeURIComponent(account || "main")}`;
  const [done, setDone] = useState(false);
  // A Claude account from Settings signs in for a year by default; only the ordinary sign-in works with Claude in Chrome.
  const offersChrome = engine === "claude" && Boolean(account) && account !== "main";
  const [keepChrome, setKeepChrome] = useState(offersChrome && wantsChrome);
  const { login, error, isStarting, start, input, release } = useEngineLogin({ api, base, isEager: true, keepChrome, onConnected: () => { setDone(true); onConnected?.(); } });
  // Also runs when the option changes: the sign-in restarts.
  useEffect(() => { void start(); }, [start]);
  async function close() {
    if (!done && login) await release();
    onClose();
  }
  return <Modal open size="sm" icon="lock" title={tr("signIn.title", name)} description={done ? null : tr("signIn.intro")} onClose={close} className="sign-in-modal"
    actions={done ? [{ label: tr("common.close"), variant: "primary", onClick: onClose, autoFocus: true }] : undefined}>
    {offersChrome && !done && <label className="checkbox-option">
      <input type="checkbox" checked={keepChrome} disabled={isStarting} onChange={(event) => setKeepChrome(event.target.checked)}/>
      <span>{tr("signIn.keepChrome")}</span>
    </label>}
    {done ? <p className="sign-in-modal-done" role="status"><AppIcon name="check" size={16}/>{tr("signIn.connected", name)}</p>
      : error ? <div className="setup-login danger" role="alert">
        <p><strong>{error}</strong></p>
        <div className="setup-login-actions"><button type="button" className="primary" onClick={start}>{tr("common.retry")}</button></div>
      </div>
      : login && <LoginPanel key={String(keepChrome)} login={login} onInput={input} onRetry={start} onCancel={close}/>}
  </Modal>;
}
