// SPDX-License-Identifier: AGPL-3.0-only
import { AppIcon } from "./app-icon.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { isNative, nativeServer, saveNativeServer, openRetailer, nativeNetworkStatus, shareNativeCertificate, downloadNativeRelease } from "./native-mobile.js";
import { loadBundledHome, probeNoyau } from "./native-connection.js";
import { Capacitor } from "@capacitor/core";
import { PROJECT_URL, STORE_BUILD, serverFromScan, startNativeDemo } from "./native-store.js";
import { QrScanner } from "./mobile/qr-scanner.jsx";
import { NOYAU_HOME_APP, NoyauHomeFinder } from "./noyau-home-finder.jsx";
import { HomeE2eStatus } from "./noyau-home-e2e-status.jsx";
import { homeKeyFromScan, markHomeServer, pinHomeKey } from "./noyau-home-e2e.js";
import { noteLocalConnection } from "./noyau-home-offer.js";
import { WifiPairing } from "./mobile/wifi-setup.jsx";
import { ComputerList } from "./mobile/computer-list.jsx";
import { AddressScreen } from "./mobile/address-screen.jsx";
import { certificateProblem, isPrivateAddress, nativePairing, pinFromScan } from "./wifi-pairing-native.js";
import { forgetServer, knownServer, rememberServer, serverSession } from "./known-servers.js";
import { adoptSameComputer, otherPortOfSameComputer } from "./same-computer.js";
import { withTimeout } from "./with-timeout.js";
import { rememberSessionToken } from "./session-token.js";
import { Modal } from "./ui/modal.jsx";
import "./mobile-setup.css";
import { currentLanguage, tr } from "./i18n.js";

async function openRelease(release, platform, install = false) {
  if (!["android", "ios"].includes(platform) || !release?.filename) throw new Error(tr("mobile.appUnavailable"));
  await downloadNativeRelease(new URL(`/api/mobile/releases/${platform}/file`, nativeServer()).href, release.filename, { install });
}

export function MobileApplicationSettings({ api }) {
  // Store app: updates go through the store, no binary to download.
  if (STORE_BUILD && isNative) return null;
  return <MobileReleases api={api}/>;
}

function MobileReleases({ api }) {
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
    <p className="native-welcome__lead">{tr("mobile.discoverLead")}</p>
    <ol className="native-welcome__steps">
      <li><strong>{tr("mobile.installNoyauComputer")}</strong><small>{tr("mobile.oneCommandMacosWindowsLinux")}</small></li>
      <li><strong>{tr("mobile.scanQrCodeImperative")}</strong><small>{tr("mobile.qrWhere")}</small></li>
    </ol>
    <details className="native-welcome__more">
      <summary>{tr("mobile.whatAppDoes")}</summary>
      <ul className="native-welcome__points">{points.map(([icon, text]) => <li key={icon}><AppIcon name={icon} size={18} /><span>{text}</span></li>)}</ul>
    </details>
    <button type="button" className="native-welcome__primary" onClick={onShare}><AppIcon name="share" size={20} /><span>{tr("mobile.sendMeInstallLink")}</span></button>
    <button type="button" className="native-welcome__demo" onClick={onDemo}><AppIcon name="play" size={18} /><span><strong>{tr("mobile.tryDemo")}</strong><small>{tr("mobile.sampleDataNoComputerAccount")}</small></span></button>
    <div className="native-welcome__discover-links"><button type="button" className="native-welcome__inline" onClick={onSite}>{tr("mobile.visitWebsite")}</button><button type="button" className="native-welcome__inline" onClick={onBack}>{tr("mobile.iAlreadyHaveNoyau")}</button></div>
  </section>;
}

// Whatever a check waits for, the screen says something within this.
const CHECK_DEADLINE_MS = 14_000;

const nameOf = (origin) => knownServer(origin)?.name || new URL(origin).hostname;

