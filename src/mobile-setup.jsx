// SPDX-License-Identifier: AGPL-3.0-only
import { AppIcon } from "./app-icon.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { isNative, nativeServer, saveNativeServer, openRetailer, nativeNetworkStatus, shareNativeCertificate, downloadNativeRelease } from "./native-mobile.js";
import { loadBundledHome, networkLabel, probeNoyau } from "./native-connection.js";
import { Capacitor } from "@capacitor/core";
import { PROJECT_URL, STORE_BUILD, serverFromScan, startNativeDemo } from "./native-store.js";
import { QrScanner } from "./mobile/qr-scanner.jsx";
import { NOYAU_HOME_APP, NoyauHomeFinder } from "./noyau-home-finder.jsx";
import { HomeE2eStatus } from "./noyau-home-e2e-status.jsx";
import { homeKeyFromScan, isHomeServer, markHomeServer, pinHomeKey } from "./noyau-home-e2e.js";
import { noteLocalConnection } from "./noyau-home-offer.js";
import { WifiPairing, WifiServers } from "./mobile/wifi-setup.jsx";
import { nativePairing, pinFromScan } from "./wifi-pairing-native.js";
import { rememberSessionToken } from "./session-token.js";
import { Modal } from "./ui/modal.jsx";
import "./mobile-setup.css";
import { currentLanguage, tr } from "./i18n.js";

async function openRelease(release, platform, install = false) {
  if (!["android", "ios"].includes(platform) || !release?.filename) throw new Error(tr("Application indisponible."));
  await downloadNativeRelease(new URL(`/api/mobile/releases/${platform}/file`, nativeServer()).href, release.filename, { install });
}

