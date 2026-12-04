// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { FINGERPRINT_CHECK_LENGTH, allowPlain, fingerprintMatches, homeE2eState, isHomeServer, onHomeE2e, pinnedFingerprint, plainUntil, trustHomeKey } from "./noyau-home-e2e.js";
import { keyFingerprint } from "../../../packages/shared/noyau-home-protocol.js";
import { tr } from "./i18n.js";

const FATAL = new Set(["key-mismatch", "bad-signature"]);

// Native app, Noyau Connect server: end-to-end channel state, pinned key, and the explicit choices (new key, plaintext).
export function HomeE2eStatus({ server, onRetry = () => {} }) {
  const home = isHomeServer(server);
  const [state, setState] = useState(() => homeE2eState(server));
  const [pinned, setPinned] = useState("");
  const [presented, setPresented] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!home) return undefined;
    const origin = new URL(server).origin;
    setState(homeE2eState(origin));
    const refresh = () => pinnedFingerprint(origin).then(setPinned, () => setPinned(""));
    refresh();
    return onHomeE2e((next) => { if (next?.origin === origin) { setState(next); refresh(); } });
  }, [server, home]);
  useEffect(() => {
    setTyped("");
    if (!state.presentedKey) { setPresented(""); return; }
    keyFingerprint(state.presentedKey).then(setPresented, () => setPresented(""));
  }, [state.presentedKey]);
  if (!home) return null;
  const retry = () => { onRetry(); };
  const fingerprint = state.fingerprint || pinned;

  if (state.status === "error" && FATAL.has(state.code)) return <div className="native-welcome__help nh-e2e-status" data-state="blocked">
    <strong>{tr("noyau.machineKeyChangedConnectionBlocked")}</strong>
    <p>{tr("noyau.machineNoLongerPresentsKey")}</p>
    {pinned && <small>{tr("noyau.rememberedFingerprint")} <code>{pinned}</code></small>}
    {state.code === "key-mismatch" && presented && <>
      <p className="nh-e2e-fingerprint">{tr("noyau.newFingerprintPresented")} <code>{presented}</code></p>
      <label className="nh-e2e-check">
        <span>{tr("noyau.ifReallyMachineTypeFirst", FINGERPRINT_CHECK_LENGTH)}</span>
        <input value={typed} onChange={(event) => setTyped(event.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} inputMode="text" maxLength={12} aria-label={tr("noyau.startMachinesFingerprint")} />
      </label>
      <button type="button" disabled={!fingerprintMatches(presented, typed)} onClick={async () => { if (await trustHomeKey(server, state.presentedKey, typed)) retry(); }}>{tr("noyau.trustNewKey")}</button>
    </>}
  </div>;

  if (state.plainAllowed && state.status !== "e2e") return <div className="native-welcome__help nh-e2e-status" data-state="plain">
    <strong>{tr("noyau.withoutEndEndEncryption")}</strong>
    <p>{tr("noyau.choseContinueWithoutEncryptionMachine", new Date(plainUntil(server) || Date.now()).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }))}</p>
    <button type="button" onClick={() => { allowPlain(server, false); retry(); }}>{tr("noyau.retryEndEndEncryption")}</button>
  </div>;

  if (state.status === "error") return <div className="native-welcome__help nh-e2e-status" data-state="unavailable">
    <strong>{tr("noyau.endEndEncryptionUnavailable")}</strong>
    <p>{tr("noyau.machineDoesNotAnswerEncrypted")}</p>
    <div className="nh-e2e-actions">
      <button type="button" onClick={retry}>{tr("common.retry")}</button>
      <button type="button" onClick={() => { allowPlain(server, true); retry(); }}>{tr("noyau.continueWithoutEncryption24H")}</button>
    </div>
  </div>;

  return <p className="native-welcome__hint nh-e2e-status" data-state={state.status === "e2e" ? "e2e" : "pending"}>
    {state.status === "e2e" ? tr("noyau.endEndEncryptedNoyauRelay") : tr("noyau.endEndEncryptionMachine")}
    {fingerprint && <><br />{tr("noyau.fingerprint2")} <code>{fingerprint}</code></>}
  </p>;
}
