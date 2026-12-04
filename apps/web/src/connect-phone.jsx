// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./connect-phone.css";

// Réglages › Connecter un téléphone : chaque compte ouvre sa propre fenêtre de 2 minutes ; le téléphone trouvé sur le
// Wi-Fi n'est relié qu'à ce compte, après comparaison du code et « Autoriser » ici. QR code en second choix.
const ERRORS = {
  "window-busy": "Another account is already connecting a phone. Try again in two minutes.",
  "pairing-disabled": "Wi-Fi pairing is turned off by an administrator.",
  "request-pending": "A phone is already waiting for your answer.",
  unknown: "This request has expired.",
};
const message = (failure) => (ERRORS[failure?.body?.code || failure?.code] ? tr(ERRORS[failure?.body?.code || failure?.code]) : failure?.message || tr("common.actionFailed"));
const formatCode = (code) => `${String(code).slice(0, 3)} ${String(code).slice(3)}`;
const remaining = (until, now) => {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function Qr({ value }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [value]);
  return <div className="nycp-qr" role="img" aria-label={tr("common.qrCode", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

// Escape, the backdrop and the close button all refuse: the phone is never left waiting on a dismissed window.
function Approval({ request, busy, onDecide }) {
  return <Modal onClose={() => onDecide(false)} size="sm" className="nycp-modal" dismissible={!busy} icon="phone"
    title={tr("connect.phoneWantsConnect")} titleId="nycp-modal-title" description={tr("connect.checkPhoneShowsSameCode")}
    actions={[
      { key: "no", label: tr("common.decline"), onClick: () => onDecide(false), disabled: busy },
      { key: "yes", variant: "primary", label: tr("connect.allow"), onClick: () => onDecide(true), disabled: busy, busy },
    ]}>
    <p className="nycp-code" aria-label={tr("common.code2", request.code.split("").join(" "))}>{formatCode(request.code)}</p>
    <p className="nycp-device">{request.device}</p>
  </Modal>;
}

export default function ConnectPhone({ api, onPaired = () => {} }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const device = useRef("");

  const load = useCallback(async () => {
    try { setStatus(await api("/api/pairing/window")); } catch (failure) { setError(message(failure)); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  const open = Boolean(status?.window || status?.request);
  useEffect(() => {
    if (!open) return undefined;
    const poll = setInterval(() => { void load(); }, 1500);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, [open, load]);
  // The window closed on its own after one approval or the 2-minute limit.
  useEffect(() => { if (status?.request?.device) device.current = status.request.device; }, [status?.request?.device]);

  const act = async (work) => {
    setBusy(true); setError("");
    try { await work(); } catch (failure) { setError(message(failure)); }
    setBusy(false);
  };
  const start = () => act(async () => { setDone(""); setStatus(await api("/api/pairing/window", { method: "POST" })); setNow(Date.now()); });
  const cancel = () => act(async () => setStatus(await api("/api/pairing/window", { method: "DELETE" })));
  const decide = (approve) => act(async () => {
    await api("/api/pairing/decide", { method: "POST", body: JSON.stringify({ pairingId: status.request.id, approve }) });
    setDone(approve ? tr("connect.connectedAccount", device.current || tr("connect.phone")) : tr("connect.requestDeclined"));
    if (approve) onPaired();
    await load();
  });

  if (!status) return error ? <article className="nycp-row"><p className="form-error" role="alert">{error}</p></article> : null;
  const request = status.request;
  const link = status.link?.qr || status.link?.url;
  // Until restarted on the network, no phone on the Wi-Fi can find this computer: the code flow is hidden, the QR stays.
  const offLan = status.listen && !status.listen.lan;
  const openLan = () => act(async () => { await api("/api/exposure/listen", { method: "PUT", body: JSON.stringify({ lan: true }) }); await load(); });
  const waitingText = request?.state === "committed" ? tr("connect.phoneConnecting") : tr("common.waitingPhone");

  return <>
    <article className="nycp-head" data-testid="connect-phone">
      <span className="setting-symbol" aria-hidden="true"><AppIcon name="phone" /></span>
      <div>
        <strong>{tr("connect.connectPhone")}</strong>
        <small>{status.enabled ? tr("connect.sameWiFiNoyauApp") : tr("connect.wiFiPairingTurnedOff")}</small>
      </div>
      <span className="nycp-buttons">
        {link && <button type="button" className="ghost" aria-expanded={showQr} onClick={() => setShowQr((value) => !value)}>{showQr ? tr("connect.hideQr") : tr("connect.qrCode")}</button>}
        {status.enabled && !offLan && !open && <button type="button" className="primary" disabled={busy || status.busy} onClick={start}>{tr("common.connect")}</button>}
      </span>
    </article>
    {offLan && <article className="nycp-row nycp-offlan" data-testid="connect-phone-offlan">
      <p className="nycp-note">{status.listen.nextLan ? <>{tr("common.savedRestartNoyauApply")} <code>{status.listen.restartCommand}</code></> : tr("connect.noyauOnlyListensComputerPhone")}</p>
      {!status.listen.nextLan && (status.admin && !status.listen.lockedByEnv
        ? <button type="button" className="primary" disabled={busy} onClick={openLan}>{tr("common.openLocalNetwork")}</button>
        : <small className="nycp-note">{status.admin ? tr("common.setEnvironmentVariableChangeChange") : tr("connect.askAdministratorOpenNoyauLocal")}</small>)}
    </article>}
    {(open || showQr || done || error || status.busy) && <article className="nycp-row">
      {open && <div className="nycp-wait" role="status">
        <span className="nycp-spinner" aria-hidden="true" />
        <div>
          <strong>{waitingText}</strong>
          <small>{tr("connect.phoneOpenNoyauAppTap")}</small>
        </div>
        <span className="nycp-timer" aria-label={tr("connect.timeLeft")}>{remaining(request?.expiresAt || status.window?.expiresAt || now, now)}</span>
        <button type="button" className="ghost" disabled={busy} onClick={cancel}>{tr("common.cancel")}</button>
      </div>}
      {status.busy && !open && <p className="nycp-note">{tr("connect.anotherAccountAlreadyConnectingPhone")}</p>}
      {showQr && link && <div className="nycp-qr-block">
        <Qr value={link} />
        <div>
          <strong>{tr("connect.scanQrCodeApp")}</strong>
          <small>{tr("connect.noyauAppScanQrCode")}</small>
          <code>{status.link.url}</code>
        </div>
      </div>}
      {done && <p className="form-success" role="status">{done}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </article>}
    {request?.state === "awaiting" && request.code && <Approval request={request} busy={busy} onDecide={decide} />}
  </>;
}
