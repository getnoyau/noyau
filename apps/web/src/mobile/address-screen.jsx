// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr } from "../i18n.js";
import { addressFromInput, wireGuardConfigured } from "../native-connection.js";

// The address typed by hand, and what is rarely needed: the built-in home address and its CA.
export function AddressScreen({ server, store, home, platform, onSubmit, onShareCertificate, onBack, error }) {
  const [value, setValue] = useState(server.replace(/^https:\/\//, ""));
  const [wireGuard, setWireGuard] = useState(null);
  const wireGuardOn = wireGuard ?? wireGuardConfigured(addressFromInput(value));

  return <>
    <header className="native-welcome__head"><h1>{tr("mobile.otherAddress")}</h1></header>
    <form className="native-welcome__stack" noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(addressFromInput(value), store ? undefined : { wireGuard: wireGuardOn }); }}>
      <input id="native-server" className="native-welcome__input" aria-label={tr("mobile.enterServerAddress")} type="url" inputMode="url" value={value} onChange={(event) => { setValue(event.target.value); setWireGuard(null); }} placeholder="10.8.0.4:4242" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      {error && <p className="native-welcome__error" role="alert">{error}</p>}
      {!store && <label className="native-welcome__vpn"><input type="checkbox" checked={wireGuardOn} onChange={(event) => setWireGuard(event.target.checked)} />{tr("mobile.iUseWireguardReachServer")}</label>}
      <button type="submit" className="native-welcome__primary" disabled={!value.trim()}>{tr("common.connect")}</button>
      <button type="button" className="native-welcome__secondary" onClick={onBack}>{tr("common.back")}</button>
    </form>
    {home?.homeUrl && home.homeUrl !== server && <button type="button" className="native-welcome__inline" onClick={() => onSubmit(home.homeUrl)}>{tr("mobile.useHomeAddress")}</button>}
    {home?.hasCertificate && home.homeUrl === server && <details className="native-welcome__help"><summary>{tr("mobile.cantConnectSecurely")}</summary><p>{tr("mobile.newDevicePublicCertificate")}{" "}<strong>{tr("mobile.noyauLocalCa")}</strong>{" "}{tr("mobile.mayNeededInstallOnlyIf")}</p>{home.caFingerprint && <small>{tr("mobile.sha256Fingerprint")}{" "}{home.caFingerprint}</small>}<button type="button" onClick={onShareCertificate}>{tr("mobile.shareNoyauCertificate")}</button><p>{platform === "ios" ? tr("mobile.saveCertificateFilesOpenThen") : tr("mobile.saveCertificateThenInstallAndroid")}{" "}{tr("mobile.comeBackHereCheckAgain")}</p></details>}
  </>;
}
