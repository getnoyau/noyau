// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { DeviceFacts } from "../device-approval.jsx";
import { tr } from "../i18n.js";
import { isNative } from "../native-mobile.js";
import { passkeysUsable } from "../passkeys/passkey-client.js";
import { PasskeyLoginButton } from "../passkeys/passkey-ui.jsx";

// The new device waits here. The server gives the same answers whatever was typed, so no text may say the password was right.
const POLL_MS = 3000;
const LONGEST_WAIT_MS = 10 * 60_000;
const STORAGE_KEY = "noyau:device-approval";
const isWaiting = (value) => Boolean(value?.status === "approval" && value.request && value.code && value.expiresAt > Date.now());

export function keepWaiting(value) {
  try { if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value)); else sessionStorage.removeItem(STORAGE_KEY); } catch { /* lost on reload, nothing else */ }
}
/** A page loaded again finds its own request. Never read from the address: a link could show somebody else's code here. */
export function readWaiting() {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
    return isWaiting(value) ? value : null;
  } catch { return null; }
}
/** After a single sign-on: the request this browser opened, handed over once by the server. */
export async function resumeWaiting() {
  try {
    const response = await fetch("/api/auth/device-approval/resume", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const { waiting } = response.ok ? await response.json() : {};
    if (!isWaiting(waiting)) return null;
    keepWaiting(waiting);
    return waiting;
  } catch { return null; }
}

const clock = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

export function DeviceWaiting({ waiting, api, Shell, onApproved, onPasskey, onLeave }) {
  const [now, setNow] = useState(Date.now);
  const [hasExpired, setHasExpired] = useState(false);
  const { request } = waiting;
  useEffect(() => {
    if (hasExpired) return undefined;
    let isOver = false; let timer = null;
    const poll = async () => {
      let answer = null;
      try { answer = await api("/api/auth/device-approval", { method: "POST", quiet: true, body: JSON.stringify({ request }) }); } catch { /* the next poll retries */ }
      if (isOver) return;
      if (answer?.status === "approved") { keepWaiting(null); onApproved(answer); return; }
      if (answer?.status === "expired") { keepWaiting(null); setHasExpired(true); return; }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    const clockTimer = setInterval(() => setNow(Date.now()), 1000);
    return () => { isOver = true; clearTimeout(timer); clearInterval(clockTimer); };
  }, [request, hasExpired]);
  const leave = () => { keepWaiting(null); onLeave(); };

  if (hasExpired) return <Shell>
    <h1>{tr("deviceApproval.expiredTitle")}</h1>
    <p className="nyauth-lead">{tr("deviceApproval.expiredLead")}</p>
    <button type="button" className="primary wide nyauth-submit" onClick={leave}>{tr("app.backSign")}</button>
  </Shell>;
  // This device's clock may be wrong: the time shown never passes ten minutes, and only the server ends the wait.
  const left = Math.min(LONGEST_WAIT_MS, Math.max(0, waiting.expiresAt - now));
  return <Shell>
    <h1>{tr("deviceApproval.waitTitle")}</h1>
    <p className="nyauth-lead">{tr("deviceApproval.waitLead")}</p>
    <div className="nyapv-wait">
      <p className="nyapv-code" aria-label={tr("deviceApproval.codeLabel", waiting.code)}>{waiting.code}</p>
      <DeviceFacts device={waiting.device} address={waiting.address}>
        <div><dt>{tr("deviceApproval.timeLeft")}</dt><dd role="timer">{clock(left)}</dd></div>
      </DeviceFacts>
      <details className="nyapv-help">
        <summary>{tr("deviceApproval.nothingShows")}</summary>
        <ul>
          <li>{tr("deviceApproval.checkPassword")}</li>
          <li>{tr("deviceApproval.noOtherDevice")}</li>
          <li>{tr("deviceApproval.onComputer")} <code>{`noyau devices approve ${waiting.code}`}</code></li>
        </ul>
      </details>
      {passkeysUsable({ native: isNative }) && <div className="nyapv-passkey">
        <PasskeyLoginButton native={isNative} onDone={() => { keepWaiting(null); onPasskey(); }} />
        <p>{tr("deviceApproval.passkeyWhy")}</p>
      </div>}
      <button type="button" className="nyauth-link nyauth-center" onClick={leave}>{tr("app.backSign")}</button>
    </div>
  </Shell>;
}
