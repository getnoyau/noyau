// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { installViewportVars } from "../mobile/viewport.js";
import { LiveStage, ZOOM_FACTOR } from "./live-stage.jsx";
import { TypeBar } from "./type-bar.jsx";
import { BotCheckNotice } from "./bot-check-notice.jsx";
import { ChromeRequests, ContinueInChromeButton, HANDOVER_EVENT, suitsUserChrome, useUserChrome } from "./continue-in-chrome.jsx";
import { ClampedText } from "./clamped-text.jsx";
import { VaultSheet } from "./vault-sheet.jsx";
import { annotationContext, stepLabel } from "./mission-browser-context.js";
import { RecordingsList } from "./recordings-list.jsx";
import { useMissionBrowser } from "./use-mission-browser.js";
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
const REMOTE_NOTES = { off: "missionBrowser.lentConnecting", starting: "missionBrowser.lentConnecting", canceled: "missionBrowser.lentCanceled", unavailable: "missionBrowser.lentUnavailable", "needs-permission": "missionBrowser.lentUnavailable" };

function Toolbar({ browser, tool, setTool, isUserDriving, onDriver, isLent, canHandBack = true }) {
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
        {isLent ? <span className="mission-browser-lent-label" title={tr("missionBrowser.lentDebugBar")} data-testid="mission-browser-lent"><AppIcon name="globe" size={14} /><span>{tr("missionBrowser.lentTab")}</span></span> : <>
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

const PHONE_QUERY = "(max-width: 640px)";
const isPhone = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);

// What the agent asked the user to do; "Done, hand back" answers it and the agent carries on.
// chrome: useUserChrome() when the page can move to the user's own Chrome instead (then the primary action).
// onCancel: the page is still opening in the user's Chrome; hand-back waits for its first image.
function AskBanner({ ask, onDone, chrome = null, onCancel = null }) {
  const [note, setNote] = useState("");
  const offersChrome = Boolean(chrome?.available);
  return (
    <div className="mission-browser-ask" role="status" data-testid="mission-browser-ask">
      <div className="mission-browser-ask-text">
        <strong>{tr("missionBrowser.yourTurn")}</strong>
        <ClampedText text={ask.reason} />
      </div>
      {offersChrome && <ChromeRequests chrome={chrome} />}
      {onCancel ? (
        <div className="mission-browser-row">
          <span className="mission-browser-wait-text" data-testid="mission-browser-chrome-opening">{tr("missionBrowser.openingInChrome")}</span>
          <button type="button" className="ny-btn" onClick={onCancel} data-testid="mission-browser-chrome-cancel">{tr("missionBrowser.cancelChrome")}</button>
        </div>
      ) : (
        <form className="mission-browser-row" onSubmit={(event) => { event.preventDefault(); onDone(note.trim()); }}>
          {/* Continue and Done on one row; the note gives way to Continue on a phone-width row. */}
          {offersChrome ? <ContinueInChromeButton onClick={chrome.continue} busy={chrome.busy} /> : <input value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("missionBrowser.noteForAgent")} aria-label={tr("missionBrowser.noteForAgent")} />}
          <button type="submit" className={`ny-btn${offersChrome ? "" : " ny-btn--primary"}`} data-testid="mission-browser-done">{tr("missionBrowser.doneHandBack")}</button>
        </form>
      )}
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

function FullscreenButton({ isFullscreen, onToggle }) {
  const label = tr(isFullscreen ? "missionBrowser.exitFullscreen" : "missionBrowser.fullscreen");
  return <button type="button" className="mission-browser-icon" aria-label={label} title={label} onClick={onToggle} data-testid="mission-browser-fullscreen"><AppIcon name={isFullscreen ? "minimize" : "expand"} size={14} /></button>;
}

// Keyboard, full screen, zoom and vault: the tools of whoever drives, the keyboard first under the thumb.
function DriveBar({ zoom, stageRef, isTyping, onKeyboard, isFullscreen, onFullscreen, onVault = null }) {
  return (
    <div className="mission-browser-drivebar" role="toolbar" aria-label={tr("missionBrowser.driveTools")}>
      <button type="button" className={`ny-btn${isTyping ? " is-active" : ""}`} onClick={onKeyboard} aria-pressed={isTyping} data-testid="mission-browser-keyboard"><AppIcon name="text-tool" size={14} /><span>{tr("missionBrowser.keyboard")}</span></button>
      <FullscreenButton isFullscreen={isFullscreen} onToggle={onFullscreen} />
      <button type="button" className="mission-browser-icon" onClick={() => stageRef.current?.zoomBy(1 / ZOOM_FACTOR)} disabled={zoom <= 1} aria-label={tr("missionBrowser.zoomOut")} title={tr("missionBrowser.zoomOut")}><span aria-hidden="true">−</span></button>
      <button type="button" className="mission-browser-zoom" onClick={() => stageRef.current?.resetZoom()} aria-label={tr("missionBrowser.zoomFit")} title={tr("missionBrowser.zoomFit")}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="mission-browser-icon" onClick={() => stageRef.current?.zoomBy(ZOOM_FACTOR)} disabled={zoom >= 5} aria-label={tr("missionBrowser.zoomIn")} title={tr("missionBrowser.zoomIn")}><AppIcon name="plus" size={14} /></button>
      <span className="mission-browser-drivebar-gap" />
      {onVault && <button type="button" className="ny-btn" onClick={onVault} data-testid="mission-browser-vault"><AppIcon name="lock" size={14} /><span>{tr("missionBrowser.vault")}</span></button>}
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
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [dismissedDraftId, setDismissedDraftId] = useState(null);
  const [zoom, setZoom] = useState(1);
  const isUserDriving = browser.state?.controller === "user";
  // A tab lent from the user's own Chrome: watched and driven through the extension, no recording, vault or annotations.
  const isLent = Boolean(browser.state?.lent);
  const remoteNote = isLent && browser.state?.remote !== "on" ? REMOTE_NOTES[browser.state?.remote] || REMOTE_NOTES.off : null;
  const ask = browser.state?.ask || null;
  const draft = browser.state?.vaultDraft || null;
  const vaultSaved = browser.state?.vaultSaved || null;
  const lastStep = browser.steps.at(-1) || browser.state?.steps?.at(-1);
  const showVault = isVaultOpen || Boolean(draft && draft.id !== dismissedDraftId);
  // The page is still opening in the user's Chrome: nothing to tap yet, and no hand-back by mistake.
  const isWaitingForChrome = isHandover && !browser.frame;
  const chrome = useUserChrome({
    api: !isHandover && !isLent && ask && suitsUserChrome(ask, browser.state?.botCheck) ? api : null,
    sessionId: session.id,
    url: browser.state?.url,
    paired: Boolean(browser.chrome?.paired || browser.chrome?.online),
  });

  useEffect(() => installViewportVars(), []);
  useEffect(() => { if (!isHandover && browser.chrome?.handover) onChrome(true); }, [browser.chrome?.handover]); // eslint-disable-line react-hooks/exhaustive-deps
  // Handed back, closed in Chrome or gone idle: back to the agent's own browser.
  const isCancellingRef = useRef(false);
  useEffect(() => { if (isHandover && !isCancellingRef.current && !browser.isLoading && !browser.isOpen) onChrome(false, "ended"); }, [browser.isLoading, browser.isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // An ask on a phone opens straight into full-screen driving.
  useEffect(() => { if (ask && isUserDriving && isPhone()) setIsFullscreen(true); }, [ask?.id, isUserDriving]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!isUserDriving) setIsTyping(false); }, [isUserDriving]);
  useEffect(() => {
    if (!isFullscreen) return undefined;
    const close = (event) => { if (event.key === "Escape" && !isUserDriving) setIsFullscreen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isFullscreen, isUserDriving]);

  async function annotate(request) {
    const created = await browser.annotate(request);
    if (created) setAnnotation(created);
    setTool("interact");
  }

  async function setDriver(controller, note) {
    const next = await browser.setController(controller, note);
    if (next?.ended) { onChrome(false, "handed-back"); return; }
    if (next && controller === "user" && isPhone()) setIsFullscreen(true);
    if (next && controller === "agent" && isPhone()) setIsFullscreen(false);
  }

  // Full screen or not, the conversation is one tap away (the phone shows the pane over it).
  function leave() {
    setIsFullscreen(false);
    setIsTyping(false);
    window.dispatchEvent(new CustomEvent("noyau:close-timeline"));
  }

  function closeVault(saved) {
    setIsVaultOpen(false);
    if (!saved && draft) setDismissedDraftId(draft.id);
  }

  if (browser.isLoading) return <Skeleton kind="panel" count={2} label={tr("common.loading")} />;
  const live = browser.isOpen && (
    <div className={`mission-browser-live${isFullscreen ? " mission-browser is-fullscreen" : ""}${isTyping ? " is-typing" : ""}`} data-testid="mission-browser-live">
      <Toolbar browser={browser} tool={tool} setTool={setTool} isUserDriving={isUserDriving} onDriver={setDriver} isLent={isLent} canHandBack={!isWaitingForChrome} />
      <div className={`mission-browser-status ${isUserDriving ? "is-user" : "is-agent"}`} role="status">
        {(isFullscreen || isPhone()) && <button type="button" className="mission-browser-icon mission-browser-back" onClick={leave} aria-label={tr("missionBrowser.backToConversation")} title={tr("missionBrowser.backToConversation")} data-testid="mission-browser-leave"><AppIcon name="chevron-left" size={16} /></button>}
        <span className="mission-browser-driver-dot" aria-hidden="true" />
        <span className="mission-browser-status-text">{isUserDriving ? tr(browser.state?.askWithdrawn ? "missionBrowser.youDriveAlone" : "missionBrowser.youDrive") : tr("missionBrowser.agentDrives")}{lastStep ? ` · ${stepLabel(lastStep)}` : ""}</span>
        {!isUserDriving && <FullscreenButton isFullscreen={isFullscreen} onToggle={() => setIsFullscreen(!isFullscreen)} />}
        {!isFullscreen && !isLent && <button type="button" className="mission-browser-icon" aria-label={tr("missionBrowser.closeBrowser")} title={tr("missionBrowser.closeBrowser")} onClick={browser.close}><AppIcon name="close" size={14} /></button>}
      </div>
      {ask && <AskBanner key={ask.id} ask={ask} onDone={(note) => setDriver("agent", note)} chrome={chrome} onCancel={isWaitingForChrome ? () => { isCancellingRef.current = true; return browser.close().then(() => onChrome(false)); } : null} />}
      {browser.state?.botCheck && !chrome.available && <div className="mission-browser-botcheck"><BotCheckNotice url={browser.state.url} /></div>}
      {remoteNote && !isWaitingForChrome && <p className="mission-browser-lent-note is-warning" role="status" data-testid="mission-browser-lent-note">{tr(remoteNote)}</p>}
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
