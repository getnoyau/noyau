// SPDX-License-Identifier: AGPL-3.0-only
// Guided sign-in of one engine account in a window: link, code to paste, result. Never a command to run in a terminal.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./setup-guide.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { LoginPanel } from "./setup-accounts.jsx";
import { Modal } from "./ui/modal.jsx";

const ACTIVE = new Set(["starting", "waiting", "retrying"]);

export function SignInModalInner({ api, engine, account = "main", name, wantsChrome = false, onClose, onConnected }) {
  const base = `/api/setup/accounts/${encodeURIComponent(engine)}/${encodeURIComponent(account || "main")}`;
  const [login, setLogin] = useState({ state: "starting" });
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  // A Claude account from Settings signs in for a year by default; only the ordinary sign-in works with Claude in Chrome.
  const offersChrome = engine === "claude" && Boolean(account) && account !== "main";
  const [keepChrome, setKeepChrome] = useState(offersChrome && wantsChrome);
  const [preparing, setPreparing] = useState(true);
  // Changing the option restarts the sign-in: answers about the previous one are ignored.
  const attempt = useRef(0);
  const live = useRef(true);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  useEffect(() => () => { live.current = false; }, []);
  const finish = useCallback(() => { setDone(true); setLogin(null); onConnectedRef.current?.(); }, []);
  const start = useCallback(async () => {
    const current = ++attempt.current;
    const stale = () => !live.current || current !== attempt.current;
    setError(""); setDone(false); setLogin({ state: "starting" }); setPreparing(true);
    try {
      const next = (await api(`${base}/login`, { method: "POST", ...(keepChrome ? { body: JSON.stringify({ keepChrome }) } : {}) })).login;
      if (stale()) return;
      if (next?.state === "connected") finish(); else setLogin(next);
    } catch (failure) { if (!stale()) { setLogin(null); setError(failure.message); } }
    finally { if (!stale()) setPreparing(false); }
  }, [api, base, finish, keepChrome]);
  useEffect(() => { void start(); }, [start]);
  const active = ACTIVE.has(login?.state);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(async () => {
      const current = attempt.current;
      const next = await api(`${base}/login`).catch(() => null);
      if (!live.current || current !== attempt.current || !next?.login) return;
      if (next.login.state === "connected") finish(); else setLogin(next.login);
    }, 1500);
    return () => clearInterval(timer);
  }, [active, api, base, finish]);
  async function input(payload) {
    const current = attempt.current;
    const next = (await api(`${base}/login/input`, { method: "POST", body: JSON.stringify(payload) })).login;
    if (current !== attempt.current) return;
    if (next?.state === "connected") finish(); else setLogin(next);
  }
  async function close() {
    if (!done && login) await api(`${base}/login`, { method: "DELETE" }).catch(() => {});
    onClose();
  }
  return <Modal open size="sm" icon="lock" title={tr("signIn.title", name)} description={done ? null : tr("signIn.intro")} onClose={close} className="sign-in-modal"
    actions={done ? [{ label: tr("common.close"), variant: "primary", onClick: onClose, autoFocus: true }] : undefined}>
    {offersChrome && !done && <label className="checkbox-option">
      <input type="checkbox" checked={keepChrome} disabled={preparing} onChange={(event) => setKeepChrome(event.target.checked)}/>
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
