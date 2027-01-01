// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, trKey } from "../i18n.js";
import { cancelPairing, pairingWindowOpen, pollPairing } from "../../../../packages/shared/wifi-pairing-phone.js";
import { pairingAttempts } from "../wifi-pairing-attempts.js";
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
// The Wi-Fi advice is only for a computer nothing reaches.
function explain(failure) {
  if (PROBLEMS[failure?.code]) return tr(PROBLEMS[failure.code]);
  if (failure?.code === "unknown") return tr("mobile.requestExpiredStartAgain");
  if (failure?.status) return tr("mobile.pairingServerAnswered", failure.message);
  return tr(failure?.answered ? "mobile.pairingNoAnswerInTime" : "misc.couldNotConnectCheckPhone");
}

// Computer not ready yet (no window open, or another phone in progress): the phone waits and starts on its own.
const WAIT_CODES = new Set(["no-window", "busy", "paused"]);
const WAIT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 2000;

// The code shows here only: the person types its last three digits on a signed-in Noyau page.
export function WifiPairing({ server, pairing, onPaired, onBack }) {
  const [state, setState] = useState({ step: "start" });
  const alive = useRef(true);
  const done = useRef(onPaired);
  done.current = onPaired;
  // The request a computer is showing, to give up if the person leaves before an answer.
  const pending = useRef(null);
  const timer = useRef(null);
  const giveUp = () => {
    const current = pending.current;
    pending.current = null;
    return current ? cancelPairing(current).catch(() => ({ paused: false })) : null;
  };
  useEffect(() => {
    alive.current = true;
    const waitingSince = Date.now();
    const attempts = pairingAttempts({ pairing, server });
    const stop = async (failure) => { await attempts.diagnose(failure); if (alive.current) setState({ step: "stopped", text: explain(failure) }); };
    const watch = ({ call, origin, started }) => async () => {
      try {
        const answer = await pollPairing({ call, pairing: started });
        if (!alive.current) return;
        if (answer.state === "pending") { timer.current = setTimeout(watch({ call, origin, started }), 1500); return; }
        pending.current = null;
        if (answer.state !== "approved") { setState({ step: "stopped", text: tr(answer.state === "refused" ? "mobile.requestRefusedHint" : "mobile.requestExpiredHint") }); return; }
        setState({ step: "saving", code: started.code });
        await done.current({ origin, spki: started.spki, token: answer.token, profile: answer.profile });
      } catch (failure) { stop(failure); }
    };
    const waitForWindow = async () => {
      try {
        const open = await pairingWindowOpen({ call: attempts.call(), onPaused: () => { if (alive.current) setState((current) => ({ ...current, reason: ["busy", "own-request"].includes(current.reason) ? "paused" : current.reason })); } });
        if (!alive.current) return;
        if (open) { setState({ step: "start" }); void start(); return; }
      } catch (failure) {
        if (!alive.current) return;
        // Server from before the waiting endpoint: keep the old instruction instead of waiting forever.
        if ([401, 404].includes(failure?.status)) { stop({ code: "no-window" }); return; }
        if (failure?.status && failure.status !== 429) { stop(failure); return; }
      }
      if (Date.now() - waitingSince >= WAIT_MS) { setState({ step: "stopped", text: tr("mobile.requestExpiredStartAgain") }); return; }
      timer.current = setTimeout(waitForWindow, WAIT_POLL_MS);
    };
    const start = async () => {
      try {
        const attempt = await attempts.begin(await pairing.device());
        pending.current = { call: attempt.call, pairing: attempt.started };
        if (!alive.current) { void giveUp(); return; }
        setState({ step: "code", code: attempt.started.code });
        timer.current = setTimeout(watch(attempt), 1500);
      } catch (failure) {
        if (!alive.current) return;
        if (!WAIT_CODES.has(failure?.code)) { stop(failure); return; }
        setState({ step: "waiting", reason: failure.code === "busy" && attempts.retried ? "own-request" : failure.code });
        timer.current = setTimeout(waitForWindow, WAIT_POLL_MS);
      }
    };
    void start();
    return () => { alive.current = false; clearTimeout(timer.current); void giveUp(); };
  }, [server, pairing]);

  // Once the computer shows the request, giving up pauses new ones: the screen says how to go on.
  const cancel = async () => {
    if (!pending.current) { onBack(); return; }
    alive.current = false; clearTimeout(timer.current);
    const answer = await giveUp();
    if (answer?.paused) setState({ step: "stopped", text: tr("mobile.requestCancelledPaused") }); else onBack();
  };

  const stopped = state.step === "stopped";
  const busy = state.step === "waiting" && state.reason === "busy";
  const paused = state.step === "waiting" && state.reason === "paused";
  // A server from before the popup still needs its connection window opened by hand.
  const oldServer = state.step === "waiting" && state.reason === "no-window";
  const title = stopped ? tr("mobile.notConnectedTitle") : paused ? tr("mobile.requestsPausedTitle") : busy ? tr("mobile.anotherPhoneAlreadyConnecting") : oldServer ? tr("mobile.openConnectionComputer") : tr("mobile.allowPhoneOnNoyau");
  const text = paused ? tr("mobile.waitOrOpenConnect") : busy ? tr("mobile.codeWillShowUpHere") : oldServer ? tr("mobile.noyauSettingsMyAccountConnect") : state.code ? tr("mobile.typeLastDigitsOn", server.name) : "";
  const spaced = (digits) => digits.split("").join(" ");

  return <>
    <header className="native-welcome__head"><h1>{title}</h1>{!stopped && text && <p>{text}</p>}</header>
    {state.code && !stopped && <p className="native-pair__code" aria-label={tr("mobile.codeDigitsLabel", spaced(state.code), spaced(state.code.slice(-3)))}><span>{formatCode(state.code).slice(0, -3)}</span><mark>{state.code.slice(-3)}</mark></p>}
    {!stopped && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{state.step === "saving" ? tr("mobile.connectionAllowedOpening") : state.step === "start" ? tr("mobile.connectingComputer") : tr("mobile.waitingComputer")}</p>}
    {stopped && <p className="native-welcome__error" role="alert">{state.text}</p>}
    <button type="button" className="native-welcome__secondary" onClick={stopped ? onBack : cancel}>{stopped ? tr("common.back") : tr("common.cancel")}</button>
  </>;
}
