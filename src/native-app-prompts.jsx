// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { nativeCompat, noteActiveDay, ratingAnswered, ratingDue } from "../shared/native-compat.js";
import { checkStoreUpdate, nativeAppRuntime } from "./native-app-store.js";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { dismissOffer, offerDue, openNoyauHome, readOffer } from "./noyau-home-offer.js";
import { isHomeServer } from "./noyau-home-e2e.js";
import { NATIVE_PROFILE } from "./native-profile.js";
import { nativeServer } from "./native-mobile.js";
import "./native-app-prompts.css";

const storeName = (platform) => (platform === "ios" ? "l'App Store" : "Google Play");

function Banner({ tone = "accent", icon, title, text, children }) {
  return <section className={`native-app-banner tone-${tone}`} role="status" aria-label={title}>
    <span className="native-app-banner__icon" aria-hidden="true"><AppIcon name={icon} size={18} /></span>
    <div className="native-app-banner__text"><strong>{title}</strong><small>{text}</small></div>
    <div className="native-app-banner__actions">{children}</div>
  </section>;
}

export function RatingDialog({ platform, onAnswer }) {
  return <Modal onClose={() => onAnswer("later")} size="sm" className="native-rating" title={tr("Noter Noyau")}
    icon={<AppIcon name="star" size={18} />}
    actions={[
      { key: "never", label: tr("Ne plus demander"), variant: "ghost", onClick: () => onAnswer("never") },
      { key: "later", label: tr("Plus tard"), onClick: () => onAnswer("later") },
      { key: "rate", label: tr("Noter Noyau"), variant: "primary", autoFocus: true, onClick: () => onAnswer("rate") },
    ]}>
    <p>{tr("Si Noyau vous fait gagner du temps, une note sur {0} aide d'autres personnes à le découvrir. Cela prend dix secondes.", tr(storeName(platform)))}</p>
  </Modal>;
}

// active: store app, signed in and online (never in the demo). calm: a screen where a modal interrupts nothing.
// liveUiNeedsApp: version of the server's UI that this binary is too old to load (src/live-ui.js).
const HOME_OFFER = { enabled: () => NATIVE_PROFILE.noyauHome, onHomeServer: () => isHomeServer(nativeServer()), read: () => readOffer(), dismiss: (now) => dismissOffer(now), open: openNoyauHome };

