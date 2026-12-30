// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { deviceLabel } from "./admin-format.js";
import { LOCALE, tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./device-approval.css";

// A new device signing in from the Internet shows on every signed-in page of that account. The person compares the code,
// then allows or refuses. A notification only opens this window: it never answers.
const POLL_MS = 3000;
// A window that appears under a finger must not be answered by the tap already on its way.
const ARM_MS = 1000;
const ACCOUNT_URL = "/?view=settings&section=compte";
const REFUSED_TEXTS = { "access-key": "deviceApproval.refusedAccessKey", oidc: "deviceApproval.refusedSso" };

export function DeviceFacts({ device, address, children = null }) {
  return <dl className="nyapv-facts">
    <div><dt>{tr("deviceApproval.device")}</dt><dd>{deviceLabel(device, tr)}</dd></div>
    <div><dt>{tr("deviceApproval.from")}</dt><dd>{address || tr("deviceApproval.unknownAddress")}</dd></div>
    {children}
  </dl>;
}

export function DeviceApproval({ api }) {
  const [requests, setRequests] = useState([]);
  const [armedId, setArmedId] = useState(null);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refusedMethod, setRefusedMethod] = useState(null);
  const request = requests[0] || null;
  const id = request?.id;

  const load = useCallback(async () => {
    if (document.hidden) return;
    try { setRequests((await api("/api/auth/device-requests"))?.requests || []); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [load]);
  useEffect(() => {
    setError("");
    if (!id) return undefined;
    setRefusedMethod(null);
    const timer = setTimeout(() => setArmedId(id), ARM_MS);
    return () => clearTimeout(timer);
  }, [id]);

  const answer = async (approve) => {
    setBusy(true); setError("");
    try {
      await api("/api/auth/device-requests/answer", { method: "POST", quiet: true, body: JSON.stringify({ id, approve }) });
      if (!approve) setRefusedMethod(request.method);
      // A refusal ends every waiting request of the account.
      setRequests((current) => (approve ? current.filter((item) => item.id !== id) : []));
    } catch (failure) { setError(failure?.message || tr("common.actionFailed")); await load(); }
    setBusy(false);
  };

  if (request) {
    const isLocked = isBusy || armedId !== id;
    return <Modal size="sm" layerClassName="nyapv-layer" className="nyapv" title={tr("deviceApproval.title")} description={tr("deviceApproval.compare")} dismissible={false} hideClose
      actions={[{ label: tr("deviceApproval.refuse"), disabled: isLocked, onClick: () => answer(false) }, { label: tr("deviceApproval.allow"), variant: "primary", disabled: isLocked, onClick: () => answer(true) }]}>
      <p className="nyapv-code" aria-label={tr("deviceApproval.codeLabel", request.code)}>{request.code}</p>
      <DeviceFacts device={request.device} address={request.address}>
        <div><dt>{tr("deviceApproval.asked")}</dt><dd>{new Date(request.createdAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}</dd></div>
      </DeviceFacts>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>;
  }
  if (!refusedMethod) return null;
  const close = () => setRefusedMethod(null);
  const changePassword = () => { close(); window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: ACCOUNT_URL } })); };
  const other = REFUSED_TEXTS[refusedMethod];
  return <Modal size="sm" layerClassName="nyapv-layer" className="nyapv" title={tr("deviceApproval.refusedTitle")} hideClose onClose={close}
    actions={[{ label: tr("common.close"), onClick: close }, ...(other ? [] : [{ label: tr("deviceApproval.changePassword"), variant: "primary", onClick: changePassword }])]}>
    <p role="status">{tr(other || "deviceApproval.refusedPassword")}</p>
  </Modal>;
}
