// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";

// Lecture d'un QR code à la caméra arrière, décodé sur l'appareil (jsQR chargé à la demande) ; rien n'est envoyé.
export function QrScanner({ onResult, onClose, media = globalThis.navigator?.mediaDevices }) {
  const video = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stream = null; let frame = 0; let stopped = false;
    const canvas = document.createElement("canvas"); const context = canvas.getContext("2d", { willReadFrequently: true });
    (async () => {
      if (!media?.getUserMedia) { setError(tr("La caméra n'est pas disponible sur cet appareil. Saisissez l'adresse à la place.")); return; }
      try {
        const [{ default: jsQR }, camera] = await Promise.all([import("jsqr"), media.getUserMedia({ video: { facingMode: "environment" }, audio: false })]);
        stream = camera;
        if (stopped) return;
        const element = video.current; element.srcObject = camera; await element.play().catch(() => {});
        const scan = () => {
          if (stopped) return;
          if (element.videoWidth) {
            const width = Math.min(element.videoWidth, 720); const height = Math.round(element.videoHeight * width / element.videoWidth);
            canvas.width = width; canvas.height = height; context.drawImage(element, 0, 0, width, height);
            const code = jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: "attemptBoth" });
            if (code?.data) { stopped = true; onResult(code.data); return; }
          }
          frame = requestAnimationFrame(scan);
        };
        scan();
      } catch (reason) {
        setError(reason?.name === "NotAllowedError" ? tr("Accès à la caméra refusé. Autorisez-le dans les réglages du téléphone, ou saisissez l'adresse.") : tr("Impossible d'ouvrir la caméra. Saisissez l'adresse à la place."));
      }
    })();
    return () => { stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach((track) => track.stop()); };
  }, [media, onResult]);
  return <div className="native-scan" role="dialog" aria-modal="true" aria-label={tr("Scanner le QR code")}>
    <video ref={video} playsInline muted aria-hidden="true" />
    <div className="native-scan__frame" aria-hidden="true" />
    <div className="native-scan__panel">
      <p role="status">{error || tr("Visez le QR code affiché sur l'ordinateur : Noyau › Administration › Accès depuis l'extérieur.")}</p>
      <button type="button" onClick={onClose}>{tr("Annuler")}</button>
    </div>
  </div>;
}
