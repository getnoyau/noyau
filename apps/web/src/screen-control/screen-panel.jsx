// SPDX-License-Identifier: AGPL-3.0-only
// The computer's real screen while an agent controls it: watched live, taken back and driven from here, phone included.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { AskBanner, DriveBar, FullscreenButton, isPhone, useDriveView } from "../mission-browser/drive-tools.jsx";
import { LiveStage } from "../mission-browser/live-stage.jsx";
import { TypeBar } from "../mission-browser/type-bar.jsx";
import { useMissionBrowser } from "../mission-browser/use-mission-browser.js";
import { ConfirmCard } from "./confirm-card.jsx";
import { PausedCard } from "./paused-card.jsx";
import { screenStepLabel } from "./screen-steps.js";
import { SupervisionBar } from "./supervision.jsx";
import { UnaskedCard } from "./unattended.jsx";
import { clearWatchedScreen, setWatchedScreen } from "./watched-screen.js";
import "../mission-browser/mission-browser.css";
import "./screen-control.css";
import { stopKeyName } from "./stop-keys.js";

const CLOSED_POLL_MS = 3000;
const CLICK_MODES = [["left", "screenControl.clickLeft"], ["right", "screenControl.clickRight"], ["double", "screenControl.clickDouble"]];
const CLICK_FIELDS = { left: {}, right: { button: "right" }, double: { count: 2 } };

// The live view has all of the banner's controls: while it is really on screen, the banner would only cover it.
function useHidesBanner(sessionId, isOpen, isFullscreen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!isOpen || !ref.current) return undefined;
    const observer = new IntersectionObserver(([entry]) => (entry.isIntersecting ? setWatchedScreen : clearWatchedScreen)(sessionId));
    observer.observe(ref.current);
    return () => { observer.disconnect(); clearWatchedScreen(sessionId); };
  }, [sessionId, isOpen, isFullscreen]);
  return ref;
}

