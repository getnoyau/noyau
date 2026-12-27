// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AvatarFace } from "./user-avatar.jsx";
import { tr } from "./i18n.js";
import "./phone-approval.css";

// A phone asking to connect shows on every signed-in page. The person allows it by typing the last three digits the
// phone shows; this page is never told the code. A card, not a window: it takes no focus from what is being typed.
const POLL_MS = 3000;
// A card that appears under a finger must not be answered by the tap already on its way.
const ARM_MS = 1000;
export const PHONE_PAIRED_EVENT = "noyau:phone-paired";

export function PhoneApproval({ api }) {
  const [state, setState] = useState({ request: null, account: null });
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const { request, account } = state;

  const load = useCallback(async () => {
    if (document.hidden) return;
    try { const answer = await api("/api/pairing/request"); setState({ request: answer?.request || null, account: answer?.account || null }); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [load]);

  const id = request?.id;
  useEffect(() => {
    setArmed(false); setError(""); setDigits("");
    if (!id) return undefined;
    setMismatch(false);
    const timer = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(timer);
  }, [id]);

  if (!request && !mismatch) return null;
  const decide = async (approve, value) => {
    setBusy(true); setError("");
    try {
      const answer = await api("/api/pairing/decide", { method: "POST", body: JSON.stringify({ pairingId: request.id, approve, ...(approve ? { digits: value } : {}) }) });
      setState((current) => ({ ...current, request: null }));
      if (answer?.reason === "wrong-digits") setMismatch(true);
      else if (approve) window.dispatchEvent(new Event(PHONE_PAIRED_EVENT));
    } catch (failure) { setError(failure?.message || tr("common.actionFailed")); setDigits(""); await load(); }
    setBusy(false);
  };
  // The third digit sends the answer: one try.
  const type = (event) => {
    const value = event.target.value.replace(/\D/g, "").slice(0, 3);
    setDigits(value);
    if (value.length === 3) void decide(true, value);
  };

  return createPortal(<section className="phone-approval" role="dialog" aria-modal="false" aria-labelledby="phone-approval-title">
    {request ? <>
      <header role="status">
        <h2 id="phone-approval-title">{tr("connect.allowPhoneTitle")}</h2>
        <p>{request.device}</p>
      </header>
      {account && <p className="phone-approval__account">
        <span className="phone-approval__avatar" aria-hidden="true"><AvatarFace url={account.avatarUrl} name={account.name} size={64} /></span>
        <span>{tr("connect.signsInAs", account.name)}</span>
      </p>}
      <label htmlFor="phone-approval-digits">{tr("connect.typeLastDigits")}</label>
      <input id="phone-approval-digits" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={3} value={digits} onChange={type} disabled={busy || !armed} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="button" className="ny-btn ny-btn--secondary" disabled={busy || !armed} onClick={() => decide(false)}>{tr("connect.notMyPhone")}</button>
    </> : <>
      <header><h2 id="phone-approval-title">{tr("connect.requestRefused")}</h2></header>
      <p role="alert">{tr("connect.digitsMismatch")}</p>
      <button type="button" className="ny-btn ny-btn--secondary" onClick={() => setMismatch(false)}>{tr("common.close")}</button>
    </>}
  </section>, document.body);
}
