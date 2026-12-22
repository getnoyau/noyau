// SPDX-License-Identifier: AGPL-3.0-only
// The pieces every live view has in common: the ask banner, the driving tools, full screen.
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { installViewportVars } from "../mobile/viewport.js";
import { ChromeRequests, ContinueInChromeButton } from "./continue-in-chrome.jsx";
import { ClampedText } from "./clamped-text.jsx";
import { ZOOM_FACTOR } from "./live-stage.jsx";

const PHONE_QUERY = "(max-width: 640px)";
export const isPhone = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);

// Full screen, typing and who drives: shared by every live view the user can take over (mission browser, real screen).
// setController(controller, note): the server call; resolves to the new state, or null when it failed.
export function useDriveView({ ask, isUserDriving, setController }) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  // Shared with the phone's bottom bar: never uninstalled here, or the keyboard state would freeze for the whole app.
  useEffect(() => { installViewportVars(); }, []);
  // An ask on a phone opens straight into full-screen driving.
  useEffect(() => { if (ask && isUserDriving && isPhone()) setIsFullscreen(true); }, [ask?.id, isUserDriving]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!isUserDriving) setIsTyping(false); }, [isUserDriving]);
  useEffect(() => {
    if (!isFullscreen) return undefined;
    const close = (event) => { if (event.key === "Escape" && !isUserDriving) setIsFullscreen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isFullscreen, isUserDriving]);

  async function setDriver(controller, note) {
    const next = await setController(controller, note);
    if (next && !next.ended && isPhone()) setIsFullscreen(controller === "user");
    return next;
  }

  // Full screen or not, the conversation is one tap away (the phone shows the pane over it).
  function leave() {
    setIsFullscreen(false);
    setIsTyping(false);
    window.dispatchEvent(new CustomEvent("noyau:close-timeline"));
  }

  return { isFullscreen, setIsFullscreen, isTyping, setIsTyping, setDriver, leave };
}

// What the agent asked the user to do; "Done, hand back" answers it and the agent carries on.
// chrome: useUserChrome() when the page can move to the user's own Chrome instead (then the primary action).
// onCancel: the page is still opening in the user's Chrome; hand-back waits for its first image.
export function AskBanner({ ask, onDone, title = tr("missionBrowser.yourTurn"), chrome = null, onCancel = null }) {
  const [note, setNote] = useState("");
  const offersChrome = Boolean(chrome?.available);
  return (
    <div className="mission-browser-ask" role="status" data-testid="mission-browser-ask">
      <div className="mission-browser-ask-text">
        <strong>{title}</strong>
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

export function FullscreenButton({ isFullscreen, onToggle }) {
  const label = tr(isFullscreen ? "missionBrowser.exitFullscreen" : "missionBrowser.fullscreen");
  return <button type="button" className="mission-browser-icon" aria-label={label} title={label} onClick={onToggle} data-testid="mission-browser-fullscreen"><AppIcon name={isFullscreen ? "minimize" : "expand"} size={14} /></button>;
}

// Keyboard, full screen, zoom, vault and what a view adds (children): the tools of whoever drives, the keyboard first under the thumb.
export function DriveBar({ zoom, stageRef, isTyping, onKeyboard, isFullscreen, onFullscreen, onVault = null, children = null }) {
  return (
    <div className="mission-browser-drivebar" role="toolbar" aria-label={tr("missionBrowser.driveTools")}>
      <button type="button" className={`ny-btn${isTyping ? " is-active" : ""}`} onClick={onKeyboard} aria-pressed={isTyping} data-testid="mission-browser-keyboard"><AppIcon name="text-tool" size={14} /><span>{tr("missionBrowser.keyboard")}</span></button>
      <FullscreenButton isFullscreen={isFullscreen} onToggle={onFullscreen} />
      <button type="button" className="mission-browser-icon" onClick={() => stageRef.current?.zoomBy(1 / ZOOM_FACTOR)} disabled={zoom <= 1} aria-label={tr("missionBrowser.zoomOut")} title={tr("missionBrowser.zoomOut")}><span aria-hidden="true">−</span></button>
      <button type="button" className="mission-browser-zoom" onClick={() => stageRef.current?.resetZoom()} aria-label={tr("missionBrowser.zoomFit")} title={tr("missionBrowser.zoomFit")}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="mission-browser-icon" onClick={() => stageRef.current?.zoomBy(ZOOM_FACTOR)} disabled={zoom >= 5} aria-label={tr("missionBrowser.zoomIn")} title={tr("missionBrowser.zoomIn")}><AppIcon name="plus" size={14} /></button>
      <span className="mission-browser-drivebar-gap" />
      {children}
      {onVault && <button type="button" className="ny-btn" onClick={onVault} data-testid="mission-browser-vault"><AppIcon name="lock" size={14} /><span>{tr("missionBrowser.vault")}</span></button>}
    </div>
  );
}
