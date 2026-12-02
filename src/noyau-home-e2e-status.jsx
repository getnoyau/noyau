// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { FINGERPRINT_CHECK_LENGTH, allowPlain, fingerprintMatches, homeE2eState, isHomeServer, onHomeE2e, pinnedFingerprint, plainUntil, trustHomeKey } from "./noyau-home-e2e.js";
import { keyFingerprint } from "../shared/noyau-home-protocol.js";
import { tr } from "./i18n.js";

const FATAL = new Set(["key-mismatch", "bad-signature"]);

// Native app, Noyau Home server: end-to-end channel state, pinned key, and the explicit choices (new key, plaintext).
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
    <strong>{tr("Clé de la machine changée : connexion bloquée")}</strong>
    <p>{tr("La machine ne présente plus la clé retenue lors de la première connexion. Le relais Noyau Home ou un intermédiaire pourrait tenter de lire le trafic. Compare l'empreinte affichée dans Administration › Noyau Home sur la machine avant de faire confiance à la nouvelle clé.")}</p>
    {pinned && <small>{tr("Empreinte retenue :")} <code>{pinned}</code></small>}
    {state.code === "key-mismatch" && presented && <>
      <p className="nh-e2e-fingerprint">{tr("Nouvelle empreinte présentée :")} <code>{presented}</code></p>
      <label className="nh-e2e-check">
        <span>{tr("Si c'est bien ta machine, recopie les {0} premiers caractères de l'empreinte affichée sur la machine :", FINGERPRINT_CHECK_LENGTH)}</span>
        <input value={typed} onChange={(event) => setTyped(event.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} inputMode="text" maxLength={12} aria-label={tr("Début de l'empreinte de la machine")} />
      </label>
      <button type="button" disabled={!fingerprintMatches(presented, typed)} onClick={async () => { if (await trustHomeKey(server, state.presentedKey, typed)) retry(); }}>{tr("Faire confiance à la nouvelle clé")}</button>
    </>}
  </div>;

  if (state.plainAllowed && state.status !== "e2e") return <div className="native-welcome__help nh-e2e-status" data-state="plain">
    <strong>{tr("Sans chiffrement de bout en bout")}</strong>
    <p>{tr("Tu as choisi de continuer sans ce chiffrement pour cette machine jusqu'à {0} : le relais Noyau Home peut techniquement lire le trafic. Mets Noyau à jour sur la machine, puis réessaie.", new Date(plainUntil(server) || Date.now()).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }))}</p>
    <button type="button" onClick={() => { allowPlain(server, false); retry(); }}>{tr("Réessayer le chiffrement de bout en bout")}</button>
  </div>;

  if (state.status === "error") return <div className="native-welcome__help nh-e2e-status" data-state="unavailable">
    <strong>{tr("Chiffrement de bout en bout indisponible")}</strong>
    <p>{tr("La machine ne répond pas sur le canal chiffré : elle est hors ligne ou sa version de Noyau est trop ancienne. Mets-la à jour, ou continue sans ce chiffrement pendant 24 heures : le relais Noyau Home pourra alors techniquement lire le trafic.")}</p>
    <div className="nh-e2e-actions">
      <button type="button" onClick={retry}>{tr("Réessayer")}</button>
      <button type="button" onClick={() => { allowPlain(server, true); retry(); }}>{tr("Continuer sans chiffrement pendant 24 h")}</button>
    </div>
  </div>;

  return <p className="native-welcome__hint nh-e2e-status" data-state={state.status === "e2e" ? "e2e" : "pending"}>
    {state.status === "e2e" ? tr("Chiffré de bout en bout : le relais Noyau Home ne voit pas le contenu.") : tr("Chiffrement de bout en bout avec cette machine.")}
    {fingerprint && <><br />{tr("Empreinte :")} <code>{fingerprint}</code></>}
  </p>;
}
