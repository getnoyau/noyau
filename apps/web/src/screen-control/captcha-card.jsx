// SPDX-License-Identifier: AGPL-3.0-only
// A captcha the agent met: the real window, zoomed on the check, answers the person's taps, drags and typing as real input.
// Noyau never reads or relays the result: the person solves it, the agent notices it is gone and carries on.
import React, { useMemo, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { DriveBar } from "../mission-browser/drive-tools.jsx";
import { LiveStage } from "../mission-browser/live-stage.jsx";
import { TypeBar } from "../mission-browser/type-bar.jsx";
import { useMissionBrowser } from "../mission-browser/use-mission-browser.js";
import "../mission-browser/mission-browser.css";
import "./screen-control.css";

const REASON_PREFIX = /^Captcha to solve on /;

export function CaptchaCard({ ask, api, sessionId }) {
  const screen = useMissionBrowser({ api, sessionId, path: "/screen" });
  const stageRef = useRef(null);
  const [isTyping, setIsTyping] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [error, setError] = useState("");
  const host = String(ask.reason || "").replace(REASON_PREFIX, "");
  // The frame can be smaller than the screen: the region is in screen pixels.
  const region = useMemo(() => {
    const screenWidthPx = screen.state?.widthPx;
    if (!ask.region || !screen.frame || !screenWidthPx) return null;
    const ratio = screen.frame.widthPx / screenWidthPx;
    return { x: ask.region.x * ratio, y: ask.region.y * ratio, width: ask.region.width * ratio, height: ask.region.height * ratio };
  }, [ask.region, screen.frame, screen.state?.widthPx]);
  const done = () => screen.setController("agent", "Captcha done").then(() => setError(""), (failure) => setError(failure.message));
  return (
    <section className="agent-chat-secret-card nyds-captcha" role="status" data-testid="captcha-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="screen" size={15} /><strong>{tr("screenControl.captchaTitle", host)}</strong></span>
      </div>
      <p className="agent-chat-browser-ask-reason">{tr("screenControl.captchaHint")}</p>
      <div className="nyds-captcha-view mission-browser-live" data-testid="captcha-view">
        <LiveStage
          ref={stageRef}
          frame={screen.frame}
          viewport={screen.state}
          tool="interact"
          label={tr("screenControl.captchaView")}
          waitingText={tr(screen.state?.isScreenLocked ? "screenControl.screenLocked" : "screenControl.waitingFirstFrame")}
          canInteract
          forwardDrag
          panning={panning}
          isTyping={isTyping}
          keepFocus={isTyping}
          onAct={screen.act}
          onZoomChange={setZoom}
          region={region}
        />
        {isTyping && <TypeBar onAct={screen.act} onClose={() => setIsTyping(false)} />}
      </div>
      <DriveBar zoom={zoom} stageRef={stageRef} isTyping={isTyping} onKeyboard={() => setIsTyping(!isTyping)} isFullscreen={false} onFullscreen={() => {}}>
        {zoom > 1 && <button type="button" className="ny-btn" aria-pressed={panning} onClick={() => setPanning(!panning)} title={tr("screenControl.moveViewHint")} data-testid="captcha-pan">{tr("screenControl.moveView")}</button>}
        {region && <button type="button" className="ny-btn" onClick={() => stageRef.current?.showRegion()} data-testid="captcha-focus">{tr("screenControl.captchaFocus")}</button>}
      </DriveBar>
      {error && <p className="agent-chat-secret-error" role="alert">{error}</p>}
      <div className="agent-chat-secret-row">
        <button type="button" className="primary agent-chat-secret-save" onClick={done} data-testid="captcha-done"><AppIcon name="check" size={14} />{tr("screenControl.captchaDone")}</button>
      </div>
    </section>
  );
}
