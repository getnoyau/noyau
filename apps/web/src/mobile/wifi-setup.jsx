// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { beginPairing, pairingWindowOpen, pollPairing } from "../../../../packages/shared/wifi-pairing-phone.js";
import { formatCode } from "../../../../packages/shared/wifi-pairing-protocol.js";

// Setup screen: computers announcing Noyau on this Wi-Fi come first, QR code and address after.
export function WifiServers({ pairing, onPick }) {
  const [servers, setServers] = useState([]);
  const [searching, setSearching] = useState(true);
  const [failed, setFailed] = useState(false);
  const search = useCallback(async () => {
    setSearching(true); setFailed(false);
    try { setServers(await pairing.discover()); } catch { setFailed(true); setServers([]); } finally { setSearching(false); }
  }, [pairing]);
  useEffect(() => { void search(); }, [search]);
  return <section className="native-wifi" aria-labelledby="native-wifi-title" aria-busy={searching}>
    <h3 id="native-wifi-title">{tr("mobile.wiFi")}</h3>
    {servers.length > 0 && <ul className="native-wifi__list">{servers.map((server) => <li key={server.id}>
      <button type="button" className="native-wifi__server" onClick={() => onPick(server)}>
        <AppIcon name="globe" size={20} />
        <span><strong>{tr("mobile.noyauFound", server.name)}</strong><small>{server.origin.replace(/^https:\/\//, "")}</small></span>
        <b>{tr("common.connect")}<AppIcon name="chevron" size={16} /></b>
      </button>
    </li>)}</ul>}
    {searching && servers.length === 0 && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("mobile.lookingNoyauWiFi")}</p>}
    {!searching && servers.length === 0 && <p className="native-wifi__status">{failed ? tr("mobile.searchFailedAllowLocalNetwork") : tr("mobile.noNoyauFoundWiFi")}</p>}
    {!searching && <button type="button" className="native-welcome__inline native-wifi__again" onClick={search}>{tr("mobile.searchAgain")}</button>}
  </section>;
}

const PROBLEMS = {
  "no-window": "On the computer, open Noyau › Settings › My account and click “Connect” in “Connect a phone”. Then try again.",
  busy: "Another phone is already connecting. Try again in two minutes.",
  "rate-limited": "Too many attempts, or a request was declined recently. Wait a few minutes.",
  "pairing-disabled": "Wi-Fi pairing is turned off on this server. Use the QR code.",
  commitment: "Inconsistent answer from the server: connection stopped for safety.",
  "spki-changed": "The server certificate changed during the connection: connection stopped for safety.",
  envelope: "Unreadable token: connection stopped for safety.",
};
const explain = (failure) => tr(PROBLEMS[failure?.code] || "Could not connect. Check that the phone is on the same Wi-Fi as the computer.");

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

  return <section className="native-welcome__connect native-pair" aria-labelledby="native-pair-title">
    <h2 id="native-pair-title">{tr("mobile.connecting", server.name)}</h2>
    {state.step === "waiting" && <>
      <p className="native-pair__check">{state.reason === "busy"
        ? <><strong>{tr("mobile.anotherPhoneAlreadyConnecting")}</strong>{tr("mobile.codeWillShowUpHere")}</>
        : <><strong>{tr("mobile.openConnectionComputer")}</strong>{tr("mobile.noyauSettingsMyAccountConnect")}</>}</p>
      <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("mobile.waitingComputer")}</p>
    </>}
    {state.step === "start" && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("mobile.connectingComputer")}</p>}
    {state.code && <>
      <p className="native-pair__code" aria-label={tr("common.code2", state.code.split("").join(" "))}>{formatCode(state.code)}</p>
      <p className="native-pair__check"><strong>{tr("mobile.checkComputerShowsSameCode")}</strong>{tr("mobile.thenClickAllowComputerIf")}</p>
      <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{state.step === "saving" ? tr("mobile.connectionAllowedOpening") : tr("mobile.waitingComputer")}</p>
    </>}
    {state.step === "stopped" && <p className="native-welcome__error" role="alert">{state.text}</p>}
    <button type="button" className="native-welcome__demo native-pair__back" onClick={onBack}><AppIcon name="chevron-left" size={18} /><span><strong>{state.step === "stopped" ? tr("common.back") : tr("common.cancel")}</strong></span></button>
  </section>;
}