// What the main screen says about the server in use: a title, one sentence, and at most one button.
function describe({ server, outcome, network }) {
  if (network && !network.connected) return { title: tr("mobile.noNetworkTitle"), text: tr("mobile.turnOnWiFiOrVpn") };
  if (!server) return { title: tr("mobile.chooseYourComputer"), text: tr("mobile.computerRunningNoyau") };
  // A computer without a name is named after its address: not shown twice.
  const address = server.replace(/^https:\/\//, "");
  const detail = address === nameOf(server) ? "" : address;
  if (!outcome) return { title: tr("mobile.connecting", nameOf(server)), text: detail };
  if (outcome.reachable) return { title: nameOf(server), text: detail };
  if (outcome.problem === "changed") return { title: tr("mobile.identityChangedTitle", nameOf(server)), text: tr("mobile.identityChangedText") };
  if (outcome.problem === "unknown") return { title: tr("mobile.identityUnverifiedTitle", nameOf(server)), text: tr("mobile.identityUnverifiedText") };
  return { title: tr("mobile.unreachableTitle", nameOf(server)), text: new URL(server).port ? tr("mobile.unreachableText") : tr("mobile.unreachableAddPort") };
}

export function NativeServerSetup({ onOffline, onOnline = () => {}, onClose, runtime = defaultRuntime, startWithHome = false }) {
  const [home, setHome] = useState(null); const [server, setServer] = useState(""); const [network, setNetwork] = useState(null); const [checking, setChecking] = useState(true); const [loaded, setLoaded] = useState(false); const [error, setError] = useState("");
  // The last finished check of this server, kept while the next one runs so the screen does not blink.
  const [outcome, setOutcome] = useState(null);
  // The port that did not answer, when the other one of the same computer is used instead.
  const [silentPort, setSilentPort] = useState("");
  // One screen at a time: "main", "address", "scan", "home" (Noyau Connect), "discover" or "pair".
  const [screen, setScreen] = useState(startWithHome ? "home" : "main"); const [pairingWith, setPairingWith] = useState(null);
  const sequence = useRef(0); const serverRef = useRef(""); const homeRef = useRef(null); const openedWith = useRef("");
  // The session and pin of this computer's other port, only after the key measured there matches.
  const adopt = useCallback((origin, options) => adoptSameComputer(origin, { pairing: runtime.pairing, current: runtime.readServer(), ...options }).catch(() => false), [runtime]);
  const check = useCallback(async (target = serverRef.current) => {
    const current = ++sequence.current; const isStale = () => current !== sequence.current;
    setChecking(true); setError(""); setSilentPort("");
    const reach = async (origin) => {
      await adopt(origin);
      let result = await runtime.probe(origin);
      if (!result.authenticated && !isStale() && await adopt(origin, { isRefused: true })) result = await runtime.probe(origin);
      return result;
    };
    const run = async () => {
      const status = await runtime.network(); if (isStale()) return; setNetwork(status);
      if (!target) { setOutcome(null); return; }
      let origin = target;
      try {
        let result;
        try { result = await reach(origin); } catch (failure) {
          const other = failure?.answered ? null : await otherPortOfSameComputer(origin, { pairing: runtime.pairing });
          if (!other || isStale()) throw failure;
          runtime.saveServer(other);
          serverRef.current = runtime.readServer(); setServer(serverRef.current); setSilentPort(new URL(origin).port);
          // An address never verified nor signed in to is not a second computer in the list.
          if (!knownServer(origin)?.pin && !serverSession(origin, serverRef.current)) forgetServer(origin);
          origin = other; result = await reach(origin);
        }
        if (isStale()) return;
        setOutcome(result); rememberServer(origin);
      } catch (failure) {
        if (isStale()) return;
        const problem = failure?.answered ? null : await certificateProblem({ origin, pin: knownServer(origin)?.pin, pairing: runtime.pairing });
        if (!isStale()) setOutcome({ reachable: false, problem });
      }
    };
    try { await withTimeout(run(), CHECK_DEADLINE_MS); }
    catch { if (!isStale()) { sequence.current++; setOutcome({ reachable: false, problem: null }); setChecking(false); } return; }
    if (!isStale()) setChecking(false);
  }, [runtime, adopt]);
  useEffect(() => {
    let disposed = false;
    (async () => {
      let bundled = null; try { bundled = await withTimeout(runtime.loadHome(), 3000); } catch { /* manual setup remains available */ } if (disposed) return; homeRef.current = bundled; setHome(bundled);
      let current = runtime.readServer() || "";
      if (!current && bundled?.homeUrl) { try { runtime.saveServer(bundled.homeUrl); current = bundled.homeUrl; } catch { /* manual setup remains available */ } }
      if (current) { try { rememberServer(current); } catch { /* an old address that is not HTTPS */ } }
      openedWith.current = current; serverRef.current = current; setServer(current); setLoaded(true); await check(current);
    })();
    const retry = () => check(); window.addEventListener("noyau:network-return", retry); window.addEventListener("online", retry); window.addEventListener("offline", retry);
    return () => { disposed = true; sequence.current++; window.removeEventListener("noyau:network-return", retry); window.removeEventListener("online", retry); window.removeEventListener("offline", retry); };
  }, [runtime, check]);
  const setTarget = useCallback((value, options) => {
    try {
      runtime.saveServer(value, options); setError(""); setOutcome(null); setScreen("main");
      serverRef.current = runtime.readServer(); setServer(serverRef.current); check(serverRef.current);
    } catch (reason) { setError(tr(reason.message)); }
  }, [runtime, check]);
  // A QR code from Administration › Noyau Connect carries the instance key: pinned before the first connection.
  // A LAN QR code may carry the certificate key: pinned only if the phone measures the same key, no local CA needed.
  const scanned = useCallback(async (text) => {
    setScreen("main");
    try {
      const origin = serverFromScan(text); const key = homeKeyFromScan(text);
      if (key) pinHomeKey(origin, key); else noteLocalConnection();
      const pin = pinFromScan(text);
      if (pin && runtime.pairing) { await runtime.pairing.pinScanned(origin, pin); rememberServer(origin, { pin }); }
      setTarget(origin);
    } catch (reason) { setError(tr(reason.message)); }
  }, [runtime, setTarget]);
  // Pairing allowed on the computer: pin the measured key, keep the device token, open Noyau.
  const paired = useCallback(async ({ origin, spki, token }) => {
    await runtime.pairing.pin(origin, spki);
    rememberServer(origin, { name: pairingWith?.name, pin: spki });
    // The session kept for this server is restored first: the new token then replaces it.
    runtime.saveServer(origin); runtime.rememberToken?.(token); noteLocalConnection(); setOutcome(null);
    serverRef.current = runtime.readServer(); setServer(serverRef.current); setPairingWith(null); setScreen("main");
    let result = null; try { result = await runtime.probe(serverRef.current); } catch { /* shown by the main screen */ }
    if (result?.reachable) onOnline(result); else check(serverRef.current);
  }, [runtime, onOnline, check, pairingWith]);
  const pair = (value) => { setError(""); setPairingWith(value); setScreen("pair"); };
  // The code only works on a private address: any other one is used as it is. A computer already verified is used
  // again at once; a new one, or this failing one, goes through the code.
  const pick = async (computer) => {
    if (computer.origin !== server) await adopt(computer.origin);
    if (!runtime.pairing || !isPrivateAddress(computer.origin) || (computer.origin !== server && knownServer(computer.origin)?.pin)) setTarget(computer.origin); else pair(computer);
  };
  const show = (name) => { setError(""); setScreen(name); };
  const install = () => Promise.resolve(runtime.openLink?.(installPageUrl())).catch((reason) => setError(reason.message));
  // A cancelled share sheet is not an error.
  const shareLink = () => Promise.resolve(runtime.share?.(tr("mobile.installNoyauMyComputer"), installPageUrl())).catch((reason) => { if (reason?.name !== "AbortError" && !/cancel/i.test(reason?.message || "")) setError(tr("mobile.sharingFailedOpenComputer", installPageUrl())); });
  const startDemo = () => runtime.startDemo?.();
  if (screen === "scan") return <QrScanner onResult={scanned} onClose={() => setScreen("main")} />;
  const hasHome = Boolean(runtime.noyauHome ?? NOYAU_HOME_APP);
  const isStoreBuild = runtime.store ?? STORE_BUILD;
  const { title, text } = describe({ server, outcome, network });

  let body;
  if (screen === "pair") body = <WifiPairing server={pairingWith} pairing={runtime.pairing} onPaired={paired} onBack={() => setScreen("main")} />;
  else if (screen === "home") body = <NoyauHomeFinder store={isStoreBuild} client={runtime.noyauHomeClient || null} billing={runtime.billing} nativeBilling={runtime.nativeBilling} openLink={runtime.openLink} onPick={(value) => { markHomeServer(value); setTarget(value); }} onClose={() => setScreen("main")} />;
  else if (screen === "discover") body = <DiscoverNoyau onShare={shareLink} onDemo={startDemo} onSite={install} onBack={() => setScreen("main")} />;
  else if (screen === "address") body = <AddressScreen server={server} store={isStoreBuild} home={home} platform={runtime.platform()} error={error} onSubmit={setTarget} onBack={() => show("main")} onShareCertificate={() => runtime.shareCertificate().catch((reason) => setError(reason.message))} />;
  else body = <>
    <header className="native-welcome__head" role="status"><h1>{loaded ? title : tr("common.noyau")}</h1>{loaded && text && <p>{text}</p>}</header>
    {silentPort && <p className="native-welcome__lead" role="status">{tr("mobile.usingOtherPort", silentPort, new URL(server).port)}</p>}
    {server && <HomeE2eStatus server={server} onRetry={() => check()} />}
    {outcome?.reachable && <button type="button" className="native-welcome__primary" disabled={checking} onClick={() => onOnline(outcome)}>{outcome.authenticated ? tr("mobile.openNoyau") : tr("mobile.connectNoyau")}</button>}
    {outcome?.problem && <button type="button" className="native-welcome__primary" onClick={() => pair({ origin: server, name: nameOf(server) })}><AppIcon name="lock" size={20} /><span>{tr("mobile.compareCode")}</span></button>}
    {outcome && !outcome.reachable && !outcome.problem && <button type="button" className="native-welcome__primary" disabled={checking} onClick={() => check()}>{checking ? tr("mobile.checkingConnection") : tr("common.retry")}</button>}
    {loaded && <ComputerList pairing={runtime.pairing} current={server} hidden={outcome?.problem ? server : ""} onPick={pick} />}
    <div className="native-welcome__pair">
      <button type="button" className="native-welcome__secondary" onClick={() => show("scan")}><AppIcon name="scan" size={18} /><span>{tr("mobile.scanQrShort")}</span></button>
      <button type="button" className="native-welcome__secondary" onClick={() => show("address")}><AppIcon name="globe" size={18} /><span>{tr("mobile.otherAddress")}</span></button>
    </div>
  </>;

  return <main className="native-welcome"><section className="native-welcome__card">
    <img className="native-welcome__logo" src="/icon.svg" alt={tr("common.noyau")} />
    {body}
    {error && screen !== "address" && <p className="native-welcome__error" role="alert">{error}</p>}
    {screen === "main" && <nav className="native-welcome__links" aria-label={tr("mobile.otherChoices")}>
      {loaded && !server && <button type="button" onClick={() => show("discover")}>{tr("mobile.noNoyauYetShort")}</button>}
      {server && <button type="button" onClick={onOffline}>{tr("mobile.offlineShort")}</button>}
      <button type="button" onClick={startDemo}>{tr("mobile.tryDemo")}</button>
      {hasHome && <button type="button" onClick={() => show("home")}>{tr("mobile.noyauConnectShort")}</button>}
      {onClose && server === openedWith.current && <button type="button" onClick={onClose}>{tr("common.close")}</button>}
    </nav>}
  </section></main>;
}

export function NativeDownloadsDialog({ api, onClose }) {
  const [releases, setReleases] = useState(null);
  useEffect(() => { api("/api/mobile/releases").then(setReleases).catch(() => setReleases({})); }, [api]);
  return <Modal onClose={onClose} size="sm" className="native-downloads-modal" title={tr("mobile.noyauApps")} description={tr("mobile.androidApkIphoneIpaNo")} actions={[{ key: "close", label: tr("common.close"), onClick: onClose }]}>
    {releases?.android
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.android.url}>{tr("mobile.downloadApk")}{" "}{releases.android.version}</a><small className="muted">{releases.android.kind === "debug" ? tr("mobile.debugSignedTestBuild") : tr("mobile.signedBuild")}</small></div>
      : <p>{tr("mobile.apkBeingPrepared")}</p>}
    {releases?.ios
      ? <div className="native-downloads-row"><a className="ny-btn ny-btn--primary" href={releases.ios.url}>{tr("mobile.downloadIpa")}{" "}{releases.ios.version}</a></div>
      : <p>{tr("mobile.installableIpaAppleSigningProvisioning")}</p>}
    <p>{tr("mobile.desktopSiteStaysAvailableOld")}</p>
  </Modal>;
}
