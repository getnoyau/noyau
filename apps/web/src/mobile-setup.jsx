// SPDX-License-Identifier: AGPL-3.0-only
import { AppIcon } from "./app-icon.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { isNative, nativeServer, saveNativeServer, openRetailer, nativeNetworkStatus, shareNativeCertificate, downloadNativeRelease } from "./native-mobile.js";
import { loadBundledHome, networkLabel, probeNoyau, wireGuardConfigured } from "./native-connection.js";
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
  if (!["android", "ios"].includes(platform) || !release?.filename) throw new Error(tr("mobile.appUnavailable"));
  await downloadNativeRelease(new URL(`/api/mobile/releases/${platform}/file`, nativeServer()).href, release.filename, { install });
}

export function MobileApplicationSettings({ api }) {
  // App des stores : les mises à jour passent par le store, pas de binaire à télécharger.
  if (STORE_BUILD && isNative) return null;
  const [releases, setReleases] = useState(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const load = () => { setError(""); api("/api/mobile/releases").then(setReleases).catch(() => setError(tr("mobile.serverUnreachableReconnectHomeWi"))); };
  useEffect(load, [api]);
  return <><article className="mobile-release-intro"><span className="setting-symbol"><AppIcon name="phone"/></span><div><strong>{tr("mobile.mobileApp")}</strong><small>{tr("mobile.androidIphoneDownloadedServer")}</small>{error && <small role="status">{error}</small>}</div><button className="ghost" onClick={load}>{tr("common.refresh")}</button></article>{[["android", "", "APK Android"], ["ios", "", "IPA iPhone / iPad"]].map(([platform, icon, title]) => { const release = releases?.[platform]; return <article className="mobile-release-row" key={platform}><span className="setting-symbol"><AppIcon name="phone"/></span><div><strong>{title}{release ? ` · ${release.version}` : ""}</strong><small>{release ? release.kind === "debug" ? tr("mobile.debugSignedTestBuildAndroid") : release.kind === "development" ? tr("mobile.developmentBuildAuthorizedIphoneDeveloper") : platform === "ios" ? tr("mobile.signedArchiveInstallsAccordingApple") : tr("mobile.signedApp") : platform === "ios" ? tr("mobile.needsAppleSignatureXcodeArchive") : releases ? tr("mobile.noVersionPublishedServer") : tr("mobile.readingAvailableVersions")}</small></div>{release ? isNative ? <button className="primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await openRelease(release, platform, platform === "android" && Capacitor.getPlatform() === "android"); } catch (reason) { setError(reason.message); } finally { setBusy(false); } }}>{platform === "android" && Capacitor.getPlatform() === "android" ? tr("mobile.installUpdate") : tr("mobile.saveShare", platform === "android" ? "APK" : "IPA")}</button> : <a className="button primary" href={`/api/mobile/releases/${platform}/file`} download={release.filename}>{tr("common.download")}{" "}{platform === "android" ? "APK" : "IPA"}</a> : <b className="setting-muted">{tr("mobile.notPublished")}</b>}</article>; })}</>;
}

async function shareInstallLink(text, url) {
  if (isNative) { const { Share } = await import("@capacitor/share"); await Share.share({ title: "Noyau", text, url, dialogTitle: tr("mobile.sendMeInstallLink") }); return; }
  if (navigator.share) { await navigator.share({ title: "Noyau", text, url }); return; }
  await navigator.clipboard?.writeText(`${text} ${url}`);
}

const defaultRuntime = { readServer: nativeServer, saveServer: saveNativeServer, loadHome: loadBundledHome, network: nativeNetworkStatus, probe: probeNoyau, shareCertificate: shareNativeCertificate, platform: () => Capacitor.getPlatform(), startDemo: () => startNativeDemo(), openLink: openRetailer, share: shareInstallLink, pairing: nativePairing(), rememberToken: rememberSessionToken };

// Premier lancement sans serveur connu (app des stores) : QR code ou adresse, démo sans serveur, lien d'installation.
function ConnectFirst({ onScan, onSubmit, onDemo, onDiscover, onHome = null, wifi = null }) {
  const [address, setAddress] = useState("");
  return <section className="native-welcome__connect" aria-labelledby="native-connect-title">
    <h2 id="native-connect-title">{tr("mobile.connectNoyauServer")}</h2>
    <p className="native-welcome__lead">{tr("mobile.noyauRunsOwnComputerServer")}</p>
    {wifi}
    {wifi && <div className="native-welcome__or" aria-hidden="true"><span>{tr("common.or")}</span></div>}
    <button type="button" className="native-welcome__primary" onClick={onScan}><AppIcon name="scan" size={20} /><span>{tr("mobile.scanQrCode")}</span></button>
    <p className="native-welcome__scan-hint">{tr("mobile.computerOpenNoyauThenSettings")}</p>
    <form className="native-welcome__address" onSubmit={(event) => { event.preventDefault(); onSubmit(address); }}>
      <label htmlFor="native-first-server">{tr("mobile.enterServerAddress")}</label>
      <div><input id="native-first-server" type="url" inputMode="url" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="https://noyau.example.com" autoCapitalize="none" autoCorrect="off" spellCheck={false} /><button type="submit" disabled={!address.trim()}>{tr("common.connect")}</button></div>
    </form>
    {onHome && <button type="button" className="native-welcome__demo" onClick={onHome}><AppIcon name="home" size={18} /><span><strong>{tr("mobile.findMyInstanceNoyauConnect")}</strong><small>{tr("mobile.emailSignNoVpn")}</small></span></button>}
    <div className="native-welcome__or" aria-hidden="true"><span>{tr("common.or")}</span></div>
    <button type="button" className="native-welcome__demo" onClick={onDemo}><AppIcon name="play" size={18} /><span><strong>{tr("mobile.tryDemo")}</strong><small>{tr("mobile.sampleDataNoServerAccount")}</small></span></button>
    <button type="button" className="native-welcome__discover-cta" onClick={onDiscover}><span><strong>{tr("mobile.noNoyauComputerYet")}</strong><small>{tr("mobile.seeWhatAppDoes")}</small></span><AppIcon name="chevron" size={18} /></button>
  </section>;
}

const DOWNLOAD_PATHS = { fr: "/fr/telecharger/", es: "/es/descargar/", de: "/de/download/", en: "/download/" };
export const installPageUrl = (language = currentLanguage()) => `${PROJECT_URL}${DOWNLOAD_PATHS[language] || DOWNLOAD_PATHS.en}`;

// Someone who found the app in a store, without Noyau on a computer: what it does, and how to get there from the phone.
function DiscoverNoyau({ onShare, onDemo, onSite, onBack }) {
  const points = [
    ["chat", tr("mobile.replyAgentsApproveTheirActions")],
    ["bell", tr("mobile.notificationSoonAgentDoneNeeds")],
    ["task", tr("mobile.notesTasksProjectFilesAlways")],
    ["lock", tr("mobile.freeOpenSourceEverythingStays")],
  ];
  return <section className="native-welcome__connect native-welcome__discover" aria-labelledby="native-discover-title">
    <h2 id="native-discover-title">{tr("mobile.aiAgentsPocket")}</h2>
    <p className="native-welcome__lead">{tr("mobile.noyauInstallsComputerRunsClaude")}</p>
    <ul className="native-welcome__points">{points.map(([icon, text]) => <li key={icon}><AppIcon name={icon} size={18} /><span>{text}</span></li>)}</ul>
    <ol className="native-welcome__steps">
      <li><strong>{tr("mobile.installNoyauComputer")}</strong><small>{tr("mobile.oneCommandMacosWindowsLinux")}</small></li>
      <li><strong>{tr("mobile.scanQrCodeImperative")}</strong><small>{tr("mobile.computerOpenNoyauThenSettings")}</small></li>
    </ol>
    <button type="button" className="native-welcome__primary" onClick={onShare}><AppIcon name="share" size={20} /><span>{tr("mobile.sendMeInstallLink")}</span></button>
    <button type="button" className="native-welcome__demo" onClick={onDemo}><AppIcon name="play" size={18} /><span><strong>{tr("mobile.tryDemo")}</strong><small>{tr("mobile.sampleDataNoComputerAccount")}</small></span></button>
    <div className="native-welcome__discover-links"><button type="button" className="native-welcome__inline" onClick={onSite}>{tr("mobile.visitWebsite")}</button><button type="button" className="native-welcome__inline" onClick={onBack}>{tr("mobile.iAlreadyHaveNoyau")}</button></div>
  </section>;
}

export function NativeServerSetup({ onOffline, onOnline = () => {}, onClose, runtime = defaultRuntime, startWithHome = false }) {
  const [home, setHome] = useState(null); const [server, setServer] = useState(""); const [network, setNetwork] = useState(null); const [connection, setConnection] = useState(null); const [checking, setChecking] = useState(true); const [loaded, setLoaded] = useState(false); const [advanced, setAdvanced] = useState(false); const [scanning, setScanning] = useState(false); const [url, setUrl] = useState(""); const [error, setError] = useState(""); const [finding, setFinding] = useState(startWithHome); const [discovering, setDiscovering] = useState(false); const [pairingWith, setPairingWith] = useState(null);
  const [wireGuardChoice, setWireGuardChoice] = useState(null);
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
  const setTarget = (value, options) => { try { runtime.saveServer(value, options); setWireGuardChoice(null); serverRef.current = runtime.readServer(); setServer(serverRef.current); setUrl(serverRef.current); setAdvanced(false); check(serverRef.current); } catch (reason) { setError(tr(reason.message)); } };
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
  const shareLink = () => Promise.resolve(runtime.share?.(tr("mobile.installNoyauMyComputer"), installPageUrl())).catch((reason) => { if (reason?.name !== "AbortError" && !/cancel/i.test(reason?.message || "")) setError(tr("mobile.sharingFailedOpenComputer", installPageUrl())); });
  const startDemo = () => runtime.startDemo?.();
  if (scanning) return <QrScanner onResult={scanned} onClose={() => setScanning(false)} />;
  const openHome = (runtime.noyauHome ?? NOYAU_HOME_APP) ? () => { setError(""); setFinding(true); } : null;
  const firstRun = loaded && !server;
  const isStoreBuild = runtime.store ?? STORE_BUILD;
  return <main className="native-welcome"><section className="native-welcome__card">
    <div className="native-welcome__brand"><img src="/icon.svg" alt="" /><h1>{tr("common.noyau")}</h1><p>{tr("mobile.workspaceWhereverGo")}</p></div>
    {pairingWith ? <WifiPairing server={pairingWith} pairing={runtime.pairing} onPaired={paired} onBack={() => setPairingWith(null)} /> : finding ? <NoyauHomeFinder store={isStoreBuild} client={runtime.noyauHomeClient || null} billing={runtime.billing} nativeBilling={runtime.nativeBilling} openLink={runtime.openLink} onPick={(value) => { setFinding(false); markHomeServer(value); setTarget(value); }} onClose={() => setFinding(false)} /> : firstRun && discovering ? <DiscoverNoyau onShare={shareLink} onDemo={startDemo} onSite={install} onBack={() => setDiscovering(false)} /> : firstRun ? <ConnectFirst onScan={() => { setError(""); setScanning(true); }} onSubmit={setTarget} onDemo={startDemo} onDiscover={() => { setError(""); setDiscovering(true); }} onHome={openHome} wifi={wifi} /> : <>
      <div className="native-welcome__status" role="status"><span className={`native-welcome__dot ${connection?.reachable ? "online" : ""}`} /><div><strong>{checking ? tr("mobile.checkingConnection") : connection?.reachable ? tr("mobile.noyauReachable") : tr("mobile.noyauOffline")}</strong><small>{network ? tr(networkLabel(network)) : tr("mobile.checkingNetwork")}{!isStoreBuild && <>{" "}{tr("mobile.vpnStatusCannotVerified")}</>}</small></div><button type="button" onClick={() => check()} disabled={checking} aria-label={tr("mobile.checkConnection")}>↻</button></div>
      {server && <p className="native-welcome__server" title={server}>{server.replace(/^https:\/\//, "")}</p>}
      {server && <HomeE2eStatus server={server} onRetry={() => check()} />}
      <div className="native-welcome__actions"><button type="button" className="native-welcome__online" disabled={!connection?.reachable || checking} onClick={() => onOnline(connection)}><span><AppIcon name="home"/></span><span><strong>{connection?.authenticated ? tr("mobile.openNoyau") : tr("mobile.connectNoyau")}</strong><small>{tr(isStoreBuild ? "mobile.privateServerHttpsAddress" : "mobile.homeVpn")}</small></span><b>→</b></button><button type="button" className="native-welcome__offline" onClick={onOffline}><span><AppIcon name="folder"/></span><span><strong>{tr("common.continueOffline")}</strong><small>{tr("mobile.groceriesTasksCalendarSaved")}</small></span><b>→</b></button></div>
      <p className="native-welcome__hint">{tr("mobile.firstSyncTasksCalendarNeeds")}</p>
      {!checking && !connection?.reachable && <p className="native-welcome__hint">{tr(isStoreBuild ? "mobile.checkServerAddressAndConnection" : "mobile.connectHomeWiFiTurn")}</p>}
      {!checking && !connection?.reachable && openHome && !isHomeServer(server) && <div className="native-welcome__actions native-welcome__home-offer"><button type="button" className="native-welcome__offline" onClick={openHome}><span><AppIcon name="home"/></span><span><strong>{tr("mobile.awayHomeTryNoyauConnect")}</strong><small>{tr(isStoreBuild ? "mobile.connectFromAnywhere" : "common.reachComputerAnywhereWithoutVpn")}</small></span><b>→</b></button></div>}
      {home?.hasCertificate && !connection?.reachable && <details className="native-welcome__help"><summary>{tr("mobile.cantConnectSecurely")}</summary><p>{tr("mobile.newDevicePublicCertificate")}{" "}<strong>{tr("mobile.noyauLocalCa")}</strong>{" "}{tr("mobile.mayNeededInstallOnlyIf")}</p>{home.caFingerprint && <small>{tr("mobile.sha256Fingerprint")}{" "}{home.caFingerprint}</small>}<button type="button" onClick={() => runtime.shareCertificate().catch((reason) => setError(reason.message))}>{tr("mobile.shareNoyauCertificate")}</button><p>{runtime.platform() === "ios" ? tr("mobile.saveCertificateFilesOpenThen") : tr("mobile.saveCertificateThenInstallAndroid")}{" "}{tr("mobile.comeBackHereCheckAgain")}</p></details>}
      <div className="native-welcome__links"><button type="button" onClick={() => check()} disabled={checking}>{tr("common.retry")}</button><button type="button" onClick={() => setAdvanced(!advanced)}>{advanced ? tr("mobile.hideOptions") : tr("mobile.connectionOptions")}</button><button type="button" onClick={startDemo}>{tr("mobile.tryDemo")}</button>{onClose && <button type="button" onClick={onClose}>{tr("common.close")}</button>}</div>
      {advanced && wifi}
      {advanced && <form className="native-welcome__advanced" onSubmit={(event) => { event.preventDefault(); setTarget(url, isStoreBuild ? undefined : { wireGuard: wireGuardChoice ?? wireGuardConfigured(url) }); }}><label htmlFor="native-server">{tr("mobile.privateServerHttpsAddress")}</label><input id="native-server" type="url" value={url} onChange={(event) => { setUrl(event.target.value); setWireGuardChoice(null); }} placeholder="https://serveur:4242" autoCapitalize="none" autoCorrect="off" />{!isStoreBuild && <label className="native-welcome__vpn"><input type="checkbox" checked={wireGuardChoice ?? wireGuardConfigured(url)} onChange={(event) => setWireGuardChoice(event.target.checked)} />{tr("mobile.iUseWireguardReachServer")}</label>}<button type="submit">{tr("mobile.useAddress")}</button><button type="button" onClick={() => { setError(""); setScanning(true); }}>{tr("mobile.scanQrCode")}</button>{home?.homeUrl && home.homeUrl !== server && <button type="button" onClick={() => setTarget(homeRef.current.homeUrl)}>{tr("mobile.useHomeAddress")}</button>}{openHome && <button type="button" onClick={openHome}>{tr("mobile.findMyInstanceNoyauConnect")}</button>}</form>}
    </>}
    {error && <p className="native-welcome__error" role="alert">{error}</p>}
  </section></main>;
}

export function NativeDownloads({ api }) {
  const [open, setOpen] = useState(false); const [releases, setReleases] = useState(null);
  useEffect(() => { const show = () => { setOpen(true); api("/api/mobile/releases").then(setReleases).catch(() => setReleases({})); }; window.addEventListener("noyau:open-install", show); return () => window.removeEventListener("noyau:open-install", show); }, [api]);
  if (!open || isNative) return null;
  return <Modal onClose={() => setOpen(false)} size="sm" className="native-downloads-modal" title={tr("mobile.noyauApps")} description={tr("mobile.androidApkIphoneIpaNo")} actions={[{ key: "close", label: tr("common.close"), onClick: () => setOpen(false) }]}>
    {releases?.android
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.android.url}>{tr("mobile.downloadApk")}{" "}{releases.android.version}</a><small className="muted">{releases.android.kind === "debug" ? tr("mobile.debugSignedTestBuild") : tr("mobile.signedBuild")}</small></div>
      : <p>{tr("mobile.apkBeingPrepared")}</p>}
    {releases?.ios
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.ios.url}>{tr("mobile.downloadIpa")}{" "}{releases.ios.version}</a></div>
      : <p>{tr("mobile.installableIpaAppleSigningProvisioning")}</p>}
    <p>{tr("mobile.desktopSiteStaysAvailableOld")}</p>
  </Modal>;
}
