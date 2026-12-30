// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./connect-phone.css";
import TrustCertificate from "./trust-certificate.jsx";

// Settings > Connect a phone. Nothing to open first: a phone that picks this computer makes a card appear
// (phone-approval.jsx). Here: the QR code, with the choice of the address it carries when there is a VPN.
const KINDS = { lan: "connect.addressLan", vpn: "connect.addressVpn", default: "connect.addressDefault" };

function Qr({ value }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [value]);
  return <div className="nycp-qr" role="img" aria-label={tr("common.qrCode", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export default function ConnectPhone({ api }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await api("/api/pairing/window")); } catch (failure) { setError(failure?.message || tr("common.actionFailed")); }
  }, [api]);
  // Seeing this block, or asking for the QR code, says a phone is expected: it lifts the pause that follows a refused
  // or abandoned request. Being mounted says nothing: on a wide screen Settings mounts every section, hidden.
  const resume = useCallback(async () => {
    try { await api("/api/pairing/resume", { method: "POST" }); } catch { /* an older server has no pause */ }
    await load();
  }, [api, load]);
  const [block, setBlock] = useState(null);
  const visible = useRef(false);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!block) return undefined;
    let pending = false;
    const lift = () => { if (pending && !document.hidden) { pending = false; void resume(); } };
    const observer = new IntersectionObserver(([entry]) => {
      pending = entry.isIntersecting && !visible.current;
      visible.current = entry.isIntersecting;
      lift();
    });
    observer.observe(block);
    document.addEventListener("visibilitychange", lift);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", lift); visible.current = false; };
  }, [block, resume]);
  // A request refused while the block stays on screen pauses again: it says so.
  useEffect(() => {
    const timer = setInterval(() => { if (visible.current && !document.hidden) void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  if (!status) return error ? <article className="nycp-row"><p className="form-error" role="alert">{error}</p></article> : null;
  const choices = status.link?.choices || [];
  const shown = choices.find((choice) => choice.url === address) || choices[0] || status.link;
  const link = shown?.qr || shown?.url;
  // Until restarted on the network, no phone on the Wi-Fi can find this computer.
  const offLan = status.listen && !status.listen.lan;
  const openLan = async () => {
    setBusy(true); setError("");
    try { await api("/api/exposure/listen", { method: "PUT", body: JSON.stringify({ lan: true }) }); await load(); } catch (failure) { setError(failure?.message || tr("common.actionFailed")); }
    setBusy(false);
  };

  return <>
    <article ref={setBlock} className="nycp-head" data-testid="connect-phone">
      <span className="setting-symbol" aria-hidden="true"><AppIcon name="phone" /></span>
      <div>
        <strong>{tr("connect.connectPhone")}</strong>
        <small>{status.enabled ? tr("connect.tapThisComputerThenAllow") : tr("connect.wifiOffUseQr")}</small>
      </div>
      <span className="nycp-buttons">
        {link && <button type="button" className="ghost" aria-expanded={showQr} onClick={() => { if (!showQr) void resume(); setShowQr((value) => !value); }}>{showQr ? tr("connect.hideQr") : tr("connect.qrCode")}</button>}
      </span>
    </article>
    {status.paused && <article className="nycp-row nycp-offlan">
      <p className="nycp-note">{tr("connect.requestsPaused")}</p>
      <button type="button" className="ghost" onClick={resume}>{tr("connect.allowRequests")}</button>
    </article>}
    {offLan && <article className="nycp-row nycp-offlan" data-testid="connect-phone-offlan">
      <p className="nycp-note">{status.listen.nextLan ? <>{tr("common.savedRestartNoyauApply")} <code>{status.listen.restartCommand}</code></> : tr("connect.noyauOnlyListensComputerPhone")}</p>
      {!status.listen.nextLan && (status.admin && !status.listen.lockedByEnv
        ? <button type="button" className="primary" disabled={busy} onClick={openLan}>{tr("common.openLocalNetwork")}</button>
        : <p className="nycp-note nycp-next">{status.admin ? tr("common.setEnvironmentVariableChangeChange") : tr("connect.askAdministratorOpenNoyauLocal")}</p>)}
    </article>}
    {(showQr || error) && <article className="nycp-row">
      {showQr && link && <div className="nycp-qr-block">
        <Qr value={link} />
        <div>
          <strong>{tr("connect.scanLine")}</strong>
          {choices.length > 1
            ? <select className="nycp-address" aria-label={tr("connect.addressInQr")} value={shown.url} onChange={(event) => setAddress(event.target.value)}>
              {choices.map((choice) => <option key={choice.url} value={choice.url}>{tr(KINDS[choice.kind])} · {choice.url.replace(/^https:\/\//, "")}</option>)}
            </select>
            : <code>{shown.url}</code>}
        </div>
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </article>}
    <TrustCertificate />
  </>;
}
