// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { nativeCompat, noteActiveDay, ratingAnswered, ratingDue } from "../../../packages/shared/native-compat.js";
import { checkStoreUpdate, nativeAppRuntime } from "./native-app-store.js";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { dismissOffer, offerDue, openNoyauHome, readOffer } from "./noyau-home-offer.js";
import { isHomeServer } from "./noyau-home-e2e.js";
import { NATIVE_PROFILE } from "./native-profile.js";
import { nativeServer } from "./native-mobile.js";
import "./native-app-prompts.css";

const storeName = (platform) => (platform === "ios" ? "the App Store" : "Google Play");

function Banner({ tone = "accent", icon, title, text, children }) {
  return <section className={`native-app-banner tone-${tone}`} role="status" aria-label={title}>
    <span className="native-app-banner__icon" aria-hidden="true"><AppIcon name={icon} size={18} /></span>
    <div className="native-app-banner__text"><strong>{title}</strong><small>{text}</small></div>
    <div className="native-app-banner__actions">{children}</div>
  </section>;
}

export function RatingDialog({ platform, onAnswer }) {
  return <Modal onClose={() => onAnswer("later")} size="sm" className="native-rating" title={tr("native.rateNoyau")}
    icon={<AppIcon name="star" size={18} />}
    actions={[
      { key: "never", label: tr("native.dontAskAgain"), variant: "ghost", onClick: () => onAnswer("never") },
      { key: "later", label: tr("common.later"), onClick: () => onAnswer("later") },
      { key: "rate", label: tr("native.rateNoyau"), variant: "primary", autoFocus: true, onClick: () => onAnswer("rate") },
    ]}>
    <p>{tr("native.ifNoyauSavesTimeRating", tr(storeName(platform)))}</p>
  </Modal>;
}

// active: store app, signed in and online (never in the demo). calm: a screen where a modal interrupts nothing.
// liveUiNeedsApp: version of the server's UI that this binary is too old to load (apps/web/src/live-ui.js).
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
    banner = <Banner tone="warning" icon="download" title={tr("native.updateApp")} text={tr("native.noyauNeedsAppVersionLater", compat.server, compat.minApp)}>
      {runtime.canOpenStore() && <button type="button" className="native-app-banner__primary" onClick={install}>{tr("common.update")}</button>}
      <button type="button" onClick={() => hide("app")}>{tr("common.later")}</button>
    </Banner>;
  } else if (liveUiNeedsApp && !hidden.includes("live-ui")) {
    banner = <Banner tone="warning" icon="download" title={tr("native.updateApp")} text={tr("native.noyauHasNewInterfaceNeeds", liveUiNeedsApp)}>
      {runtime.canOpenStore() && <button type="button" className="native-app-banner__primary" onClick={install}>{tr("common.update")}</button>}
      <button type="button" onClick={() => hide("live-ui")}>{tr("common.later")}</button>
    </Banner>;
  } else if (compat?.state === "server-outdated" && !hidden.includes("server")) {
    banner = <Banner tone="warning" icon="alert" title={tr("native.updateNoyauComputer")} text={tr("native.serverRunsAppExpectsNewer", compat.server)}>
      <button type="button" onClick={() => hide("server")}>{tr("common.got")}</button>
    </Banner>;
  } else if (update?.available && update.version !== update.dismissed && runtime.canOpenStore() && !hidden.includes("update")) {
    const later = () => { const next = { ...update, dismissed: update.version }; runtime.saveUpdate(next); setUpdate(next); };
    banner = <Banner icon="download" title={tr("native.newAppVersion")} text={update.version ? tr("native.noyauAvailable", update.version, tr(storeName(platform))) : tr("native.updateAvailable", tr(storeName(platform)))}>
      <button type="button" className="native-app-banner__primary" onClick={install}>{tr("common.update")}</button>
      <button type="button" onClick={later}>{tr("common.later")}</button>
    </Banner>;
  }
  if (!banner && offer && calm) {
    const later = () => { homeOffer.dismiss(runtime.now()); setOffer(false); };
    banner = <Banner icon="home" title={tr("native.useNoyauAwayHome")} text={tr("native.noyauConnectComputerStaysReachable")}>
      <button type="button" className="native-app-banner__primary" onClick={() => { later(); homeOffer.open(); }}>{tr("native.tryNoyauConnect")}</button>
      <button type="button" onClick={later}>{tr("common.later")}</button>
    </Banner>;
  }
  return <>{banner}{rating && !banner && <RatingDialog platform={platform} onAnswer={answer} />}</>;
}

// Réglages : the installed version, a manual store check and a lasting way to rate.
export function NativeAppSettings({ runtime = nativeAppRuntime }) {
  const [update, setUpdate] = useState(null); const [checking, setChecking] = useState(false);
  const platform = runtime.platform();
  const check = async () => { setChecking(true); try { setUpdate(await checkStoreUpdate(runtime, { force: true })); } finally { setChecking(false); } };
  const status = checking ? tr("native.checkingUpdate") : update?.available ? tr("native.noyauAvailable", update.version || "", tr(storeName(platform))) : update ? tr("native.appUpDate") : tr("native.automaticUpdatesThrough", tr(storeName(platform)));
  return <>
    <article className="native-app-setting"><span className="setting-symbol"><AppIcon name="phone" /></span><div><strong>{tr("native.noyauApp", runtime.appVersion)}</strong><small role="status">{status}</small></div>
      {update?.available && runtime.canOpenStore() ? <button type="button" onClick={() => runtime.installUpdate(update).catch(() => {})}>{tr("common.update")}</button> : <button type="button" className="ghost" onClick={check} disabled={checking}>{tr("common.search")}</button>}
    </article>
    {runtime.canOpenStore() && <article className="native-app-setting"><span className="setting-symbol"><AppIcon name="star" /></span><div><strong>{tr("native.rateNoyau")}</strong><small>{tr("native.reviewHelpsOtherPeopleFind", tr(storeName(platform)))}</small></div><button type="button" className="ghost" onClick={() => runtime.openReviewPage().catch(() => {})}>{tr("native.rate")}</button></article>}
  </>;
}
