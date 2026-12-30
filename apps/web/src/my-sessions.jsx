// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { compactRelativeTime } from "./shell/relative-time.js";
import { deviceLabel } from "./admin-format.js";
import { useIdentityPrompt } from "./identity-prompt.jsx";

// My signed-in devices: each account sees and closes its own sessions, never anyone else's.
const ago = (value) => (value ? compactRelativeTime(value, Date.now(), LOCALE, { now: tr("common.justNow"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") }) : "");

export function MySessions({ api }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState("");
  const [armed, setArmed] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmed, identityDialog] = useIdentityPrompt(api);
  const load = useCallback(async () => {
    try { setSessions((await api("/api/auth/sessions"))?.sessions || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  const act = async (key, work) => {
    if (armed !== key) { setArmed(key); return; }
    setArmed(""); setError(""); setNotice("");
    try { await work(); await load(); } catch (failure) { setError(failure.message); }
  };
  const notMe = (session) => act(`not-me:${session.id}`, async () => {
    const isDone = await confirmed((proof) => api(`/api/auth/devices/${encodeURIComponent(session.deviceId)}/not-me`, { method: "POST", body: JSON.stringify(proof) }));
    if (isDone) setNotice(tr("deviceApproval.notMeDone"));
  });
  if (!sessions) return error ? <p className="form-error" role="alert">{error}</p> : null;
  const others = sessions.filter((session) => !session.current);
  const list = <ul className="nymy-list">
    {sessions.map((session) => <li key={session.id}>
      <span><strong>{deviceLabel(session.device, tr)}{session.current && <em>{tr("common.device")}</em>}</strong><small>{[session.address, tr("common.active2", ago(session.lastSeenAt)), session.remember ? tr("common.remembered30Days") : tr("common.12Hours")].filter(Boolean).join(" · ")}</small></span>
      {!session.current && session.deviceId && <button type="button" className={`ghost${armed === `not-me:${session.id}` ? " danger" : ""}`} onBlur={() => setArmed("")} onClick={() => notMe(session)}>{armed === `not-me:${session.id}` ? tr("deviceApproval.notMeConfirm") : tr("deviceApproval.notMe")}</button>}
      {!session.current && <button type="button" className={`ghost${armed === session.id ? " danger" : ""}`} onBlur={() => setArmed("")} onClick={() => act(session.id, () => confirmed((proof) => api(`/api/auth/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE", body: JSON.stringify(proof) })))}>{armed === session.id ? tr("deviceApproval.notMeConfirm") : tr("common.signOut")}</button>}
    </li>)}
  </ul>;
  return <>
    {identityDialog}
    <article className="nymy-head"><span className="setting-symbol" aria-hidden="true">⌂</span><div><strong>{tr("common.signedDevices")}</strong><small>{others.length === 0 ? tr("common.noOtherDeviceSignedAccount") : others.length === 1 ? tr("common.1OtherDeviceSignedAccount") : tr("common.otherDevicesSignedAccount", others.length)}</small></div>
      {others.length > 0 && <button type="button" className={`ghost${armed === "all" ? " danger" : ""}`} onBlur={() => setArmed("")} onClick={() => act("all", () => confirmed((proof) => api("/api/auth/sessions/sign-out-others", { method: "POST", body: JSON.stringify(proof) })))}>{armed === "all" ? tr("common.confirm") : tr("common.signOutOthers")}</button>}
    </article>
    <article className="nymy-row">
      {sessions.length > 4
        ? <details className="nymy-devices-drawer"><summary>{tr("common.showAll", sessions.length)}</summary>{list}</details>
        : list}
      {notice && <p className="form-success" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </article>
  </>;
}