function ScreenHistory({ api, sessionId, stepCount }) {
  const [isOpen, setIsOpen] = useState(false);
  const [history, setHistory] = useState(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    let isActive = true;
    api(`/api/sessions/${encodeURIComponent(sessionId)}/screen`).then((data) => { if (isActive) setHistory(data?.history || []); }).catch(() => { if (isActive) setHistory((current) => current || []); });
    return () => { isActive = false; };
  }, [api, sessionId, isOpen, stepCount]);
  return (
    <section className="mission-browser-recordings" data-testid="screen-control-history">
      <button type="button" className="mission-browser-history-toggle" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}><AppIcon name={isOpen ? "chevron-down" : "chevron"} size={14} />{tr("screenControl.history")}</button>
      {isOpen && !history && <Skeleton kind="list" count={3} label={tr("common.loading")} />}
      {isOpen && history?.length === 0 && <p className="mission-browser-muted">{tr("screenControl.historyEmpty")}</p>}
      {isOpen && history?.length > 0 && (
        <ol className="mission-browser-steps">
          {history.map((step, index) => (
            <li key={`${step.atMs}-${index}`}>
              <time className="nyds-time">{new Date(step.atMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
              <span className={`mission-browser-actor actor-${step.actor}`}>{tr(step.actor === "user" ? "missionBrowser.actorYou" : "missionBrowser.actorAgent")}</span>
              <span className="mission-browser-step-label">{screenStepLabel(step)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function ScreenPanel({ session, api }) {
  const screen = useMissionBrowser({ api, sessionId: session.id, path: "/screen" });
  const stageRef = useRef(null);
  const [clickMode, setClickMode] = useState("left");
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const isUserDriving = screen.state?.controller === "user";
  const ask = screen.state?.ask || null;
  const { isFullscreen, setIsFullscreen, isTyping, setIsTyping, setDriver, leave } = useDriveView({ ask, isUserDriving, setController: screen.setController });
  const liveRef = useHidesBanner(session.id, screen.isOpen, isFullscreen);
  const [commandError, setCommandError] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  async function send(path, body, method = "POST") {
    setCommandError("");
    setIsBusy(true);
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/screen${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      screen.refresh();
    } catch (failure) {
      setCommandError(failure.message);
    } finally {
      setIsBusy(false);
    }
  }
  const confirm = screen.state?.confirm || null;
  const lastStep = screen.steps.at(-1) || screen.state?.steps?.at(-1);

  // The agent opens the screen on its own: look for it while the tab waits.
  useEffect(() => {
    if (screen.isOpen) return undefined;
    const timer = setInterval(() => { if (!document.hidden) screen.refresh(); }, CLOSED_POLL_MS);
    return () => clearInterval(timer);
  }, [screen.isOpen, screen.refresh]);
  useEffect(() => { if (!screen.isOpen) setIsFullscreen(false); }, [screen.isOpen, setIsFullscreen]);

  // A finger has one button: the next tap is a right or double click, then taps are plain again.
  const act = useCallback((action) => {
    if (action.type !== "click") return screen.act(action);
    setClickMode("left");
    return screen.act({ ...action, ...CLICK_FIELDS[clickMode] });
  }, [screen.act, clickMode]);

  if (screen.isLoading) return <Skeleton kind="panel" count={2} label={tr("common.loading")} />;
  const error = screen.error && <p className="mission-browser-error" role="alert">{screen.error}<button type="button" className="mission-browser-icon" aria-label={tr("common.close")} onClick={screen.clearError}><AppIcon name="close" size={12} /></button></p>;
  const commandFailure = commandError && !confirm && <p className="mission-browser-error" role="alert">{commandError}</p>;
  const live = screen.isOpen && (
    <div ref={liveRef} className={`mission-browser-live${isFullscreen ? " mission-browser is-fullscreen" : ""}${isTyping ? " is-typing" : ""}`} data-testid="screen-control-live">
      <div className={`mission-browser-status nyds-status ${isUserDriving ? "is-user" : "is-agent"}`} role="status">
        {(isFullscreen || isPhone()) && <button type="button" className="mission-browser-icon mission-browser-back" onClick={leave} aria-label={tr("missionBrowser.backToConversation")} title={tr("missionBrowser.backToConversation")}><AppIcon name="chevron-left" size={16} /></button>}
        <span className="mission-browser-driver-dot" aria-hidden="true" />
        <span className="mission-browser-status-text">{tr(isUserDriving ? "screenControl.youDrive" : "screenControl.agentDrives")}{lastStep ? ` · ${screenStepLabel(lastStep)}` : ""}</span>
        {!isUserDriving && <FullscreenButton isFullscreen={isFullscreen} onToggle={() => setIsFullscreen(!isFullscreen)} />}
        <button type="button" className="ny-btn ny-btn--danger" title={tr("screenControl.stopHint", stopKeyName())} onClick={() => send("/stop")} data-testid="screen-control-stop">{tr("screenControl.stop")}</button>
        {/* An ask has its own "Done, hand back". */}
        {!ask && <button type="button" className="ny-btn ny-btn--primary" onClick={() => setDriver(isUserDriving ? "agent" : "user")} data-testid="screen-control-takeover">{tr(isUserDriving ? "screenControl.giveBack" : "screenControl.takeBack")}</button>}
      </div>
      {!isUserDriving && screen.state && <SupervisionBar state={screen.state} agent={{ sessionId: session.id, name: session.name, onDone: screen.refresh }} isBusy={isBusy} onMode={(mode) => send("/mode", { mode }, "PUT")} onStopAction={() => send("/stop-action")} />}
      {commandFailure}
      {confirm && <ConfirmCard key={confirm.id} confirm={confirm} name={session.name || tr("common.agent")} error={commandError} isBusy={isBusy} onAnswer={(isApproved) => send(`/confirm/${encodeURIComponent(confirm.id)}/answer`, { approved: isApproved })} />}
      {ask && <AskBanner key={ask.id} ask={ask} title={tr("screenControl.yourTurn")} onDone={(note) => setDriver("agent", note)} />}
      {isUserDriving && (
        <DriveBar zoom={zoom} stageRef={stageRef} isTyping={isTyping} onKeyboard={() => setIsTyping(!isTyping)} isFullscreen={isFullscreen} onFullscreen={() => setIsFullscreen(!isFullscreen)}>
          {zoom > 1 && <button type="button" className="ny-btn" aria-pressed={panning} onClick={() => setPanning(!panning)} title={tr("screenControl.moveViewHint")} data-testid="screen-pan">{tr("screenControl.moveView")}</button>}
          <select value={clickMode} onChange={(event) => setClickMode(event.target.value)} aria-label={tr("screenControl.nextClick")} title={tr("screenControl.nextClick")}>
            {CLICK_MODES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
          </select>
        </DriveBar>
      )}
      <LiveStage
        ref={stageRef}
        frame={screen.frame}
        viewport={screen.state}
        tool="interact"
        label={tr("screenControl.liveScreen")}
        waitingText={tr(screen.state?.isScreenLocked ? "screenControl.screenLocked" : "screenControl.waitingFirstFrame")}
        canInteract={isUserDriving}
        forwardDrag
        panning={panning}
        isTyping={isTyping}
        keepFocus={isTyping}
        onAct={act}
        onZoomChange={setZoom}
        note={screen.tapNote}
      />
      {isTyping && isUserDriving && <TypeBar onAct={act} onClose={() => setIsTyping(false)} />}
      {isFullscreen && error}
    </div>
  );
  return (
    <div className="mission-browser nyds" data-testid="screen-control">
      {live ? (isFullscreen ? createPortal(live, document.body) : live) : (
        <div className="mission-browser-start">
          <AppIcon name="screen" size={28} />
          <h3>{tr("screenControl.title")}</h3>
          <p className="mission-browser-muted">{tr("screenControl.closedHint")}</p>
          <PausedCard api={api} sessionId={session.id} name={session.name} />
          <UnaskedCard api={api} sessionId={session.id} />
          {screen.closedDuringAsk && <p className="mission-browser-notice" role="alert">{tr("screenControl.closedDuringAsk")}</p>}
        </div>
      )}
      {!isFullscreen && error}
      <ScreenHistory api={api} sessionId={session.id} stepCount={screen.steps.length} />
    </div>
  );
}
