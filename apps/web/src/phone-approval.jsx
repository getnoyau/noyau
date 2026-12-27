// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./phone-approval.css";

// A phone asking to connect shows on every signed-in page: its name, the code to compare, Allow or Deny.
const POLL_MS = 3000;
// A popup that appears under a finger must not be allowed by the tap already on its way.
const ARM_MS = 1000;
export const PHONE_PAIRED_EVENT = "noyau:phone-paired";

export function PhoneApproval({ api }) {
  const [request, setRequest] = useState(null);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (document.hidden) return;
    try { setRequest((await api("/api/pairing/request"))?.request || null); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [load]);

  const id = request?.id;
  useEffect(() => {
    setArmed(false); setError("");
    if (!id) return undefined;
    const timer = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(timer);
  }, [id]);

  if (!request) return null;
  const decide = async (approve) => {
    setBusy(true); setError("");
    try {
      await api("/api/pairing/decide", { method: "POST", body: JSON.stringify({ pairingId: request.id, approve }) });
      setRequest(null);
      if (approve) window.dispatchEvent(new Event(PHONE_PAIRED_EVENT));
    } catch (failure) { setError(failure?.message || tr("common.actionFailed")); await load(); }
    setBusy(false);
  };

  // No close button, backdrop or Escape: only an explicit answer, since a refusal blocks the phone for ten minutes.
  return <Modal onClose={() => {}} size="sm" className="phone-approval" dismissible={false} hideClose
    title={tr("connect.allowPhoneTitle")} description={request.device}
    actions={[
      { key: "no", label: tr("connect.deny"), onClick: () => decide(false), disabled: busy },
      { key: "yes", variant: "primary", label: tr("connect.allow"), onClick: () => decide(true), disabled: busy || !armed },
    ]}>
    <p className="phone-approval__code" aria-label={tr("common.code2", request.code.split("").join(" "))}>{request.code.slice(0, 3)} {request.code.slice(3)}</p>
    <p className="phone-approval__hint">{tr("connect.allowIfSameCode")}</p>
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