export function NativeAppPrompts({ active, calm, liveUiNeedsApp = null, runtime = nativeAppRuntime, homeOffer = HOME_OFFER }) {
  const [compat, setCompat] = useState(null);
  const [update, setUpdate] = useState(null);
  const [rating, setRating] = useState(false);
  const [hidden, setHidden] = useState([]);
  const [offer, setOffer] = useState(false);
  const hide = (key) => setHidden((old) => [...old, key]);

  useEffect(() => {
    if (!active) return undefined;
    let gone = false;
    runtime.saveRating(noteActiveDay(runtime.readRating(), runtime.now()));
    runtime.serverInfo()
      .then((info) => { if (!gone) setCompat({ state: nativeCompat({ appVersion: runtime.appVersion, serverVersion: info?.version, serverMinApp: info?.minApp }), server: info?.version || "", minApp: info?.minApp || "" }); })
      .catch(() => { /* unreachable server: the connection screens already say so */ });
    checkStoreUpdate(runtime).then((result) => { if (!gone) setUpdate(result); }).catch(() => {});
    return () => { gone = true; };
  }, [active, runtime]);

  // Read when the dashboard settles, so a pairing made a moment ago counts.
  useEffect(() => {
    if (!active || !calm) return;
    try { setOffer(offerDue(homeOffer.read(), { now: runtime.now(), enabled: homeOffer.enabled(), onHomeServer: homeOffer.onHomeServer() })); } catch { setOffer(false); }
  }, [active, calm, homeOffer, runtime]);

  const blocking = compat?.state === "app-outdated";
  useEffect(() => {
    if (!active || !calm || blocking) return undefined;
    const timer = setTimeout(() => { if (ratingDue(runtime.readRating(), runtime.now())) setRating(true); }, 1500);
    return () => clearTimeout(timer);
  }, [active, calm, blocking, runtime]);

  if (!active) return null;
  const platform = runtime.platform();
  const install = () => Promise.resolve(runtime.installUpdate(update || {})).catch(() => {});
  const answer = (choice) => {
    setRating(false);
    runtime.saveRating(ratingAnswered(runtime.readRating(), choice, runtime.now()));
    if (choice === "rate") Promise.resolve(runtime.requestReview()).catch(() => {});
  };

  let banner = null;
  if (blocking && !hidden.includes("app")) {
    banner = <Banner tone="warning" icon="download" title={tr("Mettez l'application à jour")} text={tr("Votre Noyau ({0}) demande l'application {1} ou plus récente. Certaines fonctions peuvent ne pas marcher d'ici là.", compat.server, compat.minApp)}>
      {runtime.canOpenStore() && <button type="button" className="native-app-banner__primary" onClick={install}>{tr("Mettre à jour")}</button>}
      <button type="button" onClick={() => hide("app")}>{tr("Plus tard")}</button>
    </Banner>;
  } else if (liveUiNeedsApp && !hidden.includes("live-ui")) {
    banner = <Banner tone="warning" icon="download" title={tr("Mettez l'application à jour")} text={tr("Votre Noyau ({0}) a une nouvelle interface qui demande une version plus récente de l'application. Vous gardez l'interface actuelle d'ici là.", liveUiNeedsApp)}>
      {runtime.canOpenStore() && <button type="button" className="native-app-banner__primary" onClick={install}>{tr("Mettre à jour")}</button>}
      <button type="button" onClick={() => hide("live-ui")}>{tr("Plus tard")}</button>
    </Banner>;
  } else if (compat?.state === "server-outdated" && !hidden.includes("server")) {
    banner = <Banner tone="warning" icon="alert" title={tr("Mettez Noyau à jour sur votre ordinateur")} text={tr("Votre serveur est en {0} et cette application attend une version plus récente. Un administrateur la met à jour dans Administration > Mise à jour.", compat.server)}>
      <button type="button" onClick={() => hide("server")}>{tr("Compris")}</button>
    </Banner>;
  } else if (update?.available && update.version !== update.dismissed && runtime.canOpenStore() && !hidden.includes("update")) {
    const later = () => { const next = { ...update, dismissed: update.version }; runtime.saveUpdate(next); setUpdate(next); };
    banner = <Banner icon="download" title={tr("Nouvelle version de l'application")} text={update.version ? tr("Noyau {0} est disponible sur {1}.", update.version, tr(storeName(platform))) : tr("Une mise à jour est disponible sur {0}.", tr(storeName(platform)))}>
      <button type="button" className="native-app-banner__primary" onClick={install}>{tr("Mettre à jour")}</button>
      <button type="button" onClick={later}>{tr("Plus tard")}</button>
    </Banner>;
  }
  if (!banner && offer && calm) {
    const later = () => { homeOffer.dismiss(runtime.now()); setOffer(false); };
    banner = <Banner icon="home" title={tr("Accéder à Noyau hors de chez vous ?")} text={tr("Avec Noyau Connect, votre ordinateur reste joignable de partout, sans VPN ni réglage du routeur, avec les notifications.")}>
      <button type="button" className="native-app-banner__primary" onClick={() => { later(); homeOffer.open(); }}>{tr("Essayer Noyau Connect")}</button>
      <button type="button" onClick={later}>{tr("Plus tard")}</button>
    </Banner>;
  }
  return <>{banner}{rating && !banner && <RatingDialog platform={platform} onAnswer={answer} />}</>;
}

// Réglages : the installed version, a manual store check and a lasting way to rate.
export function NativeAppSettings({ runtime = nativeAppRuntime }) {
  const [update, setUpdate] = useState(null); const [checking, setChecking] = useState(false);
  const platform = runtime.platform();
  const check = async () => { setChecking(true); try { setUpdate(await checkStoreUpdate(runtime, { force: true })); } finally { setChecking(false); } };
  const status = checking ? tr("Recherche d'une mise à jour…") : update?.available ? tr("Noyau {0} est disponible sur {1}.", update.version || "", tr(storeName(platform))) : update ? tr("L'application est à jour.") : tr("Mises à jour automatiques par {0}.", tr(storeName(platform)));
  return <>
    <article className="native-app-setting"><span className="setting-symbol"><AppIcon name="phone" /></span><div><strong>{tr("Application Noyau {0}", runtime.appVersion)}</strong><small role="status">{status}</small></div>
      {update?.available && runtime.canOpenStore() ? <button type="button" onClick={() => runtime.installUpdate(update).catch(() => {})}>{tr("Mettre à jour")}</button> : <button type="button" className="ghost" onClick={check} disabled={checking}>{tr("Rechercher")}</button>}
    </article>
    {runtime.canOpenStore() && <article className="native-app-setting"><span className="setting-symbol"><AppIcon name="star" /></span><div><strong>{tr("Noter Noyau")}</strong><small>{tr("Votre avis sur {0} aide d'autres personnes à découvrir Noyau.", tr(storeName(platform)))}</small></div><button type="button" className="ghost" onClick={() => runtime.openReviewPage().catch(() => {})}>{tr("Noter")}</button></article>}
  </>;
}