export function MobileApplicationSettings({ api }) {
  // App des stores : les mises à jour passent par le store, pas de binaire à télécharger.
  if (STORE_BUILD && isNative) return null;
  const [releases, setReleases] = useState(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const load = () => { setError(""); api("/api/mobile/releases").then(setReleases).catch(() => setError(tr("Serveur inaccessible : reconnectez-vous au Wi-Fi de la maison ou au VPN pour télécharger."))); };
  useEffect(load, [api]);
  return <><article className="mobile-release-intro"><span className="setting-symbol"><AppIcon name="phone"/></span><div><strong>{tr("Application mobile")}</strong><small>{tr("Android et iPhone, téléchargées depuis ce serveur.")}</small>{error && <small role="status">{error}</small>}</div><button className="ghost" onClick={load}>{tr("Actualiser")}</button></article>{[["android", "", "APK Android"], ["ios", "", "IPA iPhone / iPad"]].map(([platform, icon, title]) => { const release = releases?.[platform]; return <article className="mobile-release-row" key={platform}><span className="setting-symbol"><AppIcon name="phone"/></span><div><strong>{title}{release ? ` · ${release.version}` : ""}</strong><small>{release ? release.kind === "debug" ? tr("Version de test signée debug · confirmation Android nécessaire") : release.kind === "development" ? tr("Version de développement : iPhone autorisé et mode développeur requis, pas une version TestFlight.") : platform === "ios" ? tr("Archive signée ; installation selon le profil de distribution Apple") : tr("Application signée") : platform === "ios" ? tr("Demande une signature Apple et une archive Xcode faite sur un Mac.") : releases ? tr("Aucune version publiée sur ce serveur.") : tr("Lecture des versions disponibles…")}</small></div>{release ? isNative ? <button className="primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await openRelease(release, platform, platform === "android" && Capacitor.getPlatform() === "android"); } catch (reason) { setError(reason.message); } finally { setBusy(false); } }}>{platform === "android" && Capacitor.getPlatform() === "android" ? tr("Installer la mise à jour") : tr("Enregistrer / partager {0}", platform === "android" ? "APK" : "IPA")}</button> : <a className="button primary" href={`/api/mobile/releases/${platform}/file`} download={release.filename}>{tr("Télécharger")}{" "}{platform === "android" ? "APK" : "IPA"}</a> : <b className="setting-muted">{tr("Non publiée")}</b>}</article>; })}</>;
}

async function shareInstallLink(text, url) {
  if (isNative) { const { Share } = await import("@capacitor/share"); await Share.share({ title: "Noyau", text, url, dialogTitle: tr("M'envoyer le lien d'installation") }); return; }
  if (navigator.share) { await navigator.share({ title: "Noyau", text, url }); return; }
  await navigator.clipboard?.writeText(`${text} ${url}`);
}

const defaultRuntime = { readServer: nativeServer, saveServer: saveNativeServer, loadHome: loadBundledHome, network: nativeNetworkStatus, probe: probeNoyau, shareCertificate: shareNativeCertificate, platform: () => Capacitor.getPlatform(), startDemo: () => startNativeDemo(), openLink: openRetailer, share: shareInstallLink, pairing: nativePairing(), rememberToken: rememberSessionToken };

// Premier lancement sans serveur connu (app des stores) : QR code ou adresse, démo sans serveur, lien d'installation.
function ConnectFirst({ onScan, onSubmit, onDemo, onDiscover, onHome = null, wifi = null }) {
  const [address, setAddress] = useState("");
  return <section className="native-welcome__connect" aria-labelledby="native-connect-title">
    <h2 id="native-connect-title">{tr("Connecter votre serveur Noyau")}</h2>
    <p className="native-welcome__lead">{tr("Noyau s'installe sur votre ordinateur ou votre serveur. Cette application s'y connecte, chez vous ou à distance.")}</p>
    {wifi}
    {wifi && <div className="native-welcome__or" aria-hidden="true"><span>{tr("ou")}</span></div>}
    <button type="button" className="native-welcome__primary" onClick={onScan}><AppIcon name="scan" size={20} /><span>{tr("Scanner le QR code")}</span></button>
    <p className="native-welcome__scan-hint">{tr("Sur l'ordinateur, ouvrez Noyau puis Réglages › Mon compte › Connecter un téléphone : le QR code s'y affiche.")}</p>
    <form className="native-welcome__address" onSubmit={(event) => { event.preventDefault(); onSubmit(address); }}>
      <label htmlFor="native-first-server">{tr("Ou saisissez l'adresse de votre serveur")}</label>
      <div><input id="native-first-server" type="url" inputMode="url" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="https://noyau.example.com" autoCapitalize="none" autoCorrect="off" spellCheck={false} /><button type="submit" disabled={!address.trim()}>{tr("Connecter")}</button></div>
    </form>
    {onHome && <button type="button" className="native-welcome__demo" onClick={onHome}><AppIcon name="home" size={18} /><span><strong>{tr("Trouver mon instance avec Noyau Connect")}</strong><small>{tr("Connexion par e-mail, sans VPN")}</small></span></button>}
    <div className="native-welcome__or" aria-hidden="true"><span>{tr("ou")}</span></div>
    <button type="button" className="native-welcome__demo" onClick={onDemo}><AppIcon name="play" size={18} /><span><strong>{tr("Essayer la démo")}</strong><small>{tr("Données fictives, sans serveur ni compte")}</small></span></button>
    <button type="button" className="native-welcome__discover-cta" onClick={onDiscover}><span><strong>{tr("Pas encore Noyau sur votre ordinateur ?")}</strong><small>{tr("Découvrez ce que fait l'application")}</small></span><AppIcon name="chevron" size={18} /></button>
  </section>;
}

const DOWNLOAD_PATHS = { fr: "/fr/telecharger/", es: "/es/descargar/", de: "/de/download/", en: "/download/" };
export const installPageUrl = (language = currentLanguage()) => `${PROJECT_URL}${DOWNLOAD_PATHS[language] || DOWNLOAD_PATHS.en}`;

// Someone who found the app in a store, without Noyau on a computer: what it does, and how to get there from the phone.
function DiscoverNoyau({ onShare, onDemo, onSite, onBack }) {
  const points = [
    ["chat", tr("Répondez à vos agents et validez leurs actions depuis le téléphone")],
    ["bell", tr("Une notification dès qu'un agent a fini ou a besoin de vous")],
    ["task", tr("Vos notes, tâches et fichiers de projet, toujours à jour")],
    ["lock", tr("Gratuit et open source : tout reste sur votre machine, sans compte chez nous")],
  ];
  return <section className="native-welcome__connect native-welcome__discover" aria-labelledby="native-discover-title">
    <h2 id="native-discover-title">{tr("Vos agents IA, dans votre poche")}</h2>
    <p className="native-welcome__lead">{tr("Noyau s'installe sur votre ordinateur et y fait travailler Claude Code, Codex et Antigravity. Cette application vous permet de les suivre et de leur répondre où que vous soyez.")}</p>
    <ul className="native-welcome__points">{points.map(([icon, text]) => <li key={icon}><AppIcon name={icon} size={18} /><span>{text}</span></li>)}</ul>
    <ol className="native-welcome__steps">
      <li><strong>{tr("Installez Noyau sur votre ordinateur")}</strong><small>{tr("Une commande sur macOS, Windows ou Linux.")}</small></li>
      <li><strong>{tr("Scannez le QR code")}</strong><small>{tr("Sur l'ordinateur, ouvrez Noyau puis Réglages › Mon compte › Connecter un téléphone : le QR code s'y affiche.")}</small></li>
    </ol>
    <button type="button" className="native-welcome__primary" onClick={onShare}><AppIcon name="share" size={20} /><span>{tr("M'envoyer le lien d'installation")}</span></button>
    <button type="button" className="native-welcome__demo" onClick={onDemo}><AppIcon name="play" size={18} /><span><strong>{tr("Essayer la démo")}</strong><small>{tr("Données fictives, sans ordinateur ni compte")}</small></span></button>
    <div className="native-welcome__discover-links"><button type="button" className="native-welcome__inline" onClick={onSite}>{tr("Voir le site")}</button><button type="button" className="native-welcome__inline" onClick={onBack}>{tr("J'ai déjà Noyau")}</button></div>
  </section>;
}

export function NativeServerSetup({ onOffline, onOnline = () => {}, onClose, runtime = defaultRuntime, startWithHome = false }) {
  const [home, setHome] = useState(null); const [server, setServer] = useState(""); const [network, setNetwork] = useState(null); const [connection, setConnection] = useState(null); const [checking, setChecking] = useState(true); const [loaded, setLoaded] = useState(false); const [advanced, setAdvanced] = useState(false); const [scanning, setScanning] = useState(false); const [url, setUrl] = useState(""); const [error, setError] = useState(""); const [finding, setFinding] = useState(startWithHome); const [discovering, setDiscovering] = useState(false); const [pairingWith, setPairingWith] = useState(null);
  const sequence = useRef(0); const serverRef = useRef(""); const homeRef = useRef(null);
  const check = useCallback(async (target = serverRef.current) => {
    const current = ++sequence.current; setChecking(true); setError("");
    try {
      const status = await runtime.network(); if (current !== sequence.current) return; setNetwork(status);
      if (!target) { setConnection(null); return; }
      const result = await runtime.probe(target); if (current === sequence.current) setConnection(result);
    } catch { if (current === sequence.current) setConnection(null); }
    finally { if (current === sequence.current) setChecking(false); }
  }, [runtime]);
  useEffect(() => {
    let disposed = false;
    (async () => {
      let bundled = null; try { bundled = await runtime.loadHome(); } catch { /* manual setup remains available */ } if (disposed) return; homeRef.current = bundled; setHome(bundled);
      let current = runtime.readServer() || "";
      if (!current && bundled?.homeUrl) { try { runtime.saveServer(bundled.homeUrl); current = bundled.homeUrl; } catch { /* manual setup remains available */ } }
      serverRef.current = current; setServer(current); setUrl(current); setLoaded(true); await check(current);
    })();
    const retry = () => check(); window.addEventListener("noyau:network-return", retry); window.addEventListener("online", retry); window.addEventListener("offline", retry);
    return () => { disposed = true; sequence.current++; window.removeEventListener("noyau:network-return", retry); window.removeEventListener("online", retry); window.removeEventListener("offline", retry); };
  }, [runtime, check]);
  const setTarget = (value) => { try { runtime.saveServer(value); serverRef.current = runtime.readServer(); setServer(serverRef.current); setUrl(serverRef.current); setAdvanced(false); check(serverRef.current); } catch (reason) { setError(tr(reason.message)); } };
  // A QR code from Administration › Noyau Connect carries the instance key: pinned before the first connection.
  // A LAN QR code may carry the certificate key: pinned only if the phone measures the same key, no local CA needed.
  const scanned = useCallback(async (text) => { setScanning(false); try { const origin = serverFromScan(text); const key = homeKeyFromScan(text); if (key) pinHomeKey(origin, key); else noteLocalConnection(); const pin = pinFromScan(text); if (pin && runtime.pairing) await runtime.pairing.pinScanned(origin, pin); setTarget(origin); } catch (reason) { setError(tr(reason.message)); } }, [runtime]);
  // Wi-Fi pairing approved on the computer: pin the measured key, keep the device token, open Noyau.
  const paired = useCallback(async ({ origin, spki, token }) => {
    await runtime.pairing.pin(origin, spki);
    runtime.saveServer(origin); runtime.rememberToken?.(token); noteLocalConnection();
    serverRef.current = runtime.readServer(); setServer(serverRef.current); setUrl(serverRef.current); setPairingWith(null); setAdvanced(false);
    let result = null; try { result = await runtime.probe(serverRef.current); } catch { /* shown by the status card */ }
    if (result?.reachable) onOnline(result); else check(serverRef.current);
  }, [runtime, onOnline, check]);
  const wifi = runtime.pairing ? <WifiServers pairing={runtime.pairing} onPick={(value) => { setError(""); setPairingWith(value); }} /> : null;
  const install = () => Promise.resolve(runtime.openLink?.(installPageUrl())).catch((reason) => setError(reason.message));
  // A cancelled share sheet is not an error.
  const shareLink = () => Promise.resolve(runtime.share?.(tr("Installer Noyau sur mon ordinateur :"), installPageUrl())).catch((reason) => { if (reason?.name !== "AbortError" && !/cancel/i.test(reason?.message || "")) setError(tr("Partage impossible : ouvrez {0} sur votre ordinateur.", installPageUrl())); });
  const startDemo = () => runtime.startDemo?.();
  if (scanning) return <QrScanner onResult={scanned} onClose={() => setScanning(false)} />;
  const openHome = (runtime.noyauHome ?? NOYAU_HOME_APP) ? () => { setError(""); setFinding(true); } : null;
  const firstRun = loaded && !server;
  return <main className="native-welcome"><section className="native-welcome__card">
    <div className="native-welcome__brand"><img src="/icon.svg" alt="" /><h1>{tr("Noyau")}</h1><p>{tr("Votre espace, partout avec vous.")}</p></div>
    {pairingWith ? <WifiPairing server={pairingWith} pairing={runtime.pairing} onPaired={paired} onBack={() => setPairingWith(null)} /> : finding ? <NoyauHomeFinder store={runtime.store ?? STORE_BUILD} client={runtime.noyauHomeClient || null} billing={runtime.billing} nativeBilling={runtime.nativeBilling} openLink={runtime.openLink} onPick={(value) => { setFinding(false); markHomeServer(value); setTarget(value); }} onClose={() => setFinding(false)} /> : firstRun && discovering ? <DiscoverNoyau onShare={shareLink} onDemo={startDemo} onSite={install} onBack={() => setDiscovering(false)} /> : firstRun ? <ConnectFirst onScan={() => { setError(""); setScanning(true); }} onSubmit={setTarget} onDemo={startDemo} onDiscover={() => { setError(""); setDiscovering(true); }} onHome={openHome} wifi={wifi} /> : <>
      <div className="native-welcome__status" role="status"><span className={`native-welcome__dot ${connection?.reachable ? "online" : ""}`} /><div><strong>{checking ? tr("Vérification de votre connexion…") : connection?.reachable ? tr("Noyau est accessible") : tr("Noyau est hors ligne")}</strong><small>{network ? tr(networkLabel(network)) : tr("Réseau en cours de vérification")}{" "}{tr("· état VPN non vérifiable")}</small></div><button type="button" onClick={() => check()} disabled={checking} aria-label={tr("Vérifier la connexion")}>↻</button></div>
      {server && <p className="native-welcome__server" title={server}>{server.replace(/^https:\/\//, "")}</p>}
      {server && <HomeE2eStatus server={server} onRetry={() => check()} />}
      <div className="native-welcome__actions"><button type="button" className="native-welcome__online" disabled={!connection?.reachable || checking} onClick={() => onOnline(connection)}><span><AppIcon name="home"/></span><span><strong>{connection?.authenticated ? tr("Ouvrir Noyau") : tr("Se connecter à Noyau")}</strong><small>{tr("À la maison ou avec votre VPN")}</small></span><b>→</b></button><button type="button" className="native-welcome__offline" onClick={onOffline}><span><AppIcon name="folder"/></span><span><strong>{tr("Continuer hors ligne")}</strong><small>{tr("Courses, tâches et calendrier enregistrés")}</small></span><b>→</b></button></div>
      <p className="native-welcome__hint">{tr("La première synchronisation des tâches et du calendrier nécessite une connexion. Courses reste disponible sans réseau.")}</p>
      {!checking && !connection?.reachable && <p className="native-welcome__hint">{tr("Connectez-vous au Wi-Fi de la maison ou activez votre VPN, puis réessayez. Le VPN n’est pas détectable de façon fiable par l’application.")}</p>}
      {!checking && !connection?.reachable && openHome && !isHomeServer(server) && <div className="native-welcome__actions native-welcome__home-offer"><button type="button" className="native-welcome__offline" onClick={openHome}><span><AppIcon name="home"/></span><span><strong>{tr("Hors de chez vous ? Essayez Noyau Connect")}</strong><small>{tr("Joignez votre ordinateur de partout, sans VPN, avec les notifications.")}</small></span><b>→</b></button></div>}
      {home?.hasCertificate && !connection?.reachable && <details className="native-welcome__help"><summary>{tr("Connexion sécurisée impossible ?")}</summary><p>{tr("Sur un nouvel appareil, le certificat public")}{" "}<strong>{tr("Noyau Local CA")}</strong>{" "}{tr("peut être nécessaire. Installez-le uniquement si vous reconnaissez votre serveur : il permet à cet appareil de lui faire confiance.")}</p>{home.caFingerprint && <small>{tr("Empreinte SHA-256 :")}{" "}{home.caFingerprint}</small>}<button type="button" onClick={() => runtime.shareCertificate().catch((reason) => setError(reason.message))}>{tr("Partager le certificat Noyau")}</button><p>{runtime.platform() === "ios" ? tr("Enregistrez le certificat dans Fichiers, ouvrez-le, puis installez le profil dans Réglages. Activez ensuite sa confiance dans Général → Informations → Réglages des certificats.") : tr("Enregistrez le certificat puis installez-le dans les réglages de sécurité Android.")}{" "}{tr("Revenez ici et vérifiez à nouveau.")}</p></details>}
      <div className="native-welcome__links"><button type="button" onClick={() => check()} disabled={checking}>{tr("Réessayer")}</button><button type="button" onClick={() => setAdvanced(!advanced)}>{advanced ? tr("Masquer les options") : tr("Options de connexion")}</button><button type="button" onClick={startDemo}>{tr("Essayer la démo")}</button>{onClose && <button type="button" onClick={onClose}>{tr("Fermer")}</button>}</div>
      {advanced && wifi}
      {advanced && <form className="native-welcome__advanced" onSubmit={(event) => { event.preventDefault(); setTarget(url); }}><label htmlFor="native-server">{tr("Adresse HTTPS du serveur privé")}</label><input id="native-server" type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://serveur:4242" autoCapitalize="none" autoCorrect="off" /><button type="submit">{tr("Utiliser cette adresse")}</button><button type="button" onClick={() => { setError(""); setScanning(true); }}>{tr("Scanner le QR code")}</button>{home?.homeUrl && home.homeUrl !== server && <button type="button" onClick={() => setTarget(homeRef.current.homeUrl)}>{tr("Utiliser l’adresse de la maison")}</button>}{openHome && <button type="button" onClick={openHome}>{tr("Trouver mon instance avec Noyau Connect")}</button>}</form>}
    </>}
    {error && <p className="native-welcome__error" role="alert">{error}</p>}
  </section></main>;
}

export function NativeDownloads({ api }) {
  const [open, setOpen] = useState(false); const [releases, setReleases] = useState(null);
  useEffect(() => { const show = () => { setOpen(true); api("/api/mobile/releases").then(setReleases).catch(() => setReleases({})); }; window.addEventListener("noyau:open-install", show); return () => window.removeEventListener("noyau:open-install", show); }, [api]);
  if (!open || isNative) return null;
  return <Modal onClose={() => setOpen(false)} size="sm" className="native-downloads-modal" title={tr("Applications Noyau")} description={tr("APK Android et IPA iPhone · pas de nouvelle installation PWA.")} actions={[{ key: "close", label: tr("Fermer"), onClick: () => setOpen(false) }]}>
    {releases?.android
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.android.url}>{tr("Télécharger APK")}{" "}{releases.android.version}</a><small className="muted">{releases.android.kind === "debug" ? tr("Version de test signée debug") : tr("Version signée")}</small></div>
      : <p>{tr("APK : préparation en cours.")}</p>}
    {releases?.ios
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.ios.url}>{tr("Télécharger IPA")}{" "}{releases.ios.version}</a></div>
      : <p>{tr("IPA installable : signature Apple, provisioning et archive Xcode sur Mac requis.")}</p>}
    <p>{tr("Le site ordinateur reste disponible. L'ancienne PWA n'est pas détruite avant remplacement des applications installées.")}</p>
  </Modal>;
}
