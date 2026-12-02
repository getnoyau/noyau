// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { beginPairing, pairingWindowOpen, pollPairing } from "../../shared/wifi-pairing-phone.js";
import { formatCode } from "../../shared/wifi-pairing-protocol.js";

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
    <h3 id="native-wifi-title">{tr("Sur ce Wi-Fi")}</h3>
    {servers.length > 0 && <ul className="native-wifi__list">{servers.map((server) => <li key={server.id}>
      <button type="button" className="native-wifi__server" onClick={() => onPick(server)}>
        <AppIcon name="globe" size={20} />
        <span><strong>{tr("Noyau trouvé sur {0}", server.name)}</strong><small>{server.origin.replace(/^https:\/\//, "")}</small></span>
        <b>{tr("Connecter")}<AppIcon name="chevron" size={16} /></b>
      </button>
    </li>)}</ul>}
    {searching && servers.length === 0 && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("Recherche de Noyau sur ce Wi-Fi…")}</p>}
    {!searching && servers.length === 0 && <p className="native-wifi__status">{failed ? tr("Recherche impossible : autorisez l'accès au réseau local pour Noyau dans les réglages du téléphone.") : tr("Aucun Noyau trouvé sur ce Wi-Fi.")}</p>}
    {!searching && <button type="button" className="native-welcome__inline native-wifi__again" onClick={search}>{tr("Chercher à nouveau")}</button>}
  </section>;
}

const PROBLEMS = {
  "no-window": "Sur l'ordinateur, ouvrez Noyau › Réglages › Mon compte et touchez « Connecter » dans « Connecter un téléphone ». Puis réessayez.",
  busy: "Un autre téléphone se connecte déjà. Réessayez dans deux minutes.",
  "rate-limited": "Trop d'essais, ou demande refusée récemment. Patientez quelques minutes.",
  "pairing-disabled": "La connexion par le Wi-Fi est désactivée sur ce serveur. Utilisez le QR code.",
  commitment: "Réponse incohérente du serveur : connexion arrêtée par sécurité.",
  "spki-changed": "Le certificat du serveur a changé pendant la connexion : connexion arrêtée par sécurité.",
  envelope: "Jeton illisible : connexion arrêtée par sécurité.",
};
const explain = (failure) => tr(PROBLEMS[failure?.code] || "Connexion impossible. Vérifiez que le téléphone est sur le même Wi-Fi que l'ordinateur.");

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
        if (answer.state !== "approved") { setState({ step: "stopped", text: tr(answer.state === "refused" ? "Demande refusée sur l'ordinateur." : "La demande a expiré. Recommencez.") }); return; }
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
      if (Date.now() - waitingSince >= WAIT_MS) { setState({ step: "stopped", text: tr("La demande a expiré. Recommencez.") }); return; }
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
    <h2 id="native-pair-title">{tr("Connexion à {0}", server.name)}</h2>
    {state.step === "waiting" && <>
      <p className="native-pair__check">{state.reason === "busy"
        ? <><strong>{tr("Un autre téléphone se connecte déjà")}</strong>{tr("Le code s'affichera ici tout seul dès que l'ordinateur sera libre.")}</>
        : <><strong>{tr("Ouvrez la connexion sur l'ordinateur")}</strong>{tr("Dans Noyau › Réglages › Mon compte › Connecter un téléphone, touchez « Connecter ». Le code s'affichera ici tout seul.")}</>}</p>
      <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("En attente de l'ordinateur…")}</p>
    </>}
    {state.step === "start" && <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{tr("Connexion à l'ordinateur…")}</p>}
    {state.code && <>
      <p className="native-pair__code" aria-label={tr("Code {0}", state.code.split("").join(" "))}>{formatCode(state.code)}</p>
      <p className="native-pair__check"><strong>{tr("Vérifiez que le code est identique sur l'ordinateur")}</strong>{tr("Puis touchez « Autoriser » sur l'ordinateur. S'il est différent, touchez « Refuser ».")}</p>
      <p className="native-wifi__status" role="status"><span className="native-wifi__spinner" aria-hidden="true" />{state.step === "saving" ? tr("Connexion autorisée. Ouverture…") : tr("En attente de l'ordinateur…")}</p>
    </>}
    {state.step === "stopped" && <p className="native-welcome__error" role="alert">{state.text}</p>}
    <button type="button" className="native-welcome__demo native-pair__back" onClick={onBack}><AppIcon name="chevron-left" size={18} /><span><strong>{state.step === "stopped" ? tr("Retour") : tr("Annuler")}</strong></span></button>
  </section>;
}
