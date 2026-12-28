// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { AskBanner, DriveBar, FullscreenButton, isPhone, useDriveView } from "./drive-tools.jsx";
import { LiveStage } from "./live-stage.jsx";
import { TypeBar } from "./type-bar.jsx";
import { BotCheckNotice } from "./bot-check-notice.jsx";
import { HANDOVER_EVENT, suitsUserChrome, useUserChrome } from "./continue-in-chrome.jsx";
import { VaultSheet } from "./vault-sheet.jsx";
import { annotationContext, stepLabel } from "./mission-browser-context.js";
import { RecordingsList } from "./recordings-list.jsx";
import { CHROME_PATIENCE_MS, useMissionBrowser } from "./use-mission-browser.js";
import "./mission-browser.css";

const VIEWPORT_OPTIONS = [["desktop", "missionBrowser.viewportDesktop"], ["tablet", "missionBrowser.viewportTablet"], ["mobile", "missionBrowser.viewportPhone"]];
const TOOLS = [["interact", "globe", "missionBrowser.toolInteract"], ["point", "search", "missionBrowser.toolPoint"], ["box", "grid", "missionBrowser.toolBox"]];

function AnnotationCard({ annotation, onSend, onDiscard }) {
  const [note, setNote] = useState(annotation.note || "");
  return (
    <div className="mission-browser-annotation" data-testid="mission-browser-annotation">
      {annotation.imageUrl && <img src={annotation.imageUrl} alt={tr("missionBrowser.annotationCrop")} />}
      <div className="mission-browser-annotation-body">
        <code>{annotation.element?.selector || annotation.element?.tag || `${annotation.box.width}×${annotation.box.height}`}</code>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("browser.optionalNoteAgent")} aria-label={tr("missionBrowser.annotationNote")} />
        <div className="mission-browser-row">
          <button type="button" className="ny-btn ny-btn--primary" onClick={() => onSend({ ...annotation, note: note.trim() })}>{tr("missionBrowser.sendToAgent")}</button>
          <button type="button" className="ny-btn" onClick={onDiscard}>{tr("common.cancel")}</button>
        </div>
      </div>
    </div>
  );
}

function StartScreen({ browser, api, session, onLocalPreview }) {
  const [url, setUrl] = useState("");
  const [viewport, setViewport] = useState("desktop");
  const [servers, setServers] = useState([]);
  useEffect(() => {
    let isActive = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/dev-servers`).then((data) => {
      if (!isActive) return;
      const ports = [data?.preview?.running && data.preview.port, ...(data?.servers || []).map((server) => server?.port)].filter(Boolean);
      setServers([...new Set(ports)].map((port) => `http://127.0.0.1:${port}`));
    }).catch(() => {});
    return () => { isActive = false; };
  }, [api, session.id]);
  return (
    <div className="mission-browser-start">
      <AppIcon name="globe" size={28} />
      <h3>{tr("missionBrowser.startTitle")}</h3>
      <p className="mission-browser-muted">{tr("missionBrowser.startHint")}</p>
      <form className="mission-browser-row" onSubmit={(event) => { event.preventDefault(); browser.open({ url: url.trim() || undefined, viewport }); }}>
        <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" aria-label={tr("missionBrowser.address")} />
        <select value={viewport} onChange={(event) => setViewport(event.target.value)} aria-label={tr("browser.screenViewport")}>
          {VIEWPORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
        </select>
        <button type="submit" className="ny-btn ny-btn--primary">{tr("missionBrowser.start")}</button>
      </form>
      {servers.length > 0 && (
        <div className="mission-browser-row wrap">
          {servers.map((server) => <button key={server} type="button" className="mission-browser-chip" onClick={() => browser.open({ url: server, viewport })}>{server.replace("http://", "")}</button>)}
        </div>
      )}
      {browser.closedDuringAsk && <p className="mission-browser-notice" role="alert" data-testid="mission-browser-closed-ask">{tr("missionBrowser.closedDuringAsk")}</p>}
      {browser.isUnavailable && <p className="mission-browser-muted" role="status">{tr("missionBrowser.unavailable")}</p>}
      {onLocalPreview && <button type="button" className="mission-browser-link" onClick={onLocalPreview}>{tr("missionBrowser.useLocalPreview")}</button>}
    </div>
  );
}

