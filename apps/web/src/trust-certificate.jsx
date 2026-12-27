// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { askVersion } from "./server-link.js";
import "./trust-certificate.css";

// Settings > Connect a phone: trusting Noyau's own authority once ends the certificate warnings for good.
// The person installs it; Noyau only explains and checks.
const SYSTEMS = { ios: "iPhone / iPad", android: "Android", mac: "macOS", windows: "Windows" };
const STEPS = {
  ios: ["trust.iosDownload", "trust.iosInstall", "trust.iosEnable", "trust.reopen"],
  android: ["trust.download", "trust.androidInstall", "trust.androidFirefox", "trust.reopen"],
  mac: ["trust.download", "trust.macOpen", "trust.macTrust", "trust.reopen"],
  windows: ["trust.download", "trust.windowsInstall", "trust.windowsStore", "trust.reopen"],
};

export function systemOf({ userAgent = "", maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return /Windows/.test(userAgent) ? "windows" : "mac";
}

// Browsers fetch a service worker only over a certificate they trust: an exception accepted by hand is not enough.
export async function checkTrust({ ask = askVersion, workers = globalThis.navigator?.serviceWorker, isSecure = globalThis.isSecureContext } = {}) {
  if (!isSecure || !workers) return "unknown";
  try { if (!(await ask()).ok) return "unknown"; } catch { return "unknown"; }
  try { await (await workers.register("/sw.js")).update(); return "trusted"; } catch { return "untrusted"; }
}

export default function TrustCertificate() {
  const [isLocal, setIsLocal] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [system, setSystem] = useState(() => systemOf(navigator));
  const [result, setResult] = useState("");

  // Only where Noyau issued the certificate itself: otherwise there is nothing to install.
  useEffect(() => {
    let gone = false;
    fetch("/noyau-ca.cer", { method: "HEAD", cache: "no-store" })
      .then((response) => { if (!gone && response.ok && /x509/.test(response.headers.get("content-type") || "")) setIsLocal(true); })
      .catch(() => {});
    return () => { gone = true; };
  }, []);

  if (!isLocal) return null;
  const check = async () => { setResult("checking"); setResult(await checkTrust()); };
  return <>
    <article className="nycp-head nytc-head" data-testid="trust-certificate">
      <span className="setting-symbol" aria-hidden="true"><AppIcon name="lock" /></span>
      <div><strong>{tr("trust.title")}</strong><small>{tr("trust.lead")}</small></div>
      <span className="nycp-buttons"><button type="button" className="ghost" aria-expanded={isOpen} onClick={() => setIsOpen((value) => !value)}>{isOpen ? tr("trust.hide") : tr("trust.show")}</button></span>
    </article>
    {isOpen && <article className="nycp-row nytc">
      <p className="nycp-note">{tr("trust.where")}</p>
      <select className="nycp-address" aria-label={tr("trust.system")} value={system} onChange={(event) => { setSystem(event.target.value); setResult(""); }}>
        {Object.entries(SYSTEMS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <ol className="nytc-steps">{STEPS[system].map((key) => <li key={key}>{tr(key)}</li>)}</ol>
      <div className="nytc-actions">
        <a className="button primary" href="/noyau-ca.cer">{tr("trust.getCertificate")}</a>
        <button type="button" className="ghost" disabled={result === "checking"} onClick={check}>{tr("trust.check")}</button>
      </div>
      {result && result !== "checking" && <p className={`nytc-result nytc-${result}`} role="status">{tr(`trust.result.${result}`)}</p>}
    </article>}
  </>;
}
