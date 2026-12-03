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
  "window-busy": "Un autre compte connecte déjà un téléphone. Réessaie dans deux minutes.",
  "pairing-disabled": "La connexion par le Wi-Fi est désactivée par un administrateur.",
  "request-pending": "Un téléphone attend déjà ta réponse.",
  unknown: "Cette demande a expiré.",
};
const message = (failure) => (ERRORS[failure?.body?.code || failure?.code] ? tr(ERRORS[failure?.body?.code || failure?.code]) : failure?.message || tr("Action impossible."));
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
  return <div className="nycp-qr" role="img" aria-label={tr("QR code vers {0}", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

// Escape, the backdrop and the close button all refuse: the phone is never left waiting on a dismissed window.
function Approval({ request, busy, onDecide }) {
  return <Modal onClose={() => onDecide(false)} size="sm" className="nycp-modal" dismissible={!busy} icon="phone"
    title={tr("Un téléphone veut se connecter")} titleId="nycp-modal-title" description={tr("Vérifie que le même code s'affiche sur le téléphone. S'il est différent, refuse.")}
    actions={[
      { key: "no", label: tr("Refuser"), onClick: () => onDecide(false), disabled: busy },
      { key: "yes", variant: "primary", label: tr("Autoriser"), onClick: () => onDecide(true), disabled: busy, busy },
    ]}>
    <p className="nycp-code" aria-label={tr("Code {0}", request.code.split("").join(" "))}>{formatCode(request.code)}</p>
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
    setDone(approve ? tr("{0} est connecté à ton compte.", device.current || tr("Le téléphone")) : tr("Demande refusée."));
    if (approve) onPaired();
    await load();
  });

  if (!status) return error ? <article className="nycp-row"><p className="form-error" role="alert">{error}</p></article> : null;
  const request = status.request;
  const link = status.link?.qr || status.link?.url;
  // Until restarted on the network, no phone on the Wi-Fi can find this computer: the code flow is hidden, the QR stays.
  const offLan = status.listen && !status.listen.lan;
  const openLan = () => act(async () => { await api("/api/exposure/listen", { method: "PUT", body: JSON.stringify({ lan: true }) }); await load(); });
  const waitingText = request?.state === "committed" ? tr("Un téléphone se connecte…") : tr("En attente d'un téléphone…");

  return <>
    <article className="nycp-head" data-testid="connect-phone">
      <span className="setting-symbol" aria-hidden="true"><AppIcon name="phone" /></span>
      <div>
        <strong>{tr("Connecter un téléphone")}</strong>
        <small>{status.enabled ? tr("Sur le même Wi-Fi, l'application Noyau trouve cet ordinateur : tu compares un code et tu autorises ici.") : tr("La connexion par le Wi-Fi est désactivée par un administrateur. Le QR code reste disponible.")}</small>
      </div>
      <span className="nycp-buttons">
        {link && <button type="button" className="ghost" aria-expanded={showQr} onClick={() => setShowQr((value) => !value)}>{showQr ? tr("Masquer le QR") : tr("QR code")}</button>}
        {status.enabled && !offLan && !open && <button type="button" className="primary" disabled={busy || status.busy} onClick={start}>{tr("Connecter")}</button>}
      </span>
    </article>
    {offLan && <article className="nycp-row nycp-offlan" data-testid="connect-phone-offlan">
      <p className="nycp-note">{status.listen.nextLan ? <>{tr("Enregistré. Redémarre Noyau pour appliquer :")} <code>{status.listen.restartCommand}</code></> : tr("Noyau n'écoute que cet ordinateur : le téléphone ne peut pas le trouver sur le Wi-Fi.")}</p>
      {!status.listen.nextLan && (status.admin && !status.listen.lockedByEnv
        ? <button type="button" className="primary" disabled={busy} onClick={openLan}>{tr("Ouvrir au réseau local")}</button>
        : <small className="nycp-note">{status.admin ? tr("Fixé par une variable d'environnement : modifie-la pour changer ce réglage.") : tr("Demande à un administrateur d'ouvrir Noyau au réseau local.")}</small>)}
    </article>}
    {(open || showQr || done || error || status.busy) && <article className="nycp-row">
      {open && <div className="nycp-wait" role="status">
        <span className="nycp-spinner" aria-hidden="true" />
        <div>
          <strong>{waitingText}</strong>
          <small>{tr("Sur le téléphone, ouvre l'application Noyau et touche « Connecter » sous le nom de cet ordinateur.")}</small>
        </div>
        <span className="nycp-timer" aria-label={tr("Temps restant")}>{remaining(request?.expiresAt || status.window?.expiresAt || now, now)}</span>
        <button type="button" className="ghost" disabled={busy} onClick={cancel}>{tr("Annuler")}</button>
      </div>}
      {status.busy && !open && <p className="nycp-note">{tr("Un autre compte connecte déjà un téléphone. Réessaie dans deux minutes.")}</p>}
      {showQr && link && <div className="nycp-qr-block">
        <Qr value={link} />
        <div>
          <strong>{tr("Ou scanne ce QR code avec l'application")}</strong>
          <small>{tr("Dans l'application Noyau : « Scanner le QR code ». Tu te connectes ensuite avec ton mot de passe.")}</small>
          <code>{status.link.url}</code>
        </div>
      </div>}
      {done && <p className="form-success" role="status">{done}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </article>}
    {request?.state === "awaiting" && request.code && <Approval request={request} busy={busy} onDecide={decide} />}
  </>;
}