// What Chrome says about sharing a lent tab with Noyau, when it is not simply on.
const REMOTE_NOTES = { hidden: "missionBrowser.lentHidden", canceled: "missionBrowser.lentCanceled", unavailable: "missionBrowser.lentUnavailable", "needs-permission": "missionBrowser.lentUnavailable" };

// The note above a lent tab with no live picture. isStuck: none is coming by itself, so the pane stops "loading".
function useLentNote({ browser, isLent }) {
  const remote = browser.state?.remote;
  const isWaiting = isLent && !REMOTE_NOTES[remote] && !browser.frame;
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    setIsLate(false);
    if (!isWaiting) return undefined;
    const timer = setTimeout(() => setIsLate(true), CHROME_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [isWaiting]);
  if (!isLent) return { note: null, isStuck: false };
  if (REMOTE_NOTES[remote]) return { note: REMOTE_NOTES[remote], isStuck: true };
  if (isWaiting && isLate) return { note: "missionBrowser.lentSilent", isStuck: true };
  return { note: remote === "on" ? null : "missionBrowser.lentConnecting", isStuck: false };
}

function Toolbar({ browser, tool, setTool, isUserDriving, onDriver, isLent, canShowInChrome = false, canHandBack = true }) {
  const isComputer = Boolean(browser.state?.computer);
  const [address, setAddress] = useState(browser.state?.url || "");
  const [isEditing, setIsEditing] = useState(false);
  useEffect(() => { if (!isEditing) setAddress(browser.state?.url || ""); }, [browser.state?.url, isEditing]);
  const recording = browser.state?.recording;
  return (
    <div className="mission-browser-toolbar">
      <div className="mission-browser-row">
        {[["back", "chevron-left"], ["reload", "refresh"]].map(([type, icon]) => (
          <button key={type} type="button" className="mission-browser-icon" disabled={!isUserDriving || (type === "back" && !browser.state?.canGoBack)} data-testid={`mission-browser-${type}`} aria-label={tr(`missionBrowser.${type}`)} title={tr(`missionBrowser.${type}`)} onClick={() => browser.act({ type })}><AppIcon name={icon} size={14} /></button>
        ))}
        <form className="mission-browser-address" onSubmit={(event) => { event.preventDefault(); setIsEditing(false); if (address.trim()) browser.navigate(address.trim()); }}>
          <input value={address} readOnly={isLent} onFocus={() => setIsEditing(!isLent)} onBlur={() => setIsEditing(false)} onChange={(event) => setAddress(event.target.value)} aria-label={tr("missionBrowser.address")} placeholder="https://" />
        </form>
        {!isLent && (
          <select value={browser.state?.viewport || "desktop"} onChange={(event) => browser.setViewport(event.target.value)} aria-label={tr("browser.screenViewport")}>
            {VIEWPORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
          </select>
        )}
      </div>
      <div className="mission-browser-row">
        <button type="button" className={`ny-btn driver ${isUserDriving ? "is-user" : "is-agent"}`} onClick={() => onDriver(isUserDriving ? "agent" : "user")} disabled={isUserDriving && !canHandBack} data-testid="mission-browser-takeover">
          <AppIcon name={isUserDriving ? "robot" : "edit"} size={14} />
          <span>{isUserDriving ? tr("missionBrowser.handBack") : tr("missionBrowser.takeOver")}</span>
        </button>
        {isLent ? <span className="mission-browser-lent-label" title={tr(isComputer ? "missionBrowser.computerHint" : "missionBrowser.lentDebugBar")} data-testid="mission-browser-lent"><AppIcon name={isComputer ? "monitor" : "globe"} size={14} /><span>{tr(isComputer ? "missionBrowser.computerTab" : "missionBrowser.lentTab")}</span>{canShowInChrome && !isComputer && <button type="button" className="mission-browser-icon" aria-label={tr("missionBrowser.showInChrome")} title={tr("missionBrowser.showInChrome")} onClick={browser.showInChrome} data-testid="mission-browser-toolbar-chrome"><AppIcon name="external" size={14} /></button>}</span> : <>
        <div className="mission-browser-tools" role="radiogroup" aria-label={tr("missionBrowser.tools")}>
          {TOOLS.map(([value, icon, label]) => (
            <button key={value} type="button" role="radio" aria-checked={tool === value} className={`mission-browser-icon${tool === value ? " is-active" : ""}`} aria-label={tr(label)} title={tr(label)} onClick={() => setTool(value)}><AppIcon name={icon} size={14} /></button>
          ))}
        </div>
        <button type="button" className={`ny-btn record${recording ? " is-recording" : ""}`} aria-label={recording ? tr("missionBrowser.stopRecording") : tr("missionBrowser.record")} onClick={() => (recording ? browser.stopRecording() : browser.startRecording(""))} data-testid="mission-browser-record">
          <span className="mission-browser-record-dot" aria-hidden="true" />
          <span className="mission-browser-record-label">{recording ? tr("missionBrowser.stopRecording") : tr("missionBrowser.record")}</span>
        </button>
        </>}
      </div>
    </div>
  );
}

// After a hand-over: say so plainly, rather than fall back to the agent's own browser looking like it waits for taps.
function ChromeAfterword({ reason, onShowAgent, onBack }) {
  const ended = reason === "ended";
  return (
    <div className="mission-browser-start" role="status" data-testid="mission-browser-chrome-after">
      <AppIcon name={ended ? "alert" : "check"} size={28} />
      <h3>{tr(ended ? "missionBrowser.chromeEndedTitle" : "missionBrowser.handedBackTitle")}</h3>
      <p className="mission-browser-muted">{tr(ended ? "missionBrowser.chromeEndedHint" : "missionBrowser.handedBackHint")}</p>
      <div className="mission-browser-row wrap">
        <button type="button" className="ny-btn ny-btn--primary" onClick={onBack} data-testid="mission-browser-after-back"><AppIcon name="chevron-left" size={14} /><span>{tr("missionBrowser.backToConversation")}</span></button>
        <button type="button" className="ny-btn" onClick={onShowAgent} data-testid="mission-browser-after-agent">{tr("missionBrowser.showAgentBrowser")}</button>
      </div>
    </div>
  );
}

// path "/browser/handover": the page the user continues in their own Chrome, shown and driven the same way.
function MissionBrowserBody({ session, api, onInsert, onLocalPreview, path = "/browser", onChrome = () => {} }) {
  const browser = useMissionBrowser({ api, sessionId: session.id, path });
  const isHandover = path !== "/browser";
  const stageRef = useRef(null);
  const [tool, setTool] = useState("interact");
  const [annotation, setAnnotation] = useState(null);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [dismissedDraftId, setDismissedDraftId] = useState(null);
  const [zoom, setZoom] = useState(1);
  const isUserDriving = browser.state?.controller === "user";
  // A tab lent from the user's own Chrome: watched and driven through the extension, no recording, vault or annotations.
  const isLent = Boolean(browser.state?.lent);
  const ask = browser.state?.ask || null;
  const { isFullscreen, setIsFullscreen, isTyping, setIsTyping, setDriver: switchDriver, leave } = useDriveView({ ask, isUserDriving, setController: browser.setController });
  const draft = browser.state?.vaultDraft || null;
  const vaultSaved = browser.state?.vaultSaved || null;
  const lastStep = browser.steps.at(-1) || browser.state?.steps?.at(-1);
  const showVault = isVaultOpen || Boolean(draft && draft.id !== dismissedDraftId);
  // The page is still opening in the user's Chrome: nothing to tap yet, and no hand-back by mistake.
  const { note: remoteNote, isStuck } = useLentNote({ browser, isLent });
  const isWaitingForChrome = isHandover && !browser.frame && !isStuck;
  const chrome = useUserChrome({
    api: !isHandover && !isLent && ask && suitsUserChrome(ask, browser.state?.botCheck) ? api : null,
    sessionId: session.id,
    url: browser.state?.url,
    paired: Boolean(browser.chrome?.paired || browser.chrome?.online),
  });

  useEffect(() => { if (!isHandover && browser.chrome?.handover) onChrome(true); }, [browser.chrome?.handover]); // eslint-disable-line react-hooks/exhaustive-deps
  // Handed back, closed in Chrome or gone idle: back to the agent's own browser.
  const isCancellingRef = useRef(false);
  useEffect(() => { if (isHandover && !isCancellingRef.current && !browser.isLoading && !browser.isOpen) onChrome(false, "ended"); }, [browser.isLoading, browser.isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  async function annotate(request) {
    const created = await browser.annotate(request);
    if (created) setAnnotation(created);
    setTool("interact");
  }

  async function setDriver(controller, note) {
    const next = await switchDriver(controller, note);
    if (next?.ended) onChrome(false, "handed-back");
  }

  function closeVault(saved) {
    setIsVaultOpen(false);
    if (!saved && draft) setDismissedDraftId(draft.id);
  }

  if (browser.isLoading) return <Skeleton kind="panel" count={2} label={tr("common.loading")} />;
  const live = browser.isOpen && (
    <div className={`mission-browser-live${isFullscreen ? " mission-browser is-fullscreen" : ""}${isTyping ? " is-typing" : ""}`} data-testid="mission-browser-live">
      <Toolbar browser={browser} tool={tool} setTool={setTool} isUserDriving={isUserDriving} onDriver={setDriver} isLent={isLent} canShowInChrome={!isStuck && !isWaitingForChrome} canHandBack={!isWaitingForChrome} />
      <div className={`mission-browser-status ${isUserDriving ? "is-user" : "is-agent"}`} role="status">
        {(isFullscreen || isPhone()) && <button type="button" className="mission-browser-icon mission-browser-back" onClick={leave} aria-label={tr("missionBrowser.backToConversation")} title={tr("missionBrowser.backToConversation")} data-testid="mission-browser-leave"><AppIcon name="chevron-left" size={16} /></button>}
        <span className="mission-browser-driver-dot" aria-hidden="true" />
        <span className="mission-browser-status-text">{isUserDriving ? tr(browser.state?.askWithdrawn ? "missionBrowser.youDriveAlone" : "missionBrowser.youDrive") : tr("missionBrowser.agentDrives")}{lastStep ? ` · ${stepLabel(lastStep)}` : ""}</span>
        {!isUserDriving && <FullscreenButton isFullscreen={isFullscreen} onToggle={() => setIsFullscreen(!isFullscreen)} />}
        {!isFullscreen && !isLent && <button type="button" className="mission-browser-icon" aria-label={tr("missionBrowser.closeBrowser")} title={tr("missionBrowser.closeBrowser")} onClick={browser.close}><AppIcon name="close" size={14} /></button>}
      </div>
      {ask && <AskBanner key={ask.id} ask={ask} onDone={(note) => setDriver("agent", note)} chrome={chrome} onCancel={isWaitingForChrome ? () => { isCancellingRef.current = true; return browser.close().then(() => onChrome(false)); } : null} />}
      {browser.state?.botCheck && !chrome.available && <div className="mission-browser-botcheck"><BotCheckNotice url={browser.state.url} /></div>}
      {remoteNote && !isWaitingForChrome && (
        <div className="mission-browser-lent-note is-warning" role="status" data-testid="mission-browser-lent-note">
          <span>{tr(remoteNote)}</span>
          {isStuck && <button type="button" className="ny-btn" onClick={browser.showInChrome} data-testid="mission-browser-show-in-chrome"><AppIcon name="external" size={14} /><span>{tr("missionBrowser.showInChrome")}</span></button>}
        </div>
      )}
      {vaultSaved && <p className={`mission-browser-lent-note${vaultSaved.pending ? " is-warning" : ""}`} role="status" data-testid="mission-browser-vault-saved">{tr(vaultSaved.pending ? "missionBrowser.passwordSavedPending" : "missionBrowser.passwordSaved", vaultSaved.name)}</p>}
      {isHandover && browser.state?.askWithdrawn && <p className="mission-browser-lent-note is-warning" role="status" data-testid="mission-browser-ask-withdrawn">{tr("missionBrowser.askWithdrawn")}</p>}
      {isUserDriving && <DriveBar zoom={zoom} stageRef={stageRef} isTyping={isTyping} onKeyboard={() => setIsTyping(!isTyping)} isFullscreen={isFullscreen} onFullscreen={() => setIsFullscreen(!isFullscreen)} onVault={isLent ? null : () => setIsVaultOpen(true)} />}
      {isWaitingForChrome ? (
        <div className="mission-browser-chrome-wait" role="status" data-testid="mission-browser-chrome-wait">
          <Skeleton kind="panel" count={1} label={tr("missionBrowser.openingInChrome")} />
        </div>
      ) : (
        <LiveStage
          ref={stageRef}
          frame={browser.frame}
          viewport={browser.state}
          tool={isLent ? "interact" : tool}
          canInteract={isUserDriving}
          isTyping={isTyping}
          keepFocus={isTyping}
          waitingText={isStuck ? "" : undefined}
          onAct={browser.act}
          onZoomChange={setZoom}
          onPoint={(point) => annotate({ kind: "point", ...point })}
          onBox={(rect) => annotate({ kind: "box", rect })}
        />
      )}
      {isTyping && isUserDriving && <TypeBar onAct={browser.act} onClose={() => setIsTyping(false)} />}
      {/* A lent Chrome tab still offers the generated password to save: only the manual vault is mission-browser only. */}
      {showVault && (!isLent || draft) && <VaultSheet key={draft?.id || "manual"} api={api} browser={browser} session={session} canGenerate={isUserDriving && !isLent} onClose={closeVault} />}
      {annotation && (
        <AnnotationCard
          key={annotation.id}
          annotation={annotation}
          onDiscard={() => setAnnotation(null)}
          onSend={(sent) => { onInsert?.(annotationContext(sent)); setAnnotation(null); }}
        />
      )}
      {isFullscreen && browser.error && <p className="mission-browser-error" role="alert">{browser.error}<button type="button" className="mission-browser-icon" aria-label={tr("common.close")} onClick={browser.clearError}><AppIcon name="close" size={12} /></button></p>}
    </div>
  );
  return (
    <div className="mission-browser">
      {browser.isOpen ? (isFullscreen ? createPortal(live, document.body) : live) : (
        <StartScreen browser={browser} api={api} session={session} onLocalPreview={onLocalPreview} />
      )}
      {!isFullscreen && browser.error && <p className="mission-browser-error" role="alert">{browser.error}<button type="button" className="mission-browser-icon" aria-label={tr("common.close")} onClick={browser.clearError}><AppIcon name="close" size={12} /></button></p>}
      <RecordingsList api={api} browser={browser} session={session} onInsert={onInsert} />
    </div>
  );
}

// The agent's own browser on the server: watched live, taken over, annotated and recorded.
// localPreview: the loopback iframe preview, offered when Chromium is missing or for a quick look at a dev server.
// Shows the hand-over instead while the user continues in their own Chrome.
function MissionBrowserView(props) {
  const sessionId = props.session.id;
  const [inChrome, setInChrome] = useState(false);
  // "handed-back" or "ended": what happened to the last hand-over, until the user moves on.
  const [after, setAfter] = useState(null);
  const onChrome = (on, reason = null) => { setInChrome(on); setAfter(on ? null : reason); };
  useEffect(() => {
    const onHandover = (event) => { if (event.detail?.sessionId === sessionId) onChrome(Boolean(event.detail.on)); };
    window.addEventListener(HANDOVER_EVENT, onHandover);
    return () => window.removeEventListener(HANDOVER_EVENT, onHandover);
  }, [sessionId]);
  if (after) {
    return (
      <div className="mission-browser">
        <ChromeAfterword reason={after} onShowAgent={() => setAfter(null)} onBack={() => { setAfter(null); window.dispatchEvent(new CustomEvent("noyau:close-timeline")); }} />
      </div>
    );
  }
  return <MissionBrowserBody key={inChrome ? "chrome" : "own"} {...props} path={inChrome ? "/browser/handover" : "/browser"} onChrome={onChrome} />;
}

export function MissionBrowserPanel({ localPreview, ...props }) {
  const [isLocal, setIsLocal] = useState(false);
  if (!isLocal || !localPreview) return <MissionBrowserView {...props} onLocalPreview={localPreview ? () => setIsLocal(true) : null} />;
  return (
    <div className="mission-browser">
      <div className="mission-browser-local-head">
        <span className="mission-browser-status-text">{tr("browser.previewBrowser")}</span>
        <button type="button" className="ny-btn ny-btn--ghost" onClick={() => setIsLocal(false)}>{tr("missionBrowser.startTitle")}</button>
      </div>
      {localPreview()}
    </div>
  );
}
