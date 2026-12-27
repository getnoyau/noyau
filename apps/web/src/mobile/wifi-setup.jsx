// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, trKey } from "../i18n.js";
import { beginPairing, pairingWindowOpen, pollPairing } from "../../../../packages/shared/wifi-pairing-phone.js";
import { formatCode } from "../../../../packages/shared/wifi-pairing-protocol.js";

const PROBLEMS = {
  "no-window": trKey("misc.computerOpenNoyauSettingsMy"),
  busy: trKey("misc.anotherPhoneAlreadyConnectingTry"),
  "rate-limited": trKey("misc.tooManyAttemptsRequestWas"),
  "pairing-disabled": trKey("misc.wiFiPairingTurnedOffServer"),
  commitment: trKey("misc.inconsistentAnswerServerConnectionStopped"),
  "spki-changed": trKey("misc.serverCertificateChangedDuringConnection"),
  envelope: trKey("misc.unreadableTokenConnectionStoppedSafety"),
};
const explain = (failure) => tr(PROBLEMS[failure?.code] || trKey("misc.couldNotConnectCheckPhone"));

// Computer not ready yet (no window open, or another phone in progress): the phone waits and starts on its own.
const WAIT_CODES = new Set(["no-window", "busy"]);
const WAIT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 2000;

// Numeric comparison: the code shows on both screens; the person approves on the computer only if they match.
export function WifiPairing({ server, pairing, onPaired, onBack }) {
  const [state, setState] = useState({ step: "start" });
  const alive = useRef(true);
  const done = useRef(onPaired);
  done.current = onPaired;
  useEffect(() => {
    alive.current = true;
    let timer = null;
    const waitingSince = Date.now();
    const call = pairing.transport(server.origin);
    const stop = (failure) => { if (alive.current) setState({ step: "stopped", text: explain(failure) }); };
    const watch = (started) => async () => {
      try {
        const answer = await pollPairing({ call, pairing: started });
        if (!alive.current) return;
        if (answer.state === "pending") { timer = setTimeout(watch(started), 1500); return; }
        if (answer.state !== "approved") { setState({ step: "stopped", text: tr(answer.state === "refused" ? "Request declined on the computer." : "The request expired. Start again.") }); return; }
        setState({ step: "saving", code: started.code });
        await done.current({ origin: server.origin, spki: started.spki, token: answer.token, profile: answer.profile });
      } catch (failure) { stop(failure); }
    };
    const waitForWindow = async () => {
      try {
        const open = await pairingWindowOpen({ call });
        if (!alive.current) return;
        if (open) { setState({ step: "start" }); void start(); return; }
      } catch (failure) {
        if (!alive.current) return;
        // Server from before the waiting endpoint: keep the old instruction instead of waiting forever.
        if ([401, 404].includes(failure?.status)) { stop({ code: "no-window" }); return; }
        if (failure?.status && failure.status !== 429) { stop(failure); return; }
      }
      if (Date.now() - waitingSince >= WAIT_MS) { setState({ step: "stopped", text: tr("mobile.requestExpiredStartAgain") }); return; }
      timer = setTimeout(waitForWindow, WAIT_POLL_MS);
    };
    const start = async () => {
      try {
        const started = await beginPairing({ call, device: await pairing.device() });
        if (!alive.current) return;
        setState({ step: "code", code: started.code });
        timer = setTimeout(watch(started), 1500);
      } catch (failure) {
        if (!alive.current) return;
        if (!WAIT_CODES.has(failure?.code)) { stop(failure); return; }
        setState({ step: "waiting", reason: failure.code });
        timer = setTimeout(waitForWindow, WAIT_POLL_MS);
      }
    };
    void start();
    return () => { alive.current = false; clearTimeout(timer); };
  }, [server, pairing]);

  const stopped = state.step === "stopped";
  const busy = state.step === "waiting" && state.reason === "busy";
  // A server from before the popup still needs its connection window opened by hand.
  const oldServer = state.step === "waiting" && state.reason !== "busy";
  const title = stopped ? tr("mobile.notConnectedTitle") : busy ? tr("mobile.anotherPhoneAlreadyConnecting") : oldServer ? tr("mobile.openConnectionComputer") : tr("mobile.allowPhoneOnNoyau");
  const text = busy ? tr("mobile.codeWillShowUpHere") : oldServer ? tr("mobile.noyauSettingsMyAccountConnect") : state.code ? tr("mobile.sameCodeOn", server.name) : "";

  return <>
    <header className="native-welcome__head"><h1>{title}</h1>{!stopped && text && <p>{text}</p>}</header>
    {state.code && !stopped && <p className="native-pair__code" aria-label={tr("common.code2", state.code.split("").join(" "))}>{formatCode(state.code)}</p>}
    {!stopped && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{state.step === "saving" ? tr("mobile.connectionAllowedOpening") : state.step === "start" ? tr("mobile.connectingComputer") : tr("mobile.waitingComputer")}</p>}
    {stopped && <p className="native-welcome__error" role="alert">{state.text}</p>}
    <button type="button" className="native-welcome__secondary" onClick={onBack}>{stopped ? tr("common.back") : tr("common.cancel")}</button>
  </>;
}
